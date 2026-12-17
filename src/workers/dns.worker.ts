import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runDnsCheck } from "../modules/checks/dns.service.js";

export function createDnsWorker() {
  const worker = new Worker(
    QUEUE_NAMES.dns,
    async (job) => runDnsCheck(job.data.websiteId),
    { connection: redis, concurrency: env.UPTIME_WORKER_CONCURRENCY },
  );
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, websiteId: job?.data?.websiteId, err: err.message }, "DNS check job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "DNS worker error"));
  return worker;
}
