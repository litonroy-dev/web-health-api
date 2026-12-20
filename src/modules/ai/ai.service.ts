import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { AiAnalysis } from "./ai.model.js";
import { generateAiAnalysis } from "./ai.client.js";
import { Incident } from "../incidents/incident.model.js";
import { SeoIssue } from "../seo/seoIssue.model.js";
import { Website } from "../websites/website.model.js";
import { enqueueAiJob } from "../../jobs/ai.jobs.js";

interface Ctx { workspaceId: string; userId: string }

export async function requestIncidentRca(ctx: Ctx, incidentId: string) {
  const incident = await Incident.findOne({ _id: incidentId, workspaceId: ctx.workspaceId });
  if (!incident) throw new AppError(404, "Incident not found");
  const rec = await AiAnalysis.create({ workspaceId: ctx.workspaceId, type: "incident_rca", requestedBy: ctx.userId, status: "queued", promptContext: { incidentId } });
  await enqueueAiJob(String(rec._id));
  return rec;
}
export async function requestSeoSuggestions(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  const rec = await AiAnalysis.create({ workspaceId: ctx.workspaceId, websiteId, type: "seo_suggestions", requestedBy: ctx.userId, status: "queued", promptContext: { websiteId } });
  await enqueueAiJob(String(rec._id));
  return rec;
}
export async function chat(ctx: Ctx, message: string, websiteId?: string) {
  const rec = await AiAnalysis.create({ workspaceId: ctx.workspaceId, websiteId, type: "chat", requestedBy: ctx.userId, status: "queued", promptContext: { message, websiteId } });
  await enqueueAiJob(String(rec._id));
  return rec;
}

export async function requestErrorPatternDetection(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  const rec = await AiAnalysis.create({ workspaceId: ctx.workspaceId, websiteId, type: "error_pattern", requestedBy: ctx.userId, status: "queued", promptContext: { websiteId } });
  await enqueueAiJob(String(rec._id));
  return rec;
}

export async function requestFixVerification(ctx: Ctx, websiteId: string, incidentId?: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  const rec = await AiAnalysis.create({ workspaceId: ctx.workspaceId, websiteId, type: "fix_verification", requestedBy: ctx.userId, status: "queued", promptContext: { websiteId, incidentId } });
  await enqueueAiJob(String(rec._id));
  return rec;
}
export async function getAnalysis(ctx: Ctx, id: string) {
  const rec = await AiAnalysis.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!rec) throw new AppError(404, "AI analysis not found");
  return rec;
}
export async function listAnalyses(ctx: Ctx, q: { page:number; limit:number; type?:string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.type) filter.type = q.type;
  const [items,total] = await Promise.all([
    AiAnalysis.find(filter).sort({ createdAt:-1 }).skip((q.page-1)*q.limit).limit(q.limit),
    AiAnalysis.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page,q.limit,total) };
}

export async function runAiAnalysis(id: string) {
  const rec = await AiAnalysis.findById(id);
  if (!rec) return { skipped: "not-found" as const };
  try {
    let prompt = "";
    if (rec.type === "incident_rca") {
      const incident = await Incident.findById((rec.promptContext as any)?.incidentId);
      prompt = `You are an SRE assistant. Analyze this incident using only the provided data. Separate confirmed facts from possible causes.\nIncident: ${JSON.stringify(incident)}`;
    } else if (rec.type === "seo_suggestions") {
      const issues = await SeoIssue.find({ websiteId: rec.websiteId }).sort({ createdAt:-1 }).limit(30);
      prompt = `You are an SEO assistant. Suggest fixes based only on these detected issues.\nIssues: ${JSON.stringify(issues)}`;
    } else if (rec.type === "chat") {
      const msg = (rec.promptContext as any)?.message ?? "";
      prompt = `You are a website health assistant. Answer based on provided context only. Question: ${msg}`;
    } else if (rec.type === "error_pattern") {
      const incidents = await Incident.find({ websiteId: rec.websiteId }).sort({ createdAt:-1 }).limit(20).lean();
      prompt = `You are an SRE assistant. Detect recurring error patterns from these incidents only. Separate confirmed facts from possible causes.\nIncidents: ${JSON.stringify(incidents)}`;
    } else if (rec.type === "fix_verification") {
      const incidentId = (rec.promptContext as any)?.incidentId;
      const incident = incidentId ? await Incident.findById(incidentId).lean() : null;
      const recent = await Incident.find({ websiteId: rec.websiteId }).sort({ createdAt:-1 }).limit(10).lean();
      prompt = `You are an SRE assistant. Assess whether fixes likely worked based only on this data. Separate confirmed facts from possible causes.\nTarget incident: ${JSON.stringify(incident)}\nRecent incidents: ${JSON.stringify(recent)}`;
    } else {
      prompt = `Analyze context: ${JSON.stringify(rec.promptContext)}`;
    }
    const response = await generateAiAnalysis(prompt);
    rec.response = response as any; rec.status = "completed"; await rec.save();
    return { status: "completed" as const };
  } catch (err) {
    rec.status = "failed"; rec.error = String((err as Error).message ?? err).slice(0,500); await rec.save();
    return { status: "failed" as const, error: rec.error };
  }
}
