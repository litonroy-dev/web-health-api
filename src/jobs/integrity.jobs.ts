import { getQueue, QUEUE_NAMES } from "../queues/index.js";

const SWEEP_MINUTES = 15;

export async function enqueueIntegrityCheck(websiteId: string, deep = false) {
  // One pending check per website; removed when done so the next one can be queued.
  await getQueue(QUEUE_NAMES.integrity).add("check", { websiteId, deep }, { jobId: `integrity-${deep ? "deep-" : ""}${websiteId}`, attempts: 2, removeOnComplete: true, removeOnFail: true });
}

/** A single repeating job that queues a check for every monitored website. */
export async function scheduleIntegritySweep() {
  await getQueue(QUEUE_NAMES.integrity).upsertJobScheduler("integrity-sweep", { every: SWEEP_MINUTES * 60_000 }, { name: "sweep", data: {} });
}
