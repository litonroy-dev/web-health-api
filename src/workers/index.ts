import { connectDatabase, disconnectDatabase } from "../config/database.js";
import { connectRedis, redis } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { closeQueues } from "../queues/index.js";
import { reconcileSchedulers } from "../jobs/uptime.jobs.js";
import { createUptimeWorker } from "./uptime.worker.js";

// Separate process from the API: `npm run worker`
async function main() {
  await connectDatabase();
  await connectRedis();
  const workers = [createUptimeWorker()];
  await reconcileSchedulers();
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
