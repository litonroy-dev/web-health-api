import { Types } from "mongoose";
import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import type { MonitorDoc } from "../monitors/monitor.model.js";
import { Incident, type IncidentStatus } from "./incident.model.js";
import { IncidentEvent, type IncidentEventType } from "./incidentEvent.model.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";
import { logger } from "../../utils/logger.js";
import { enqueueManualCheck } from "../../jobs/uptime.jobs.js";
import { User } from "../users/user.model.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }
const ACTIVE: IncidentStatus[] = ["open", "investigating", "acknowledged"];

async function addEvent(incidentId: string, workspaceId: string, type: IncidentEventType, message: string, actorId?: string, meta?: object) {
  await IncidentEvent.create({ incidentId, workspaceId, type, message, actorId, meta, at: new Date() });
}

export async function openIncident
(monitor: MonitorDoc, errorMessage?: string, checkId?: string) {
  const startedAt = new Date();
  let incident;
  try {
    incident = await Incident.findOneAndUpdate(
      { monitorId: monitor._id, status: { $in: ACTIVE } },
      {
        $setOnInsert: {
          workspaceId: monitor.workspaceId,
          websiteId: monitor.websiteId,
          monitorId: monitor._id,
          status: "open",
          title: `${monitor.name} is down`,
          startedAt,
          lastErrorMessage: errorMessage,
          detectedCheckId: checkId ? new Types.ObjectId(checkId) : undefined,
        },
      },
      { returnDocument: "after", upsert: true, setDefaultsOnInsert: true },
    );
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
    incident = await Incident.findOne({ monitorId: monitor._id, status: { $in: ACTIVE } });
    if (!incident) throw err;
  }
  await addEvent(incident.id, String(monitor.workspaceId), "detected", "Incident detected", undefined, { checkId, error: errorMessage });
  await enqueueNotification({ workspaceId: String(monitor.workspaceId), event: "incident.created", severity: "high", subject: `Incident: ${monitor.name}`, body: errorMessage ?? "Incident detected", dedupeKey: `incident:${incident.id}:created` });
  return incident;
}

export async function resolveIncident
(monitor: MonitorDoc, checkId?: string) {
  const active = await Incident.find({ monitorId: monitor._id, status: { $in: ACTIVE } });
  const now = new Date();
  for (const incident of active) {
    incident.status = "resolved";
    incident.resolvedAt = now;
    incident.durationSeconds = Math.max(0, Math.round((now.getTime() - incident.startedAt.getTime()) / 1000));
    incident.resolvedCheckId = checkId ? new Types.ObjectId(checkId) : undefined;
    await incident.save();
    await addEvent(incident.id, String(monitor.workspaceId), "resolved", "Incident resolved", undefined, { checkId });
    await enqueueNotification({ workspaceId: String(monitor.workspaceId), event: "incident.resolved", severity: "info", subject: `Incident resolved: ${monitor.name}`, body: "Incident resolved automatically", dedupeKey: `incident:${incident.id}:resolved` });
  }
  return active.length;
}

export const hasActiveIncident = async (monitorId: Types.ObjectId) => Boolean(await Incident.exists({ monitorId, status: { $in: ACTIVE } }));

// The incident is already saved when these run, so a queue outage is logged, never returned to the caller.
async function bestEffort(incidentId: string, what: string, task: () => Promise<unknown>) {
  try {
    await task();
  } catch (err) {
    logger.error({ err, incidentId }, `Could not queue ${what}`);
  }
}

type SavedIncident = { id: string; workspaceId: unknown; monitorId: unknown; title: string };

/** Tells the team, then re-checks the monitor: a site that is still down opens a new incident and alerts again. */
async function afterManualResolve(incident: SavedIncident) {
  await bestEffort(incident.id, "incident notification", () => enqueueNotification({ workspaceId: String(incident.workspaceId), event: "incident.resolved", severity: "info", subject: `Incident resolved: ${incident.title}`, body: "Incident resolved manually", dedupeKey: `incident:${incident.id}:resolved` }));
  await bestEffort(incident.id, "monitor re-check", () => enqueueManualCheck(String(incident.monitorId)));
}

async function notifyAcknowledged(incident: SavedIncident, userId: string) {
  await bestEffort(incident.id, "incident notification", async () => {
    const user = await User.findById(userId).select("name");
    await enqueueNotification({ workspaceId: String(incident.workspaceId), event: "incident.acknowledged", severity: "info", subject: `Incident acknowledged: ${incident.title}`, body: `${user?.name ?? "A team member"} is looking into it`, dedupeKey: `incident:${incident.id}:acknowledged` });
  });
}

