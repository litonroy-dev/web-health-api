import { Router } from "express";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import * as c from "./incident.controller.js";
import * as v from "./incident.validation.js";

export const incidentRouter = Router();
incidentRouter.use(requireAuth);

incidentRouter.get("/", requireWorkspaceHeader("viewer"), validate({ query: v.listQuery }), c.list);
incidentRouter.get("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.get);
incidentRouter.get("/:id/timeline", validate({ params: v.idParams }), requireWorkspaceHeader("viewer"), c.timeline);
incidentRouter.patch("/:id", validate({ params: v.idParams }), requireWorkspaceHeader("member"), validate({ body: v.updateSchema }), c.update);
incidentRouter.post("/:id/acknowledge", validate({ params: v.idParams }), requireWorkspaceHeader("member"), c.acknowledge);
incidentRouter.post("/:id/resolve", validate({ params: v.idParams }), requireWorkspaceHeader("admin"), c.resolve);
