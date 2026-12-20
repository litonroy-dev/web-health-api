import { getQueue, QUEUE_NAMES } from "../queues/index.js";
export async function enqueuePerformanceAudit(auditId: string) {
  await getQueue(QUEUE_NAMES.performance).add("performance-audit", { auditId }, { jobId: `perf-${auditId}`, attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true });
}
