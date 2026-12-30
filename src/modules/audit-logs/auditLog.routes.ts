import { Router } from "express";
import { z } from "zod";
import { validate } from "../../middlewares/validate.js";
import { paginationSchema } from "../../utils/pagination.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./auditLog.controller.js";

const listQuery = paginationSchema.extend({ action: z.string().trim().max(80).optional() });

export const auditLogRouter = Router();
auditLogRouter.use(requireAuth);
auditLogRouter.get("/", requireWorkspaceHeader("admin"), validate({ query: listQuery }), c.list);
