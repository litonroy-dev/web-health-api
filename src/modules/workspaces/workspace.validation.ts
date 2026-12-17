import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { checkSchedulesSchema } from "../checks/checks.validation.js";

export const workspaceParams = z.object({ workspaceId: objectId });
export const createWorkspaceSchema = z.object({ name: z.string().trim().min(2).max(100) });
export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  plan: z.enum(["free", "starter", "pro", "business"]).optional(),
  settings: z.object({
    timezone: z.string().min(1).max(64).optional(),
    checkSchedules: checkSchedulesSchema.optional(),
  }).refine((v) => Object.keys(v).length > 0, "Nothing to update").optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");
