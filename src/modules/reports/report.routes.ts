import { Router } from "express";
import type { RequestHandler } from "express";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireWorkspaceHeader } from "../workspaces/workspace.middleware.js";
import { validate } from "../../middlewares/validate.js";
import { z } from "zod";
import { ok, AppError } from "../../utils/response.js";
import { UptimeCheck } from "../uptime/uptimeCheck.model.js";
import { SeoAudit } from "../seo/seoAudit.model.js";
import { PerformanceAudit } from "../performance/performance.model.js";
import { SecurityAudit } from "../security/security.model.js";
import { Incident } from "../incidents/incident.model.js";
import { Website } from "../websites/website.model.js";
import { objectId } from "../../utils/validation.js";

const reportSchema = z.object({ websiteId: objectId, from: z.coerce.date().optional(), to: z.coerce.date().optional() });

async function ensureWebsite(workspaceId: string, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId }).select("_id");
  if (!site) throw new AppError(404, "Website not found");
}

const uptimeReport: RequestHandler = async (req,res)=>{
  const { websiteId, from, to } = req.body;
  const ws = req.workspace!.id;
  await ensureWebsite(ws, websiteId);
  const range: any = { workspaceId: ws, websiteId }; if (from||to) range.checkedAt = { ...(from&&{$gte:from}), ...(to&&{$lte:to}) };
  const [total, up] = await Promise.all([UptimeCheck.countDocuments(range), UptimeCheck.countDocuments({ ...range, status:"up" })]);
  ok(res,{ type:"uptime", websiteId, from, to, totalChecks: total, upChecks: up, uptimePercent: total? Math.round((up/total)*10000)/100 : null });
};
const seoReport: RequestHandler = async (req,res)=>{
  const { websiteId, from, to } = req.body; const ws=req.workspace!.id; await ensureWebsite(ws, websiteId);
  const q:any={workspaceId:ws,websiteId}; if(from||to) q.createdAt={...(from&&{$gte:from}),...(to&&{$lte:to})};
  const items = await SeoAudit.find(q).sort({createdAt:-1}).limit(20);
  ok(res,{ type:"seo", websiteId, items });
};
const performanceReport: RequestHandler = async (req,res)=>{
  const { websiteId, from, to } = req.body; const ws=req.workspace!.id; await ensureWebsite(ws, websiteId);
  const q:any={workspaceId:ws,websiteId}; if(from||to) q.createdAt={...(from&&{$gte:from}),...(to&&{$lte:to})};
  const items = await PerformanceAudit.find(q).sort({createdAt:-1}).limit(20);
  ok(res,{ type:"performance", websiteId, items });
};
const securityReport: RequestHandler = async (req,res)=>{
  const { websiteId, from, to } = req.body; const ws=req.workspace!.id; await ensureWebsite(ws, websiteId);
  const q:any={workspaceId:ws,websiteId}; if(from||to) q.createdAt={...(from&&{$gte:from}),...(to&&{$lte:to})};
  const items = await SecurityAudit.find(q).sort({createdAt:-1}).limit(20);
  ok(res,{ type:"security", websiteId, items });
};
const incidentReport: RequestHandler = async (req,res)=>{
  const { websiteId, from, to } = req.body; const ws=req.workspace!.id; await ensureWebsite(ws, websiteId);
  const q:any={workspaceId:ws,websiteId}; if(from||to) q.createdAt={...(from&&{$gte:from}),...(to&&{$lte:to})};
  const items = await Incident.find(q).sort({createdAt:-1}).limit(100);
  ok(res,{ type:"incident", websiteId, count: items.length, items });
};

export const reportRouter = Router();
reportRouter.use(requireAuth);
reportRouter.post("/uptime", requireWorkspaceHeader("viewer"), validate({body:reportSchema}), uptimeReport);
reportRouter.post("/seo", requireWorkspaceHeader("viewer"), validate({body:reportSchema}), seoReport);
reportRouter.post("/performance", requireWorkspaceHeader("viewer"), validate({body:reportSchema}), performanceReport);
reportRouter.post("/security", requireWorkspaceHeader("viewer"), validate({body:reportSchema}), securityReport);
reportRouter.post("/incidents", requireWorkspaceHeader("viewer"), validate({body:reportSchema}), incidentReport);
