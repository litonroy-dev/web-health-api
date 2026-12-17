import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { paginationSchema } from "../../utils/pagination.js";

export const idParams = z.object({ id: objectId });
export const listQuery = paginationSchema.extend({
  status: z.enum(["open", "investigating", "acknowledged", "resolved"]).optional(),
  websiteId: objectId.optional(),
  monitorId: objectId.optional(),
});
export const updateSchema = z.object({
  status: z.enum(["investigating", "acknowledged", "resolved"]).optional(),
  title: z.string().trim().min(1).max(100).optional(),
}).refine((v) => Object.keys(v).length > 0, "Nothing to update");
