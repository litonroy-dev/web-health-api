import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as ws from "./workspace.service.js";

const wid = (req: Request) => req.params.workspaceId as string;

export const create: RequestHandler = async (req, res) =>
  ok(res, { workspace: await ws.createWorkspace(req.user!, req.body.name, req.ip) }, "Workspace created", 201);
export const list: RequestHandler = async (req, res) => ok(res, { workspaces: await ws.listMyWorkspaces(req.user!.id) });
export const get: RequestHandler = async (req, res) =>
  ok(res, { workspace: { ...(await ws.getWorkspace(wid(req))).toJSON(), role: req.workspace!.role } });
export const update: RequestHandler = async (req, res) =>
  ok(res, { workspace: await ws.updateWorkspace(wid(req), req.user!.id, req.body, req.ip) }, "Workspace updated");
export const remove: RequestHandler = async (req, res) => {
  await ws.deleteWorkspace(wid(req), req.user!.id, req.ip);
  ok(res, {}, "Workspace deleted");
};
