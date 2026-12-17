import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./website.controller.js";
import * as v from "./website.validation.js";

// verification triggers outbound requests, so throttle it
const verifyLimit = rateLimit({ windowMs: 10 * 60_000, limit: 30, skip: () => env.NODE_ENV === "test",
  message: { success: false, message: "Too many verification attempts", errors: [] } });

export const websiteRouter = Router();
websiteRouter.use(requireAuth);

websiteRouter.post("/", requireWorkspaceHeader("member"), validate({ body: v.createSchema }), c.create);
websiteRouter.get("/", requireWorkspaceHeader("viewer"), validate({ query: v.listQuery }), c.list);
websiteRouter.get("/summary", requireWorkspaceHeader("viewer"), c.summary); // before /:id
websiteRouter.get("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.get);
websiteRouter.patch("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("member"), validate({ body: v.updateSchema }), c.update);
websiteRouter.delete("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("admin"), c.remove);
websiteRouter.post("/:id/verify", verifyLimit, validate({ params: v.idParams }), requireWorkspaceHeader("member"), validate({ body: v.verifySchema }), c.verify);
