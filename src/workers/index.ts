import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { connectRedis, redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { closeQueues } from "../queues/index.js";
import { reconcileSchedulers } from "../jobs/uptime.jobs.js";
import { reconcileCheckSchedulers } from "../jobs/checks.jobs.js";
import { createUptimeWorker } from "./uptime.worker.js";
import { createSslWorker } from "./ssl.worker.js";
import { createDnsWorker } from "./dns.worker.js";
import { createDomainExpiryWorker } from "./domainExpiry.worker.js";
import { createSeoWorker } from "./seo.worker.js";
import { reconcileSeoSchedulers } from "../jobs/seo.jobs.js";
import { createPerformanceWorker } from "./performance.worker.js";
import { createSecurityWorker } from "./security.worker.js";
import { createNotificationWorker } from "./notification.worker.js";
import { createAiWorker } from "./ai.worker.js";
import { createIntegrityWorker } from "./integrity.worker.js";
import { scheduleIntegritySweep } from "../jobs/integrity.jobs.js";

// Separate process from the API: `npm run worker`
async function main() {
  await connectDatabase();
  await connectRedis();
  const workers = [createUptimeWorker(), createSslWorker(), createDnsWorker(), createDomainExpiryWorker(), createSeoWorker(), createPerformanceWorker(), createSecurityWorker(), createNotificationWorker(), createAiWorker(), createIntegrityWorker()];
  await reconcileSchedulers();
  await reconcileCheckSchedulers();
  await reconcileSeoSchedulers();
  await scheduleIntegritySweep();
  logger.info("Workers started");

  const shutdown = async () => {
    logger.info("Shutting down workers…");
    await Promise.all(workers.map((w) => w.close())); // waits for in-flight jobs
    await closeQueues();
    await disconnectDatabase();
    redis.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, "Worker startup failed");
  process.exit(1);
});
