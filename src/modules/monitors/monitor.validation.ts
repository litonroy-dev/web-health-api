import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { paginationSchema } from "../../utils/pagination.js";

const url = z.string().trim().url().max(2048);
const status = z.object({ min: z.number().int().min(100).max(599), max: z.number().int().min(100).max(599) })
  .refine((s) => s.min <= s.max, "min must be <= max");
const keyword = z.object({ text: z.string().trim().min(1).max(200), shouldExist: z.boolean().default(true) });
const tuning = {
  method: z.enum(["GET", "HEAD"]),
  expectedStatus: status,
  intervalMinutes: z.number().int().min(1).max(1440),
  timeoutSeconds: z.number().int().min(1).max(60),
  retries: z.number().int().min(0).max(5),
  failureThreshold: z.number().int().min(1).max(10),
};

export const idParams = z.object({ id: objectId });
export const createSchema = z.object({
  websiteId: objectId,
  name: z.string().trim().min(1).max(100),
  type: z.enum(["http", "keyword", "api"]).default("http"),
  url: url.optional(), // defaults to the website URL
  keyword: keyword.optional(),
}).extend(Object.fromEntries(Object.entries(tuning).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof tuning]: z.ZodOptional<(typeof tuning)[K]> })
  .refine((v) => v.type !== "keyword" || v.keyword, { message: "keyword is required for keyword monitors", path: ["keyword"] });

export const updateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  url: url.optional(),
  keyword: keyword.optional(),
  enabled: z.boolean().optional(),
}).extend(Object.fromEntries(Object.entries(tuning).map(([k, v]) => [k, v.optional()])) as { [K in keyof typeof tuning]: z.ZodOptional<(typeof tuning)[K]> })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const listQuery = paginationSchema.extend({
  websiteId: objectId.optional(),
  status: z.enum(["unknown", "up", "down"]).optional(),
  enabled: z.enum(["true", "false"]).optional(),
});
export const historyQuery = paginationSchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.enum(["up", "down"]).optional(),
});
