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
  RUN_WORKERS: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  LOG_LEVEL: z.string().default("info"),
  UPTIME_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  UPTIME_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),
  CHECK_RETENTION_DAYS: z.coerce.number().int().min(1).default(180),
  PAGESPEED_API_KEY: z.string().optional(),
  SAFE_BROWSING_API_KEY: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().email().optional(),
  BREVO_SENDER_NAME: z.string().default("SiteStayUp"),
  SEND_VERIFICATION_EMAIL: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  // Encrypts users' own bot tokens; falls back to JWT_REFRESH_SECRET
  ENCRYPTION_KEY: z.string().min(32).optional(),
  GEMINI_API_KEY: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const env = parsed.data;
