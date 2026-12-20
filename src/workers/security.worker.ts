import { Worker } from "bullmq";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runSecurityAudit } from "../modules/security/security.service.js";

export function createSecurityWorker() {
  const worker = new Worker(QUEUE_NAMES.security, async (job) => runSecurityAudit(job.data.auditId), { connection: redis, concurrency: 2 });
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, auditId: job?.data?.auditId, err: err.message }, "Security audit job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Security worker error"));
  return worker;
}
