import { getQueue, QUEUE_NAMES } from "../queues/index.js";
import { Monitor } from "../modules/monitors/monitor.model.js";
import { logger } from "../utils/logger.js";

const queue = () => getQueue(QUEUE_NAMES.uptime);
const schedulerId = (monitorId: string) => `monitor:${monitorId}`;

/** Creates/updates (idempotent) or removes the repeating check for a monitor. */
export async function syncMonitorSchedule(m: { id: string; enabled: boolean; intervalMinutes: number }) {
  if (!m.enabled) return removeMonitorSchedule(m.id);
  await queue().upsertJobScheduler(
    schedulerId(m.id),
    { every: m.intervalMinutes * 60_000 },
    { name: "uptime-check", data: { monitorId: m.id }, opts: { attempts: 2, backoff: { type: "exponential", delay: 5_000 } } },
  );
}

export async function removeMonitorSchedule(monitorId: string) {
  await queue().removeJobScheduler(schedulerId(monitorId));
}

/** On-demand check. A fixed jobId de-duplicates clicks while one is already queued/running. */
export async function enqueueManualCheck(monitorId: string) {
  await queue().add("uptime-check", { monitorId, manual: true }, { jobId: `manual-${monitorId}`, removeOnComplete: true });
}

/** Re-creates every schedule from MongoDB (source of truth) — recovers from a flushed/new Redis. */
export async function reconcileSchedulers() {
  let count = 0;
  for await (const m of Monitor.find({ enabled: true }).cursor()) {
    await syncMonitorSchedule({ id: m.id, enabled: true, intervalMinutes: m.intervalMinutes });
    count++;
  }
  logger.info({ count }, "Uptime schedulers reconciled");
}
