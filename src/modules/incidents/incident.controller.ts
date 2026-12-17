import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./incident.service.js";

const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id, ip: req.ip });
const id = (req: Request) => req.params.id as string;

export const list: RequestHandler = async (req, res) => ok(res, await svc.listIncidents(ctx(req), res.locals.query));
export const get: RequestHandler = async (req, res) => ok(res, { incident: await svc.getIncident(ctx(req), id(req)) });
export const update: RequestHandler = async (req, res) => ok(res, { incident: await svc.updateIncident(ctx(req), id(req), req.body) }, "Incident updated");
export const acknowledge: RequestHandler = async (req, res) => ok(res, { incident: await svc.acknowledgeIncident(ctx(req), id(req)) }, "Incident acknowledged");
export const resolve: RequestHandler = async (req, res) => ok(res, { incident: await svc.resolveIncidentManually(ctx(req), id(req)) }, "Incident resolved");
export const timeline: RequestHandler = async (req, res) => ok(res, { events: await svc.timeline(ctx(req), id(req)) });
