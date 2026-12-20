import { getQueue, QUEUE_NAMES } from "../queues/index.js";
export async function enqueueSecurityAudit(auditId: string) {
  await getQueue(QUEUE_NAMES.security).add("security-audit", { auditId }, { jobId: `sec-${auditId}`, attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true });
}
