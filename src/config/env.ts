import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(5000),
  API_PREFIX: z.string().default("/api/v1"),
  MONGODB_URI: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  FRONTEND_URL: z.string().url(),
  ADMIN_URL: z.string().url(),
  LOG_LEVEL: z.string().default("info"),
  UPTIME_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  UPTIME_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
  CHECK_RETENTION_DAYS: z.coerce.number().int().min(1).default(180),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = parsed.data;
