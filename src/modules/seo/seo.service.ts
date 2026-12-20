import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Website } from "../websites/website.model.js";
import { SeoAudit } from "./seoAudit.model.js";
import { SeoIssue } from "./seoIssue.model.js";
import { crawlSite } from "./seo.crawler.js";
import { analyzeSite, computeScore } from "./seo.analyzer.js";
import { enqueueSeoAudit } from "../../jobs/seo.jobs.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";
import type { SeoAuditOptions, SeoIssueInput } from "./seo.types.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }

async function getOwnedWebsite(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  return site;
}
async function getOwnedAudit(ctx: Ctx, id: string) {
  const audit = await SeoAudit.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!audit) throw new AppError(404, "SEO audit not found");
  return audit;
}

export async function createAudit(ctx: Ctx, input: { websiteId: string } & SeoAuditOptions) {
  const site = await getOwnedWebsite(ctx, input.websiteId);
  if (site.verificationStatus !== "verified") throw new AppError(400, "Verify website ownership before running SEO audits");
  const audit = await SeoAudit.create({
    workspaceId: ctx.workspaceId,
    websiteId: site._id,
    requestedBy: ctx.userId,
    status: "queued",
    options: { maxPages: input.maxPages, maxDepth: input.maxDepth },
  });
  await enqueueSeoAudit(String(audit._id));
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "seo.audit_requested", targetType: "seo_audit", targetId: audit.id, metadata: { websiteId: String(site._id) }, ip: ctx.ip });
  return audit;
}

export async function listAudits(ctx: Ctx, q: { page: number; limit: number; websiteId?: string; status?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.websiteId) filter.websiteId = q.websiteId;
  if (q.status) filter.status = q.status;
  const [items, total] = await Promise.all([
    SeoAudit.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    SeoAudit.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}

export const getAudit = (ctx: Ctx, id: string) => getOwnedAudit(ctx, id);

export async function listIssues(ctx: Ctx, auditId: string, q: { page: number; limit: number; severity?: string; type?: string }) {
  await getOwnedAudit(ctx, auditId);
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId, auditId };
  if (q.severity) filter.severity = q.severity;
  if (q.type) filter.type = q.type;
  const [items, total] = await Promise.all([
    SeoIssue.find(filter).sort({ severity: 1, createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    SeoIssue.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}

export async function rerunAudit(ctx: Ctx, id: string) {
  const existing = await getOwnedAudit(ctx, id);
  return createAudit(ctx, { websiteId: String(existing.websiteId), maxPages: existing.options?.maxPages ?? 10, maxDepth: existing.options?.maxDepth ?? 2 });
}

export async function deleteSeoForWebsite(websiteId: string) {
  const audits = await SeoAudit.find({ websiteId }).select("_id");
  const ids = audits.map((a) => a._id);
  await SeoIssue.deleteMany({ auditId: { $in: ids } });
  await SeoAudit.deleteMany({ websiteId });
}

function summarize(issues: SeoIssueInput[]) {
  return {
    errors: issues.filter((i) => i.severity === "critical").length,
    warnings: issues.filter((i) => i.severity === "warning").length,
    notices: issues.filter((i) => i.severity === "notice").length,
  };
}

export async function runSeoAudit(auditId: string) {
  const audit = await SeoAudit.findById(auditId);
  if (!audit) return { skipped: "audit-not-found" as const };
  if (audit.status === "completed") return { skipped: "already-completed" as const };
  const site = await Website.findOne({ _id: audit.websiteId, workspaceId: audit.workspaceId });
  if (!site) {
    audit.status = "failed"; audit.error = "Website not found"; audit.completedAt = new Date(); await audit.save();
    return { skipped: "website-not-found" as const };
  }
  audit.status = "running"; audit.startedAt = new Date(); audit.error = undefined; await audit.save();
  try {
    const { pages, robotsTxt, sitemap } = await crawlSite(site.url, { maxPages: audit.options?.maxPages ?? 10, maxDepth: audit.options?.maxDepth ?? 2 });
    const issues: SeoIssueInput[] = analyzeSite(pages, { url: site.url });

    // robots/sitemap checks on home context
    const homeUrl = pages[0]?.finalUrl || site.url;
    if (!robotsTxt?.found) issues.push({ type: "missing_robots_txt", severity: "notice", pageUrl: new URL("/robots.txt", site.url).toString(), message: "robots.txt was not found.", recommendation: "Add a robots.txt to guide crawlers." });
    if (!sitemap?.found) issues.push({ type: "missing_sitemap", severity: "warning", pageUrl: new URL("/sitemap.xml", site.url).toString(), message: "Sitemap was not found at common locations.", recommendation: "Publish an XML sitemap and reference it from robots.txt." });

    // de-dupe (same type+page+message)
    const seen = new Set<string>();
    const unique = issues.filter((i) => {
      const k = `${i.type}|${i.pageUrl}|${i.message}`;
      if (seen.has(k)) return false; seen.add(k); return true;
    });

    await SeoIssue.deleteMany({ auditId: audit._id }); // idempotent rerun safety
    if (unique.length) {
      await SeoIssue.insertMany(unique.map((i) => ({ ...i, auditId: audit._id, websiteId: audit.websiteId, workspaceId: audit.workspaceId })), { ordered: false });
    }

    audit.status = "completed";
    audit.score = computeScore(unique);
    audit.summary = { pagesCrawled: pages.length, ...summarize(unique) };
    audit.completedAt = new Date();
    await audit.save();
    await enqueueNotification({
      workspaceId: String(audit.workspaceId),
      event: "seo.completed",
      severity: (audit.summary.errors ?? 0) > 0 ? "medium" : "info",
      subject: `SEO audit completed for ${site.normalizedDomain}`,
      body: `Score: ${audit.score}/100. Errors: ${audit.summary.errors}, warnings: ${audit.summary.warnings}, notices: ${audit.summary.notices}.`,
      dedupeKey: `seo:${audit.id}:completed`,
    });
    if ((audit.summary.errors ?? 0) > 0) {
      await enqueueNotification({
        workspaceId: String(audit.workspaceId),
        event: "seo.critical",
        severity: "high",
        subject: `Critical SEO issues found for ${site.normalizedDomain}`,
        body: `Audit found ${audit.summary.errors} critical SEO issue(s). Score: ${audit.score}/100.`,
        dedupeKey: `seo:${audit.id}:critical`,
      });
    }
    return { status: audit.status, score: audit.score, pages: pages.length, issues: unique.length, sitemapFound: !!sitemap?.found, robotsFound: !!robotsTxt?.found, homeUrl };
  } catch (err) {
    audit.status = "failed";
    audit.error = String((err as Error).message ?? err).slice(0, 500);
    audit.completedAt = new Date();
    await audit.save();
    return { status: "failed" as const, error: audit.error };
  }
}