async function getOwned(ctx: Ctx, id: string) {
  const incident = await Incident.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!incident) throw new AppError(404, "Incident not found");
  return incident;
}

export async function listIncidents(ctx: Ctx, q: { page: number; limit: number; status?: string; websiteId?: string; monitorId?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.status) filter.status = q.status;
  if (q.websiteId) filter.websiteId = q.websiteId;
  if (q.monitorId) filter.monitorId = q.monitorId;
  const [items, total] = await Promise.all([
    Incident.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    Incident.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}

export const getIncident = (ctx: Ctx, id: string) => getOwned(ctx, id);

export async function updateIncident(ctx: Ctx, id: string, input: { status?: IncidentStatus; title?: string }) {
  const incident = await getOwned(ctx, id);
  const before = incident.status;
  if (incident.status === "resolved") throw new AppError(400, "Incident is already resolved");
  if (input.status === "resolved") {
    incident.status = "resolved";
    incident.resolvedAt = new Date();
    incident.durationSeconds = Math.max(0, Math.round((incident.resolvedAt.getTime() - incident.startedAt.getTime()) / 1000));
  } else if (input.status) {
    if (!ACTIVE.includes(input.status)) throw new AppError(400, "Invalid status transition");
    incident.status = input.status;
  }
  if (input.title) incident.title = input.title;
  await incident.save();
  if (input.status && before !== incident.status) {
    await addEvent(id, ctx.workspaceId, input.status === "resolved" ? "resolved" : "updated", `Status changed from ${before} to ${incident.status}`, ctx.userId);
  } else {
    await addEvent(id, ctx.workspaceId, "note", "Incident updated", ctx.userId);
  }
  if (incident.status === "resolved") await afterManualResolve(incident);
  else if (incident.status === "acknowledged" && before !== "acknowledged") await notifyAcknowledged(incident, ctx.userId);
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "incident.updated", targetType: "incident", targetId: id, metadata: { fields: Object.keys(input) }, ip: ctx.ip });
  return incident;
}

export async function acknowledgeIncident(ctx: Ctx, id: string) {
  const incident = await getOwned(ctx, id);
  if (incident.status === "resolved") throw new AppError(400, "Incident is already resolved");
  const before = incident.status;
  incident.status = "acknowledged";
  incident.acknowledgedAt = new Date();
  incident.acknowledgedBy = new Types.ObjectId(ctx.userId);
  await incident.save();
  await addEvent(id, ctx.workspaceId, "acknowledged", "Incident acknowledged", ctx.userId);
  if (before !== "acknowledged") await notifyAcknowledged(incident, ctx.userId);
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "incident.acknowledged", targetType: "incident", targetId: id, ip: ctx.ip });
  return incident;
}

export async function resolveIncidentManually(ctx: Ctx, id: string) {
  const incident = await getOwned(ctx, id);
  if (incident.status === "resolved") throw new AppError(400, "Incident is already resolved");
  incident.status = "resolved";
  incident.resolvedAt = new Date();
  incident.durationSeconds = Math.max(0, Math.round((incident.resolvedAt.getTime() - incident.startedAt.getTime()) / 1000));
  await incident.save();
  await addEvent(id, ctx.workspaceId, "resolved", "Incident resolved manually", ctx.userId);
  await afterManualResolve(incident);
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "incident.resolved", targetType: "incident", targetId: id, ip: ctx.ip });
  return incident;
}

export async function timeline(ctx: Ctx, id: string) {
  await getOwned(ctx, id);
  return IncidentEvent.find({ incidentId: id, workspaceId: ctx.workspaceId }).sort({ at: 1 });
}

export async function deleteIncidentsForWebsite(websiteId: string) {
  const incidents = await Incident.find({ websiteId }).select("_id");
  const ids = incidents.map((i) => i._id);
  await IncidentEvent.deleteMany({ incidentId: { $in: ids } });
  await Incident.deleteMany({ websiteId });
}

export async function deleteIncidentsForMonitor(monitorId: string) {
  const incidents = await Incident.find({ monitorId }).select("_id");
  const ids = incidents.map((i) => i._id);
  await IncidentEvent.deleteMany({ incidentId: { $in: ids } });
  await Incident.deleteMany({ monitorId });
}
