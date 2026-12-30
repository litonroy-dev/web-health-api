import { app } from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { connectRedis, redis } from "./config/redis.js";
import { logger } from "./utils/logger.js";

async function main() {
  await connectDatabase();
  await connectRedis();
  // One-process mode for hosts without a separate worker service
  const workers = env.RUN_WORKERS ? await (await import("./workers/start.js")).startWorkers() : [];
  const server = app.listen(env.PORT, () =>
    logger.info(`API listening on http://localhost:${env.PORT}${env.API_PREFIX}`));

  const shutdown = async () => {
    server.close();
    await Promise.all(workers.map((w) => w.close()));
    await disconnectDatabase();
    redis.disconnect();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, "Startup failed");
  process.exit(1);
});
