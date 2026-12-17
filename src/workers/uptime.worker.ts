import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runUptimeCheck } from "../modules/uptime/uptime.service.js";

export function createUptimeWorker() {
  const worker = new Worker(
    QUEUE_NAMES.uptime,
    async (job) => runUptimeCheck(job.data.monitorId),
    { connection: redis, concurrency: env.UPTIME_WORKER_CONCURRENCY },
  );
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, monitorId: job?.data?.monitorId, err: err.message }, "Uptime job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Uptime worker error"));
  return worker;
}
