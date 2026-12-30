import type { RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./auditLog.service.js";

export const list: RequestHandler = async (req, res) =>
  ok(res, await svc.listWorkspaceAuditLogs(req.workspace!.id, res.locals.query));
