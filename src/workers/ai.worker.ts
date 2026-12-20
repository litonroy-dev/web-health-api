import { Worker } from "bullmq";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runAiAnalysis } from "../modules/ai/ai.service.js";

export function createAiWorker() {
  const worker = new Worker(QUEUE_NAMES.ai, async (job) => runAiAnalysis(job.data.analysisId), { connection: redis, concurrency: 2 });
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, analysisId: job?.data?.analysisId, err: err.message }, "AI job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "AI worker error"));
  return worker;
}
