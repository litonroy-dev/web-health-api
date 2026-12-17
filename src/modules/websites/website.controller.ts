import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./website.service.js";

const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id, ip: req.ip });
const id = (req: Request) => req.params.id as string;

export const create: RequestHandler = async (req, res) => ok(res, { website: await svc.createWebsite(ctx(req), req.body) }, "Website created successfully", 201);
export const list: RequestHandler = async (req, res) => ok(res, await svc.listWebsites(ctx(req), res.locals.query));
export const summary: RequestHandler = async (req, res) => ok(res, await svc.summary(ctx(req)));
export const get: RequestHandler = async (req, res) => ok(res, { website: await svc.getWebsite(ctx(req), id(req)) });
export const update: RequestHandler = async (req, res) => ok(res, { website: await svc.updateWebsite(ctx(req), id(req), req.body) }, "Website updated");
export const remove: RequestHandler = async (req, res) => { await svc.deleteWebsite(ctx(req), id(req)); ok(res, {}, "Website deleted"); };
export const verify: RequestHandler = async (req, res) => {
  const website = await svc.verifyWebsite(ctx(req), id(req), req.body.method);
  ok(res, { website }, website.verificationStatus === "verified" ? "Website verified" : "Verification failed");
};
