import { Router } from "express";
import { z } from "zod";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import { paginationSchema } from "../../utils/pagination.js";
import { objectId } from "../../utils/validation.js";
import * as c from "./notification.controller.js";
import { updatePrefSchema } from "./notification.validation.js";

export const notificationRouter = Router();
notificationRouter.use(requireAuth);
notificationRouter.get("/preferences", requireWorkspaceHeader("viewer"), c.getPrefs);
notificationRouter.patch("/preferences", requireWorkspaceHeader("member"), validate({ body: updatePrefSchema }), c.updatePrefs);
notificationRouter.get("/deliveries", requireWorkspaceHeader("admin"), validate({ query: paginationSchema }), c.deliveries);
notificationRouter.post("/deliveries/:id/retry", validate({ params: z.object({ id: objectId }) }), requireWorkspaceHeader("admin"), c.retryDelivery);
