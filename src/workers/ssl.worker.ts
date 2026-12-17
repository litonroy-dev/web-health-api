import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runSslCheck } from "../modules/checks/ssl.service.js";

export function createSslWorker() {
  const worker = new Worker(
    QUEUE_NAMES.ssl,
    async (job) => runSslCheck(job.data.websiteId),
    { connection: redis, concurrency: env.UPTIME_WORKER_CONCURRENCY },
  );
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, websiteId: job?.data?.websiteId, err: err.message }, "SSL check job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "SSL worker error"));
  return worker;
}
