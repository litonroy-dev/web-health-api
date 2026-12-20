import { getQueue, QUEUE_NAMES } from "../queues/index.js";
import { logger } from "../utils/logger.js";
import { Workspace } from "../modules/workspaces/workspace.model.js";
import { Website } from "../modules/websites/website.model.js";
import { SeoAudit } from "../modules/seo/seoAudit.model.js";

const SEO_MIN = 60;
const SEO_MAX = 43200;
const schedulerId = (websiteId: string) => `website:${websiteId}:seo`;

export async function enqueueSeoAudit(auditId: string) {
  await getQueue(QUEUE_NAMES.seo).add("seo-audit", { auditId }, { jobId: `seo-audit-${auditId}`, attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true });
}

function seoConfig(website: any, workspace: any) {
  const ws = workspace?.settings?.seoSchedule ?? {};
  const site = website.seoSchedule ?? {};
  const enabled = site.enabled ?? ws.enabled ?? false;
  const intervalMinutes = Math.min(SEO_MAX, Math.max(SEO_MIN, site.intervalMinutes ?? ws.intervalMinutes ?? 10080));
  const maxPages = site.maxPages ?? ws.maxPages ?? 10;
  const maxDepth = site.maxDepth ?? ws.maxDepth ?? 2;
  return { enabled, intervalMinutes, maxPages, maxDepth };
}

export async function syncSeoSchedule(websiteId: string) {
  const website = await Website.findById(websiteId);
  if (!website) return removeSeoSchedule(websiteId);
  const workspace = await Workspace.findById(website.workspaceId);
  const active = website.verificationStatus === "verified" && website.monitoringEnabled;
  const cfg = seoConfig(website, workspace);
  if (!active || !cfg.enabled) return removeSeoSchedule(websiteId);
  await getQueue(QUEUE_NAMES.seo).upsertJobScheduler(
    schedulerId(websiteId),
    { every: cfg.intervalMinutes * 60_000 },
    { name: "seo-scheduled", data: { websiteId, maxPages: cfg.maxPages, maxDepth: cfg.maxDepth, scheduled: true } },
  );
}

export async function removeSeoSchedule(websiteId: string) {
  await getQueue(QUEUE_NAMES.seo).removeJobScheduler(schedulerId(websiteId));
}

export async function reconcileSeoSchedulers() {
  let count = 0;
  for await (const site of Website.find({ verificationStatus: "verified", monitoringEnabled: true }).cursor()) {
    await syncSeoSchedule(site.id);
    count++;
  }
  logger.info({ count }, "SEO schedulers reconciled");
}

export async function createScheduledSeoAudit(websiteId: string, opts: { maxPages: number; maxDepth: number }) {
  const website = await Website.findOne({ _id: websiteId, verificationStatus: "verified", monitoringEnabled: true });
  if (!website) return null;
  return SeoAudit.create({
    workspaceId: website.workspaceId,
    websiteId: website._id,
    status: "queued",
    options: { maxPages: opts.maxPages, maxDepth: opts.maxDepth },
  });
}
