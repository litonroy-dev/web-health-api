import { getQueue, QUEUE_NAMES } from "../queues/index.js";

export async function enqueueSeoAudit(auditId: string) {
  await getQueue(QUEUE_NAMES.seo).add("seo-audit", { auditId }, { jobId: `seo-audit-${auditId}`, attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true });
}
