import { Redis } from "ioredis";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

// maxRetriesPerRequest: null is required by BullMQ workers
export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: true });
redis.on("error", (err) => logger.error({ err: err.message }, "Redis error"));

export async function connectRedis() {
  await redis.connect();
  logger.info("Redis connected");
}
