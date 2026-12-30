import { AppError } from "../../utils/response.js";
import { WorkspaceMember } from "../workspace-members/member.model.js";
import { Website } from "../websites/website.model.js";
import { deleteMonitorsForWebsite } from "../monitors/monitor.service.js";
import { deleteIncidentsForWebsite } from "../incidents/incident.service.js";
import { deleteChecksForWebsite } from "../checks/checks.service.js";
import { removeWebsiteSchedules, syncWebsiteSchedules } from "../../jobs/checks.jobs.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Workspace } from "./workspace.model.js";
import { deleteIntegrityForWebsite } from "../integrity/integrity.service.js";

export async function createWorkspace(user: { id: string; email: string }, name: string, ip?: string) {
  const workspace = await Workspace.create({ name, ownerId: user.id });
  await WorkspaceMember.create({
    workspaceId: workspace.id, userId: user.id, email: user.email, role: "owner", status: "active",
  });
  await recordAudit({ actorId: user.id, workspaceId: workspace.id, action: "workspace.created", targetType: "workspace", targetId: workspace.id, ip });
  return workspace;
}

export async function listMyWorkspaces(userId: string) {
  const memberships = await WorkspaceMember.find({ userId, status: "active" });
  const roles = new Map(memberships.map((m) => [String(m.workspaceId), m.role]));
  const workspaces = await Workspace.find({ _id: { $in: [...roles.keys()] } }).sort({ createdAt: -1 });
  return workspaces.map((w) => ({ ...w.toJSON(), role: roles.get(w.id) }));
}

export async function getWorkspace(id: string) {
  const workspace = await Workspace.findById(id);
  if (!workspace) throw new AppError(404, "Workspace not found");
  return workspace;
}

export async function updateWorkspace(id: string, actorId: string, input: {
  name?: string;
  plan?: "free" | "starter" | "pro" | "business";
  settings?: { timezone?: string; checkSchedules?: Record<string, { enabled?: boolean; intervalMinutes?: number }> };
}, ip?: string) {
  const workspace = await getWorkspace(id);
  if (input.name) workspace.name = input.name;
  if (input.plan) workspace.plan = input.plan;
  if (input.settings?.timezone) workspace.set("settings.timezone", input.settings.timezone);
  if (input.settings?.checkSchedules) {
    for (const [kind, value] of Object.entries(input.settings.checkSchedules)) {
      for (const [field, v] of Object.entries(value)) workspace.set(`settings.checkSchedules.${kind}.${field}`, v);
    }
  }
  await workspace.save();
  await recordAudit({ actorId, workspaceId: id, action: "workspace.updated", targetType: "workspace", targetId: id, metadata: { fields: Object.keys(input) }, ip });
  if (input.plan || input.settings?.checkSchedules) {
    for (const site of await Website.find({ workspaceId: id }).select("_id")) await syncWebsiteSchedules(site.id);
  }
  return workspace;
}

export async function deleteWorkspace(id: string, actorId: string, ip?: string) {
  for (const site of await Website.find({ workspaceId: id }).select("_id")) {
    await removeWebsiteSchedules(site.id);
    await deleteMonitorsForWebsite(site.id);
    await deleteIncidentsForWebsite(site.id);
    await deleteChecksForWebsite(site.id);
    await deleteIntegrityForWebsite(site.id);
  }
  await Website.deleteMany({ workspaceId: id });
  await WorkspaceMember.deleteMany({ workspaceId: id });
  await Workspace.deleteOne({ _id: id });
  await recordAudit({ actorId, workspaceId: id, action: "workspace.deleted", targetType: "workspace", targetId: id, ip });
}
