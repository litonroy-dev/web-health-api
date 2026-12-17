import { Router } from "express";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { acceptSchema } from "../workspace-members/member.validation.js";
import * as members from "../workspace-members/member.controller.js";
import { memberRouter } from "../workspace-members/member.routes.js";
import { requireWorkspaceRole } from "./workspace.middleware.js";
import * as c from "./workspace.controller.js";
import * as v from "./workspace.validation.js";

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

workspaceRouter.post("/", validate({ body: v.createWorkspaceSchema }), c.create);
workspaceRouter.get("/", c.list);
// must be declared before /:workspaceId routes
workspaceRouter.post("/invitations/accept", validate({ body: acceptSchema }), members.accept);

workspaceRouter.get("/:workspaceId", validate({ params: v.workspaceParams }), requireWorkspaceRole("viewer"), c.get);
workspaceRouter.patch("/:workspaceId", validate({ params: v.workspaceParams }), requireWorkspaceRole("admin"), validate({ body: v.updateWorkspaceSchema }), c.update);
workspaceRouter.delete("/:workspaceId", validate({ params: v.workspaceParams }), requireWorkspaceRole("owner"), c.remove);
workspaceRouter.use("/:workspaceId/members", memberRouter);

