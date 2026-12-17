import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runDomainExpiryCheck } from "../modules/checks/domain.service.js";

export function createDomainExpiryWorker() {
  const worker = new Worker(
    QUEUE_NAMES.domainExpiry,
    async (job) => runDomainExpiryCheck(job.data.websiteId),
    { connection: redis, concurrency: env.UPTIME_WORKER_CONCURRENCY },
  );
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, websiteId: job?.data?.websiteId, err: err.message }, "Domain expiry job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Domain expiry worker error"));
  return worker;
}
