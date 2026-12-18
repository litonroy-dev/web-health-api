import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./seo.controller.js";
import * as v from "./seo.validation.js";

const createLimit = rateLimit({ windowMs: 60_000, limit: 10, skip: () => env.NODE_ENV === "test",
  message: { success: false, message: "Too many SEO audits", errors: [] } });

export const seoRouter = Router();
seoRouter.use(requireAuth);

seoRouter.post("/audits", createLimit, requireWorkspaceHeader("member"), validate({ body: v.createAuditSchema }), c.create);
seoRouter.get("/audits", requireWorkspaceHeader("viewer"), validate({ query: v.listQuery }), c.list);
seoRouter.get("/audits/:id", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.get);
seoRouter.get("/audits/:id/issues", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), validate({ query: v.issuesQuery }), c.issues);
seoRouter.post("/audits/:id/rerun", createLimit, validate({ params: v.idParams }), requireWorkspaceHeader("member"), c.rerun);
seoRouter.post("/audits/:id/recheck", createLimit, validate({ params: v.idParams }), requireWorkspaceHeader("member"), c.rerun);
