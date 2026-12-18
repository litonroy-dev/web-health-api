import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { paginationSchema } from "../../utils/pagination.js";

export const idParams = z.object({ id: objectId });
export const createAuditSchema = z.object({
  websiteId: objectId,
  maxPages: z.number().int().min(1).max(50).default(10),
  maxDepth: z.number().int().min(0).max(5).default(2),
});
export const listQuery = paginationSchema.extend({
  websiteId: objectId.optional(),
  status: z.enum(["queued", "running", "completed", "failed"]).optional(),
});
export const issuesQuery = paginationSchema.extend({
  severity: z.enum(["critical", "warning", "notice"]).optional(),
  type: z.string().trim().max(80).optional(),
});
