import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runPerformanceAudit } from "../modules/performance/performance.service.js";

export function createPerformanceWorker() {
  const worker = new Worker(QUEUE_NAMES.performance, async (job) => runPerformanceAudit(job.data.auditId), { connection: redis, concurrency: 2 });
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, auditId: job?.data?.auditId, err: err.message }, "Performance audit job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Performance worker error"));
  return worker;
}
