import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { paginationSchema } from "../../utils/pagination.js";
import { VERIFICATION_METHODS } from "./website.types.js";
import { checkSchedulesSchema } from "../checks/checks.validation.js";

const seoSchedule = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(60).max(43200).optional(),
  maxPages: z.number().int().min(1).max(50).optional(),
  maxDepth: z.number().int().min(0).max(5).optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");

const url = z.string().trim().url().max(2048);
const settings = z.object({
  intervalMinutes: z.number().int().min(1).max(1440),
  timeoutSeconds: z.number().int().min(1).max(60),
  retries: z.number().int().min(0).max(5),
}).partial();

export const idParams = z.object({ id: objectId });
export const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  url,
  group: z.string().trim().min(1).max(50).optional(),
  monitoringSettings: settings.optional(),
  checkSchedules: checkSchedulesSchema.optional(),
  seoSchedule: seoSchedule.optional(),
});
export const updateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  url: url.optional(),
  group: z.string().trim().max(50).nullable().optional(),
  monitoringEnabled: z.boolean().optional(),
  monitoringSettings: settings.optional(),
  checkSchedules: checkSchedulesSchema.optional(),
  seoSchedule: seoSchedule.optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");
export const verifySchema = z.object({ method: z.enum(VERIFICATION_METHODS) });
export const listQuery = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  group: z.string().trim().max(50).optional(),
  verificationStatus: z.enum(["pending", "verified", "failed"]).optional(),
  monitoringEnabled: z.enum(["true", "false"]).optional(),
});
