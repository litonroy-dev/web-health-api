import { Router, type RequestHandler } from "express";
import { AppError } from "../../utils/response.js";
import { ROLE_RANK, type WorkspaceRole } from "../workspaces/workspace.types.js";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./incident.controller.js";
import * as v from "./incident.validation.js";

// PATCH is open to members, but resolving needs the same role as POST /:id/resolve.
const adminToResolve: RequestHandler = (req, _res, next) => {
  if (req.body.status === "resolved" && ROLE_RANK[req.workspace!.role as WorkspaceRole] < ROLE_RANK.admin) {
    throw new AppError(403, "Insufficient permissions");
  }
  next();
};

export const incidentRouter = Router();
incidentRouter.use(requireAuth);

incidentRouter.get("/", requireWorkspaceHeader("viewer"), validate({ query: v.listQuery }), c.list);
incidentRouter.get("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.get);
incidentRouter.get("/:id/timeline", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.timeline);
incidentRouter.patch("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("member"), validate({ body: v.updateSchema }), adminToResolve, c.update);
incidentRouter.post("/:id/acknowledge", validate({ params: v.idParams }), requireWorkspaceHeader("member"), c.acknowledge);
incidentRouter.post("/:id/resolve", validate({ params: v.idParams }), requireWorkspaceHeader("admin"), c.resolve);
