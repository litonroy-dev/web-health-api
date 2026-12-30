import { AppError } from "../../utils/response.js";
import { safeFetch } from "../../utils/ssrf.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";
import { enqueueIntegrityCheck } from "../../jobs/integrity.jobs.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Website } from "../websites/website.model.js";
import { SiteIntegrity } from "./integrity.model.js";
import { compareDns, compareSnapshots, DNS_TYPES, PAGE_TYPES, takeSnapshot, threatFindings, type Finding, type Snapshot } from "./integrity.analyzer.js";
import { lookupDns, lookupThreats, type DnsSnapshot } from "./integrity.sources.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }

async function getOwnedWebsite(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  return site;
}

/** The snapshots are internal; clients only see the verdict. */
const present = (doc: InstanceType<typeof SiteIntegrity> | null) =>
  doc && { status: doc.status, findings: doc.findings, checkedAt: doc.checkedAt, baselineAt: doc.baselineAt };

export async function getIntegrity(ctx: Ctx, websiteId: string) {
  await getOwnedWebsite(ctx, websiteId);
  return present(await SiteIntegrity.findOne({ websiteId, workspaceId: ctx.workspaceId }));
}

export async function requestCheck(ctx: Ctx, websiteId: string) {
  const site = await getOwnedWebsite(ctx, websiteId);
  if (site.verificationStatus !== "verified" || !site.monitoringEnabled) {
    throw new AppError(400, "Verify the website and enable monitoring first");
  }
  await enqueueIntegrityCheck(websiteId);
}

/** "These changes are mine": what was last seen becomes the approved state. */
export async function acceptChanges(ctx: Ctx, websiteId: string) {
  await getOwnedWebsite(ctx, websiteId);
  const doc = await SiteIntegrity.findOne({ websiteId, workspaceId: ctx.workspaceId });
  if (!doc?.current && !doc?.dnsCurrent) throw new AppError(404, "No check result to accept yet");
  // Google's verdict is not the owner's change, so it cannot be accepted away.
  const remaining = (doc.findings as unknown as Finding[]).filter((f) => f.type === "safe_browsing").map((f) => ({ type: f.type, message: f.message }));
  if (doc.current) doc.set({ baseline: doc.current, baselineAt: new Date() });
  if (doc.dnsCurrent) doc.set({ dnsBaseline: doc.dnsCurrent });
  doc.set({ findings: remaining, status: remaining.length ? "alert" : "ok", alertedSignature: signatureOf(remaining) });
  await doc.save();
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "integrity.accepted", targetType: "website", targetId: websiteId, ip: ctx.ip });
  return present(doc);
}

const signatureOf = (findings: Finding[]) => findings.map((f) => `${f.type}:${f.message}`).join("|") || undefined;

/** Error pages are the uptime monitor's business, and must not replace the baseline. */
async function readPage(url: string) {
  try {
    const res = await safeFetch(url, { timeoutMs: 15_000, maxBytes: 1_000_000 });
    return res.status >= 200 && res.status < 300 ? takeSnapshot(res.body, res.finalUrl) : undefined;
  } catch {
    return undefined;
  }
}

export async function runIntegrityCheck(websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, verificationStatus: "verified", monitoringEnabled: true });
  if (!site) return { skipped: "website-not-monitorable" as const };
  // DNS and Safe Browsing are checked even when the page is down: that is often when they matter.
  const [page, dnsNow, threats] = await Promise.all([readPage(site.url), lookupDns(site.normalizedDomain), lookupThreats(site.url)]);
  if (!page && !dnsNow && !threats) return { skipped: "nothing-to-check" as const };

  const doc = (await SiteIntegrity.findOne({ websiteId })) ?? new SiteIntegrity({ websiteId, workspaceId: site.workspaceId });
  // A source that could not be read keeps its earlier findings rather than looking clean.
  const earlier = (types: Finding["type"][]) =>
    (doc.findings as unknown as Finding[]).filter((f) => types.includes(f.type)).map((f) => ({ type: f.type, message: f.message }));
  const pageFindings = page ? compareSnapshots(doc.baseline as Snapshot | undefined, page) : earlier(PAGE_TYPES);
  const dnsFindings = dnsNow && doc.dnsBaseline ? compareDns(doc.dnsBaseline as DnsSnapshot, dnsNow) : dnsNow ? [] : earlier(DNS_TYPES);
  const findings = [...(threats ? threatFindings(threats) : earlier(["safe_browsing"])), ...pageFindings, ...dnsFindings];
  const signature = signatureOf(findings);
  const isNew = !!signature && signature !== doc.alertedSignature;

  doc.set({ findings, status: findings.length ? "alert" : "ok", alertedSignature: signature, checkedAt: new Date() });
  if (page) doc.set({ current: page });
  if (dnsNow) doc.set({ dnsCurrent: dnsNow });
  // A clean first visit is the starting point; a suspicious one waits for a person to approve it.
  if (page && !doc.baseline && !pageFindings.length) doc.set({ baseline: page, baselineAt: new Date() });
  if (dnsNow && !doc.dnsBaseline) doc.set({ dnsBaseline: dnsNow });
  await doc.save();

  if (isNew) {
    await enqueueNotification({
      workspaceId: String(site.workspaceId),
      event: "security.alert",
      severity: "critical",
      subject: `Possible hack: ${site.normalizedDomain}`,
      body: `${findings.map((f) => `- ${f.message}`).join("\n")}\n\nIf you made these changes, mark them as yours on the website page.`,
      dedupeKey: `integrity:${websiteId}:${Date.now()}`,
    });
  }
  return { status: doc.status, findings: findings.length };
}

export const deleteIntegrityForWebsite = (websiteId: string) => SiteIntegrity.deleteMany({ websiteId });
