import mongoose from "mongoose";
import { Router } from "express";
import type { RequestHandler } from "express";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireSuperAdmin } from "./admin.middleware.js";
import { ok } from "../../utils/response.js";
import { User } from "../users/user.model.js";
import { Workspace } from "../workspaces/workspace.model.js";
import { Website } from "../websites/website.model.js";
import { Monitor } from "../monitors/monitor.model.js";
import { Incident } from "../incidents/incident.model.js";
import { AuditLog } from "../audit-logs/auditLog.model.js";
import { NotificationDelivery } from "../notifications/notification.model.js";
import { paginationSchema, paginationMeta } from "../../utils/pagination.js";
import { validate } from "../../middlewares/validate.js";
import { getQueue, QUEUE_NAMES } from "../../queues/index.js";
import { env } from "../../config/env.js";
import { z } from "zod";
import { objectId } from "../../utils/validation.js";
import { setVerificationByAdmin } from "../websites/website.service.js";

const dashboard: RequestHandler = async (_req,res) => {
  const [users, workspaces, websites, monitors, openIncidents] = await Promise.all([
    User.countDocuments(), Workspace.countDocuments(), Website.countDocuments(), Monitor.countDocuments(), Incident.countDocuments({ status: { $ne: "resolved" } })
  ]);
  ok(res, { users, workspaces, websites, monitors, openIncidents });
};
const listUsers: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([User.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), User.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listWorkspaces: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([Workspace.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), Workspace.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listWebsites: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([Website.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), Website.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listMonitors: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([Monitor.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), Monitor.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listIncidents: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([Incident.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), Incident.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listAuditLogs: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([AuditLog.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), AuditLog.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };
const listNotifications: RequestHandler = async (req,res)=>{ const q=res.locals.query; const [items,total]=await Promise.all([NotificationDelivery.find().sort({createdAt:-1}).skip((q.page-1)*q.limit).limit(q.limit), NotificationDelivery.countDocuments()]); ok(res,{items, pagination: paginationMeta(q.page,q.limit,total)}); };

const queueHealth: RequestHandler = async (_req,res)=> {
  const entries = await Promise.all(Object.entries(QUEUE_NAMES).map(async ([key,name]) => {
    try {
      const q = getQueue(name);
      const counts = await q.getJobCounts("waiting","active","completed","failed","delayed");
      return { key, name, counts };
    } catch (err) {
      return { key, name, error: String((err as Error).message ?? err) };
    }
  }));
  ok(res,{ queues: entries });
};

const systemHealth: RequestHandler = async (_req,res)=> ok(res,{
  status:"ok",
  time:new Date().toISOString(),
  mongo: mongoose.connection.readyState === 1 ? "up" : "down",
  env: env.NODE_ENV,
});

const integrations: RequestHandler = async (_req,res)=> ok(res,{
  pagespeed: Boolean(env.PAGESPEED_API_KEY),
  safeBrowsing: Boolean(env.SAFE_BROWSING_API_KEY),
  brevo: Boolean(env.BREVO_API_KEY && env.BREVO_SENDER_EMAIL),
  telegram: Boolean(env.TELEGRAM_BOT_TOKEN),
  gemini: Boolean(env.GEMINI_API_KEY),
});

const plans: RequestHandler = async (_req,res)=> ok(res,{ plans:[
  { key:"free", limits:{ maxWebsites:5, maxMembers:5, maxMonitors:10 } },
  { key:"starter", limits:{ maxWebsites:10, maxMembers:10, maxMonitors:25 } },
  { key:"pro", limits:{ maxWebsites:25, maxMembers:25, maxMonitors:75 } },
  { key:"business", limits:{ maxWebsites:100, maxMembers:100, maxMonitors:300 } },
]});

export const adminRouter = Router();
adminRouter.use(requireAuth, requireSuperAdmin);
adminRouter.get("/dashboard", dashboard);
adminRouter.get("/users", validate({query: paginationSchema}), listUsers);
adminRouter.get("/workspaces", validate({query: paginationSchema}), listWorkspaces);
adminRouter.get("/websites", validate({query: paginationSchema}), listWebsites);
adminRouter.get("/monitors", validate({query: paginationSchema}), listMonitors);
adminRouter.get("/incidents", validate({query: paginationSchema}), listIncidents);
adminRouter.get("/audit-logs", validate({query: paginationSchema}), listAuditLogs);
adminRouter.get("/notifications", validate({query: paginationSchema}), listNotifications);
adminRouter.get("/queue-health", queueHealth);
adminRouter.get("/system-health", systemHealth);
adminRouter.get("/integrations", integrations);
adminRouter.get("/plans", plans);
adminRouter.post(
  "/websites/:id/verification",
  validate({ params: z.object({ id: objectId }), body: z.object({ verified: z.boolean() }) }),
  async (req, res) => {
    const website = await setVerificationByAdmin({ userId: req.user!.id, ip: req.ip }, req.params.id as string, req.body.verified);
    ok(res, { website }, req.body.verified ? "Website verified" : "Verification removed");
  },
);
