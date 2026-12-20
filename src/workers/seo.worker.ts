import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { runSeoAudit } from "../modules/seo/seo.service.js";
import { createScheduledSeoAudit } from "../jobs/seo.jobs.js";

export function createSeoWorker() {
  const worker = new Worker(
    QUEUE_NAMES.seo,
    async (job) => {
      if (job.data?.scheduled && job.data.websiteId) {
        const audit = await createScheduledSeoAudit(job.data.websiteId, { maxPages: job.data.maxPages ?? 10, maxDepth: job.data.maxDepth ?? 2 });
        if (!audit) return { skipped: "website-not-monitorable" as const };
        return runSeoAudit(String(audit._id));
      }
      return runSeoAudit(job.data.auditId);
    },
    { connection: redis, concurrency: Math.max(1, Math.floor(env.UPTIME_WORKER_CONCURRENCY / 2)) },
  );
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, auditId: job?.data?.auditId, err: err.message }, "SEO audit job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "SEO worker error"));
  return worker;
}
