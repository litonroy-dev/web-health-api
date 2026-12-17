import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./monitor.service.js";

const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id, ip: req.ip });
const id = (req: Request) => req.params.id as string;

export const create: RequestHandler = async (req, res) => ok(res, { monitor: await svc.createMonitor(ctx(req), req.body) }, "Monitor created successfully", 201);
export const list: RequestHandler = async (req, res) => ok(res, await svc.listMonitors(ctx(req), res.locals.query));
export const get: RequestHandler = async (req, res) => ok(res, { monitor: await svc.getMonitor(ctx(req), id(req)) });
export const update: RequestHandler = async (req, res) => ok(res, { monitor: await svc.updateMonitor(ctx(req), id(req), req.body) }, "Monitor updated");
export const remove: RequestHandler = async (req, res) => { await svc.deleteMonitor(ctx(req), id(req)); ok(res, {}, "Monitor deleted"); };
export const check: RequestHandler = async (req, res) => { await svc.triggerCheck(ctx(req), id(req)); ok(res, {}, "Check queued", 202); };
export const history: RequestHandler = async (req, res) => ok(res, await svc.history(ctx(req), id(req), res.locals.query));
