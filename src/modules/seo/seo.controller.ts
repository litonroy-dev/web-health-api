import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./seo.service.js";

const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id, ip: req.ip });
const id = (req: Request) => req.params.id as string;

export const create: RequestHandler = async (req, res) => ok(res, { audit: await svc.createAudit(ctx(req), req.body) }, "SEO audit queued", 202);
export const list: RequestHandler = async (req, res) => ok(res, await svc.listAudits(ctx(req), res.locals.query));
export const get: RequestHandler = async (req, res) => ok(res, { audit: await svc.getAudit(ctx(req), id(req)) });
export const issues: RequestHandler = async (req, res) => ok(res, await svc.listIssues(ctx(req), id(req), res.locals.query));
export const rerun: RequestHandler = async (req, res) => ok(res, { audit: await svc.rerunAudit(ctx(req), id(req)) }, "SEO audit queued", 202);
