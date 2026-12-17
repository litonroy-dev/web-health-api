import { Router } from "express";
import { validate } from "../../middlewares/validate.js";
import { requireWorkspaceRole } from "../workspaces/workspace.middleware.js";
import * as c from "./member.controller.js";
import * as v from "./member.validation.js";

// mounted at /workspaces/:workspaceId/members (requireAuth applied by parent)
export const memberRouter = Router({ mergeParams: true });
memberRouter.get("/", validate({ params: v.memberParams.pick({ workspaceId: true }) }), requireWorkspaceRole("viewer"), c.list);
memberRouter.post("/invite", validate({ params: v.memberParams.pick({ workspaceId: true }) }), requireWorkspaceRole("admin"), validate({ body: v.inviteSchema }), c.invite);
memberRouter.patch("/:memberId", validate({ params: v.memberParams }), requireWorkspaceRole("admin"), validate({ body: v.changeRoleSchema }), c.changeRole);
// any member may remove themselves (leave); removing others needs admin, enforced in service
memberRouter.delete("/:memberId", validate({ params: v.memberParams }), requireWorkspaceRole("viewer"), c.remove);

