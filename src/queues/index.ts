import { Queue } from "bullmq";
import { redis } from "../config/redis.js";

export const QUEUE_NAMES = {
  uptime: "uptime-check-queue",
  ssl: "ssl-check-queue",
  dns: "dns-check-queue",
  domainExpiry: "domain-expiry-queue",
  seo: "seo-audit-queue",
  performance: "performance-audit-queue",
  security: "security-audit-queue",
  notification: "notification-queue",
  ai: "ai-analysis-queue",
  report: "report-generation-queue",
  integrity: "integrity-check-queue",
} as const;
export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

const queues = new Map<QueueName, Queue>();

/**
 * Lazily creates a queue. Failed jobs are kept (capped) and act as the dead-letter set;
 * retries use exponential backoff for infrastructure errors.
 */
export function getQueue(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: redis,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 1000 },
      },
    });
    queues.set(name, q);
  }
  return q;
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}
