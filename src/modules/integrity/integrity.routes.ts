import { Router, type Request } from "express";
import { z } from "zod";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import { ok } from "../../utils/response.js";
import { objectId } from "../../utils/validation.js";
import * as svc from "./integrity.service.js";

const params = z.object({ websiteId: objectId });
const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id, ip: req.ip });
const websiteId = (req: Request) => req.params.websiteId as string;

export const integrityRouter = Router();
integrityRouter.use(requireAuth);
integrityRouter.get("/:websiteId", validate({ params }), requireWorkspaceHeader("viewer"), async (req, res) => {
  ok(res, { integrity: await svc.getIntegrity(ctx(req), websiteId(req)) });
});
integrityRouter.post("/:websiteId/check", validate({ params }), requireWorkspaceHeader("member"), async (req, res) => {
  await svc.requestCheck(ctx(req), websiteId(req));
  ok(res, {}, "Check queued", 202);
});
// admin only: accepting silences the alert
integrityRouter.post("/:websiteId/accept", validate({ params }), requireWorkspaceHeader("admin"), async (req, res) => {
  ok(res, { integrity: await svc.acceptChanges(ctx(req), websiteId(req)) }, "Changes accepted");
});
