import { getQueue, QUEUE_NAMES, type QueueName } from "../queues/index.js";
import { logger } from "../utils/logger.js";
import { Workspace } from "../modules/workspaces/workspace.model.js";
import { Website } from "../modules/websites/website.model.js";
import { CHECK_LIMITS, PLAN_CHECK_SCHEDULES, type CheckKind } from "../modules/checks/checks.types.js";

const JOB_NAMES: Record<CheckKind, string> = {
  ssl: "ssl-check",
  dns: "dns-check",
  domainExpiry: "domain-expiry-check",
};
const SCHEDULERS: Record<CheckKind, QueueName> = {
  ssl: QUEUE_NAMES.ssl,
  dns: QUEUE_NAMES.dns,
  domainExpiry: QUEUE_NAMES.domainExpiry,
};
const schedulerId = (websiteId: string, kind: CheckKind) => `website:${websiteId}:${kind}`;

function minutes(kind: CheckKind, website: any, workspace: any) {
  const configured = website.checkSchedules?.[kind]?.intervalMinutes ?? workspace?.settings?.checkSchedules?.[kind]?.intervalMinutes;
  if (configured !== undefined) return configured;
  return PLAN_CHECK_SCHEDULES[workspace?.plan ?? "free"]?.[kind] ?? PLAN_CHECK_SCHEDULES.free[kind];
}

function enabled(kind: CheckKind, website: any, workspace: any) {
  const configured = website.checkSchedules?.[kind]?.enabled ?? workspace?.settings?.checkSchedules?.[kind]?.enabled;
  return configured !== undefined ? configured : true;
}

export async function syncWebsiteSchedules
(websiteId: string) {
  const website = await Website.findById(websiteId);
  if (!website) return removeWebsiteSchedules(websiteId);
  const workspace = await Workspace.findById(website.workspaceId);
  const active = website.verificationStatus === "verified" && website.monitoringEnabled;
  for (const kind of Object.keys(SCHEDULERS) as CheckKind[]) {
    if (!active || !enabled(kind, website, workspace)) {
      await getQueue(SCHEDULERS[kind]).removeJobScheduler(schedulerId(websiteId, kind));
      continue;
    }
    const interval = minutes(kind, website, workspace);
    const bound = CHECK_LIMITS[kind];
    await getQueue(SCHEDULERS[kind]).upsertJobScheduler(
      schedulerId(websiteId, kind),
      { every: Math.min(Math.max(interval, bound.min), bound.max) * 60_000 },
      { name: JOB_NAMES[kind], data: { websiteId } },
    );
  }
}

export async function removeWebsiteSchedules(websiteId: string) {
  for (const kind of Object.keys(SCHEDULERS) as CheckKind[]) {
    await getQueue(SCHEDULERS[kind]).removeJobScheduler(schedulerId(websiteId, kind));
  }
}

export async function reconcileCheckSchedulers() {
  let count = 0;
  for await (const site of Website.find({ verificationStatus: "verified", monitoringEnabled: true }).cursor()) {
    await syncWebsiteSchedules(site.id);
    count++;
  }
  logger.info({ count }, "Check schedulers reconciled");
}
