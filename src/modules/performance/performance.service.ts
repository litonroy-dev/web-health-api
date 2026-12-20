import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Website } from "../websites/website.model.js";
import { PerformanceAudit } from "./performance.model.js";
import { enqueuePerformanceAudit } from "../../jobs/performance.jobs.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";
import { env } from "../../config/env.js";
import { safeFetch } from "../../utils/ssrf.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }

async function getOwnedWebsite(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  return site;
}
async function getOwnedAudit(ctx: Ctx, id: string) {
  const a = await PerformanceAudit.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!a) throw new AppError(404, "Performance audit not found");
  return a;
}

export async function createAudit(ctx: Ctx, input: { websiteId: string; strategy: "mobile"|"desktop" }) {
  const site = await getOwnedWebsite(ctx, input.websiteId);
  if (site.verificationStatus !== "verified") throw new AppError(400, "Verify website ownership before running performance audits");
  const audit = await PerformanceAudit.create({ workspaceId: ctx.workspaceId, websiteId: site._id, requestedBy: ctx.userId, status: "queued", strategy: input.strategy });
  await enqueuePerformanceAudit(String(audit._id));
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "performance.audit_requested", targetType: "performance_audit", targetId: audit.id, metadata: { websiteId: String(site._id) }, ip: ctx.ip });
  return audit;
}
export async function listAudits(ctx: Ctx, q: { page: number; limit: number; websiteId?: string; status?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.websiteId) filter.websiteId = q.websiteId;
  if (q.status) filter.status = q.status;
  const [items, total] = await Promise.all([
    PerformanceAudit.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    PerformanceAudit.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}
export const getAudit = (ctx: Ctx, id: string) => getOwnedAudit(ctx, id);

export async function deletePerformanceForWebsite(websiteId: string) { await PerformanceAudit.deleteMany({ websiteId }); }

function metric(audits: any, id: string) {
  const v = audits?.[id]?.numericValue;
  return typeof v === "number" ? Math.round(v * 100) / 100 : undefined;
}
function score(cat: any) { const v = cat?.score; return typeof v === "number" ? Math.round(v * 100) : undefined; }

export async function runPerformanceAudit(auditId: string) {
  const audit = await PerformanceAudit.findById(auditId);
  if (!audit) return { skipped: "audit-not-found" as const };
  if (audit.status === "completed") return { skipped: "already-completed" as const };
  const site = await Website.findOne({ _id: audit.websiteId, workspaceId: audit.workspaceId });
  if (!site) { audit.status = "failed"; audit.error = "Website not found"; audit.completedAt = new Date(); await audit.save(); return { skipped: "website-not-found" as const }; }
  audit.status = "running"; audit.startedAt = new Date(); audit.error = undefined; await audit.save();
  try {
    if (!env.PAGESPEED_API_KEY) throw new Error("PAGESPEED_API_KEY is not configured");
    const endpoint = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(site.url)}&strategy=${audit.strategy}&category=performance&category=accessibility&category=best-practices&category=seo&key=${encodeURIComponent(env.PAGESPEED_API_KEY)}`;
    const res = await safeFetch(endpoint, { timeoutMs: 60_000, maxBytes: 2_000_000 });
    if (res.status < 200 || res.status >= 300) throw new Error(`PageSpeed API returned ${res.status}`);
    const json = JSON.parse(res.body);
    const lr = json.lighthouseResult ?? {};
    const cats = lr.categories ?? {};
    const audits = lr.audits ?? {};
    audit.scores = { performance: score(cats.performance), accessibility: score(cats.accessibility), bestPractices: score(cats["best-practices"]), seo: score(cats.seo) } as any;
    audit.metrics = { lcp: metric(audits, "largest-contentful-paint"), inp: metric(audits, "interaction-to-next-paint") ?? metric(audits, "experimental-interaction-to-next-paint"), cls: metric(audits, "cumulative-layout-shift"), fcp: metric(audits, "first-contentful-paint"), speedIndex: metric(audits, "speed-index"), ttfb: metric(audits, "server-response-time") } as any;
    const prev = await PerformanceAudit.findOne({ websiteId: audit.websiteId, _id: { $ne: audit._id }, status: "completed" }).sort({ createdAt: -1 }).select("scores");
    const prevScore = prev?.scores?.performance;
    const newScore = audit.scores?.performance;
    audit.status = "completed"; audit.completedAt = new Date(); await audit.save();
    if (typeof prevScore === "number" && typeof newScore === "number" && prevScore - newScore >= 15) {
      await enqueueNotification({
        workspaceId: String(audit.workspaceId),
        event: "performance.degraded",
        severity: prevScore - newScore >= 30 ? "high" : "medium",
        subject: `Performance score dropped for ${site.normalizedDomain}`,
        body: `Performance score dropped from ${prevScore} to ${newScore}.`,
        dedupeKey: `perf:${audit.id}:degraded`,
      });
    }
    return { status: "completed" as const, scores: audit.scores };
  } catch (err) {
    audit.status = "failed"; audit.error = String((err as Error).message ?? err).slice(0, 500); audit.completedAt = new Date(); await audit.save();
    return { status: "failed" as const, error: audit.error };
  }
}
