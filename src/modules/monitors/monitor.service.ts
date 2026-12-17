import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { assertSafeUrl, SsrfError } from "../../utils/ssrf.js";
import { enqueueManualCheck, removeMonitorSchedule, syncMonitorSchedule } from "../../jobs/uptime.jobs.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Workspace } from "../workspaces/workspace.model.js";
import { Website } from "../websites/website.model.js";
import { normalizeDomain } from "../websites/website.utils.js";
import { UptimeCheck } from "../uptime/uptimeCheck.model.js";
import { getHistory } from "../uptime/uptime.service.js";
import { deleteIncidentsForMonitor, deleteIncidentsForWebsite } from "../incidents/incident.service.js";

import { Monitor } from "./monitor.model.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }

async function getOwned(ctx: Ctx, id: string) {
  const m = await Monitor.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!m) throw new AppError(404, "Monitor not found");
  return m;
}

/** SSRF-safe, and must belong to the verified domain so a verified claim can't be used to probe other hosts. */
async function validateMonitorUrl(raw: string, websiteDomain: string) {
  let url: URL;
  try { url = await assertSafeUrl(raw); } catch (err) {
    if (err instanceof SsrfError) throw new AppError(400, `URL rejected: ${err.message}`);
    throw err;
  }
  const host = normalizeDomain(url);
  if (host !== websiteDomain && !host.endsWith(`.${websiteDomain}`)) {
    throw new AppError(400, "Monitor URL must belong to the website's domain");
  }
  return url.toString();
}

export async function createMonitor(ctx: Ctx, input: Record<string, any>) {
  const website = await Website.findOne({ _id: input.websiteId, workspaceId: ctx.workspaceId });
  if (!website) throw new AppError(404, "Website not found");
  if (website.verificationStatus !== "verified") throw new AppError(400, "Verify website ownership before creating monitors");

  const workspace = await Workspace.findById(ctx.workspaceId);
  const limit = workspace?.limits?.maxMonitors ?? 10;
  if ((await Monitor.countDocuments({ workspaceId: ctx.workspaceId })) >= limit) {
    throw new AppError(403, `Monitor limit reached (${limit}) for this workspace`);
  }
  const url = await validateMonitorUrl(input.url ?? website.url, website.normalizedDomain);
  const { websiteId: _w, url: _u, ...rest } = input;
  const monitor = await Monitor.create({ ...rest, url, websiteId: website._id, workspaceId: ctx.workspaceId, createdBy: ctx.userId });
  await syncMonitorSchedule({ id: monitor.id, enabled: monitor.enabled, intervalMinutes: monitor.intervalMinutes });
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "monitor.created", targetType: "monitor", targetId: monitor.id, ip: ctx.ip });
  return monitor;
}

export async function listMonitors(ctx: Ctx, q: { page: number; limit: number; websiteId?: string; status?: string; enabled?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.websiteId) filter.websiteId = q.websiteId;
  if (q.status) filter.status = q.status;
  if (q.enabled) filter.enabled = q.enabled === "true";
  const [items, total] = await Promise.all([
    Monitor.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    Monitor.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}

export const getMonitor = (ctx: Ctx, id: string) => getOwned(ctx, id);

export async function updateMonitor(ctx: Ctx, id: string, input: Record<string, any>) {
  const monitor = await getOwned(ctx, id);
  if (input.url) {
    const website = await Website.findOne({ _id: monitor.websiteId, workspaceId: ctx.workspaceId });
    input.url = await validateMonitorUrl(input.url, website!.normalizedDomain);
  }
  if (input.type === "keyword" && !input.keyword && !monitor.keyword?.text) throw new AppError(400, "keyword is required for keyword monitors");
  monitor.set(input);
  await monitor.save();
  await syncMonitorSchedule({ id, enabled: monitor.enabled, intervalMinutes: monitor.intervalMinutes });
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "monitor.updated", targetType: "monitor", targetId: id, metadata: { fields: Object.keys(input) }, ip: ctx.ip });
  return monitor;
}

export async function deleteMonitor(ctx: Ctx, id: string) {
  const monitor = await getOwned(ctx, id);
  await removeMonitorSchedule(id);
  await UptimeCheck.deleteMany({ monitorId: id });
  await deleteIncidentsForMonitor(id);
  await monitor.deleteOne();

  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "monitor.deleted", targetType: "monitor", targetId: id, ip: ctx.ip });
}

export async function triggerCheck(ctx: Ctx, id: string) {
  const monitor = await getOwned(ctx, id);
  if (!monitor.enabled) throw new AppError(400, "Monitor is disabled");
  await enqueueManualCheck(id);
}

export async function history(ctx: Ctx, id: string, q: Parameters<typeof getHistory>[2]) {
  await getOwned(ctx, id);
  return getHistory(ctx.workspaceId, id, q);
}

/** Cascade used when a website (or its whole workspace) is deleted. */
export async function deleteMonitorsForWebsite(websiteId: string) {
  const monitors = await Monitor.find({ websiteId }).select("_id");
  for (const m of monitors) await removeMonitorSchedule(m.id);
  await UptimeCheck.deleteMany({ websiteId });
  await deleteIncidentsForWebsite(websiteId);
  await Monitor.deleteMany({ websiteId });

}

