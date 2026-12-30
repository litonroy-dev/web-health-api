import type { Request, RequestHandler } from "express";
import { ok } from "../../utils/response.js";
import * as svc from "./notification.preferences.service.js";
const ctx = (req: Request) => ({ workspaceId: req.workspace!.id, userId: req.user!.id });
export const getPrefs: RequestHandler = async (req,res)=> ok(res,{preferences: svc.toPublicPreferences(await svc.getPreferences(ctx(req)))});
export const updatePrefs: RequestHandler = async (req,res)=> ok(res,{preferences: svc.toPublicPreferences(await svc.updatePreferences(ctx(req), req.body))}, "Preferences updated");
export const deliveries: RequestHandler = async (req,res)=> ok(res, await svc.listDeliveries(ctx(req), res.locals.query));
export const retryDelivery: RequestHandler = async (req,res)=> ok(res,{delivery: await svc.retryDelivery(ctx(req), req.params.id as string)}, "Delivery retried");
