import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./monitor.controller.js";
import * as v from "./monitor.validation.js";

const checkLimit = rateLimit({ windowMs: 60_000, limit: 20, skip: () => env.NODE_ENV === "test",
  message: { success: false, message: "Too many manual checks", errors: [] } });

export const monitorRouter = Router();
monitorRouter.use(requireAuth);

monitorRouter.post("/", requireWorkspaceHeader("member"), validate({ body: v.createSchema }), c.create);
monitorRouter.get("/", requireWorkspaceHeader("viewer"), validate({ query: v.listQuery }), c.list);
monitorRouter.get("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.get);
monitorRouter.patch("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("member"), validate({ body: v.updateSchema }), c.update);
monitorRouter.delete("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("admin"), c.remove);
monitorRouter.post("/:id/check", checkLimit, validate({ params: v.idParams }), requireWorkspaceHeader("member"), c.check);
monitorRouter.get("/:id/history", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), validate({ query: v.historyQuery }), c.history);
