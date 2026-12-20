import { getQueue, QUEUE_NAMES } from "../queues/index.js";
export async function enqueueAiJob(analysisId: string) {
  await getQueue(QUEUE_NAMES.ai).add("ai-analysis", { analysisId }, { jobId: `ai-${analysisId}`, attempts: 2, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: true });
}
