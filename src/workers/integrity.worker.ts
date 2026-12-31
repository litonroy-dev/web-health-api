import { Worker } from "bullmq";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { enqueueIntegrityCheck } from "../jobs/integrity.jobs.js";
import { runIntegrityCheck } from "../modules/integrity/integrity.service.js";
import { Website } from "../modules/websites/website.model.js";

export function createIntegrityWorker() {
  const worker = new Worker(QUEUE_NAMES.integrity, async (job) => {
    if (job.name !== "sweep") return runIntegrityCheck(job.data.websiteId, job.data.deep);
    for await (const site of Website.find({ verificationStatus: "verified", monitoringEnabled: true }).select("_id").cursor()) {
      await enqueueIntegrityCheck(site.id);
    }
  }, { connection: redis, concurrency: 5 });
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, err: err.message }, "Integrity check failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Integrity worker error"));
  return worker;
}
