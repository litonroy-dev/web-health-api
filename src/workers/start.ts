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
import { logger } from "../utils/logger.js";

/** Creates every queue worker and its schedulers. Database and Redis must already be connected. */
export async function startWorkers() {
  const workers = [createUptimeWorker(), createSslWorker(), createDnsWorker(), createDomainExpiryWorker(), createSeoWorker(), createPerformanceWorker(), createSecurityWorker(), createNotificationWorker(), createAiWorker(), createIntegrityWorker()];
  await reconcileSchedulers();
  await reconcileCheckSchedulers();
  await reconcileSeoSchedulers();
  await scheduleIntegritySweep();
  logger.info("Workers started");
  return workers;
}
