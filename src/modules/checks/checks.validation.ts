import { z } from "zod";
import { CHECK_LIMITS } from "./checks.types.js";

const schedule = (kind: keyof typeof CHECK_LIMITS) => z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(CHECK_LIMITS[kind].min).max(CHECK_LIMITS[kind].max).optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const checkSchedulesSchema = z.object({
  ssl: schedule("ssl").optional(),
  dns: schedule("dns").optional(),
  domainExpiry: schedule("domainExpiry").optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");
