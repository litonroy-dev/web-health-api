import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { paginationSchema } from "../../utils/pagination.js";

export const idParams = z.object({ id: objectId });
export const createSchema = z.object({ websiteId: objectId });
export const listQuery = paginationSchema.extend({ websiteId: objectId.optional(), status: z.enum(["queued","running","completed","failed"]).optional() });
export const issuesQuery = paginationSchema.extend({ severity: z.enum(["critical","high","medium","low","info"]).optional() });
