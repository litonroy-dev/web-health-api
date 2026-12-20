import { Worker } from "bullmq";
import { redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { QUEUE_NAMES } from "../queues/index.js";
import { processNotification } from "../modules/notifications/notification.service.js";

export function createNotificationWorker() {
  const worker = new Worker(QUEUE_NAMES.notification, async (job) => processNotification(job.data), { connection: redis, concurrency: 5 });
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, event: job?.data?.event, err: err.message }, "Notification job failed"));
  worker.on("error", (err) => logger.error({ err: err.message }, "Notification worker error"));
  return worker;
}
