import { Types } from "mongoose";
import { AppError } from "../../utils/response.js";
import { randomToken } from "../../utils/crypto.js";
import { paginationMeta } from "../../utils/pagination.js";
import { assertSafeUrl, SsrfError } from "../../utils/ssrf.js";
import { deleteMonitorsForWebsite } from "../monitors/monitor.service.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Workspace } from "../workspaces/workspace.model.js";
import { Website } from "./website.model.js";
import { canonicalUrl, escapeRegex, normalizeDomain } from "./website.utils.js";
import { checkOwnership, verificationInstructions } from "./website.verification.js";
import type { VerificationMethod } from "./website.types.js";
import { removeWebsiteSchedules, syncWebsiteSchedules } from "../../jobs/checks.jobs.js";
import { deleteChecksForWebsite } from "../checks/checks.service.js";
import { deleteSeoForWebsite } from "../seo/seo.service.js";
import { removeSeoSchedule, syncSeoSchedule } from "../../jobs/seo.jobs.js";
import { deletePerformanceForWebsite } from "../performance/performance.service.js";
import { deleteSecurityForWebsite } from "../security/security.service.js";
import { deleteIntegrityForWebsite } from "../integrity/integrity.service.js";


interface Ctx { workspaceId: string; userId: string; ip?: string }

async function safeParse(raw: string) {
  try {
    const url = await assertSafeUrl(raw);
    return { url: canonicalUrl(url), normalizedDomain: normalizeDomain(url) };
  } catch (err) {
    if (err instanceof SsrfError) throw new AppError(400, `URL rejected: ${err.message}`);
    throw err;
  }
}

const present = (w: InstanceType<typeof Website>) => ({
  ...w.toJSON(),
  verification: w.verificationStatus === "verified" ? undefined : verificationInstructions(w.normalizedDomain, w.verificationToken),
});

async function getOwned(ctx: Ctx, id: string) {
  const site = await Website.findOne({ _id: id, workspaceId: ctx.workspaceId }); // workspace-scoped
  if (!site) throw new AppError(404, "Website not found");
  return site;
}

const isDuplicate = (err: unknown) => (err as { code?: number })?.code === 11000;

export async function createWebsite(ctx: Ctx, input: { name: string; url: string; group?: string; monitoringSettings?: object; checkSchedules?: object; seoSchedule?: object }) {

  const workspace = await Workspace.findById(ctx.workspaceId);
  const limit = workspace?.limits?.maxWebsites ?? 5;
  if ((await Website.countDocuments({ workspaceId: ctx.workspaceId })) >= limit) {
    throw new AppError(403, `Website limit reached (${limit}) for this workspace`);
  }
  const { url, normalizedDomain } = await safeParse(input.url);
  try {
    const site = await Website.create({
      name: input.name, url, normalizedDomain, group: input.group, monitoringSettings: input.monitoringSettings,
      checkSchedules: input.checkSchedules,
      seoSchedule: input.seoSchedule,

      workspaceId: ctx.workspaceId, createdBy: ctx.userId, verificationToken: `wh-${randomToken(16)}`,
    });
    await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "website.created", targetType: "website", targetId: site.id, metadata: { domain: normalizedDomain }, ip: ctx.ip });
    await syncWebsiteSchedules(site.id);
    await syncSeoSchedule(site.id);
    return present(site);

  } catch (err) {
    if (isDuplicate(err)) throw new AppError(409, "This website already exists in the workspace");
    throw err;
  }
}

export async function listWebsites(ctx: Ctx, q: { page: number; limit: number; q?: string; group?: string; verificationStatus?: string; monitoringEnabled?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.group) filter.group = q.group;
  if (q.verificationStatus) filter.verificationStatus = q.verificationStatus;
  if (q.monitoringEnabled) filter.monitoringEnabled = q.monitoringEnabled === "true";
  if (q.q) {
    const re = new RegExp(escapeRegex(q.q), "i");
    filter.$or = [{ name: re }, { normalizedDomain: re }];
  }
  const [items, total] = await Promise.all([
    Website.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    Website.countDocuments(filter),
  ]);
  return { items: items.map((w) => w.toJSON()), pagination: paginationMeta(q.page, q.limit, total) };
}

export async function summary(ctx: Ctx) {
  const [byStatus, monitored, total] = await Promise.all([
    Website.aggregate([{ $match: { workspaceId: new Types.ObjectId(ctx.workspaceId) } }, { $group: { _id: "$verificationStatus", count: { $sum: 1 } } }]),
    Website.countDocuments({ workspaceId: ctx.workspaceId, monitoringEnabled: true }),
    Website.countDocuments({ workspaceId: ctx.workspaceId }),
  ]);
  const verification = { pending: 0, verified: 0, failed: 0, ...Object.fromEntries(byStatus.map((r) => [r._id, r.count])) };
  // Uptime status (up/down) is added with the monitoring module.
  return { total, monitored, verification };
}

export async function getWebsite(ctx: Ctx, id: string) {
  return present(await getOwned(ctx, id));
}

export async function updateWebsite(ctx: Ctx, id: string, input: {
  name?: string; url?: string; group?: string | null; monitoringEnabled?: boolean; monitoringSettings?: Record<string, number>;
  checkSchedules?: Record<string, { enabled?: boolean; intervalMinutes?: number }>;
  seoSchedule?: { enabled?: boolean; intervalMinutes?: number; maxPages?: number; maxDepth?: number };

}) {
  const site = await getOwned(ctx, id);
  if (input.name) site.name = input.name;
  if (input.group !== undefined) site.group = input.group ?? undefined;
  if (input.monitoringSettings) for (const [k, v] of Object.entries(input.monitoringSettings)) site.set(`monitoringSettings.${k}`, v);
  if (input.checkSchedules) for (const [kind, value] of Object.entries(input.checkSchedules)) {
    for (const [field, v] of Object.entries(value as any)) site.set(`checkSchedules.${kind}.${field}`, v);
  }
  if (input.seoSchedule) for (const [field, v] of Object.entries(input.seoSchedule)) site.set(`seoSchedule.${field}`, v);


  if (input.url) {
    const { url, normalizedDomain } = await safeParse(input.url);
    if (normalizedDomain !== site.normalizedDomain) {
      // new domain = new ownership claim
      site.normalizedDomain = normalizedDomain;
      site.verificationStatus = "pending";
      site.verificationMethod = undefined;
      site.verifiedAt = undefined;
      site.verificationToken = `wh-${randomToken(16)}`;
      site.monitoringEnabled = false;
    }
    if (url !== site.url) await deleteIntegrityForWebsite(id); // a different page needs a new baseline
    site.url = url;
  }
  if (input.monitoringEnabled !== undefined) {
    if (input.monitoringEnabled && site.verificationStatus !== "verified") {
      throw new AppError(400, "Verify website ownership before enabling monitoring");
    }
    site.monitoringEnabled = input.monitoringEnabled;
  }
  try {
    await site.save();
  } catch (err) {
    if (isDuplicate(err)) throw new AppError(409, "This website already exists in the workspace");
    throw err;
  }
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "website.updated", targetType: "website", targetId: id, metadata: { fields: Object.keys(input) }, ip: ctx.ip });
  await syncWebsiteSchedules(id);
  await syncSeoSchedule(id);
  return present(site);

}

export async function deleteWebsite(ctx: Ctx, id: string) {
  const site = await getOwned(ctx, id);
  await deleteMonitorsForWebsite(id);
  await deleteChecksForWebsite(id);
  await deleteSeoForWebsite(id);
  await deletePerformanceForWebsite(id);
  await deleteSecurityForWebsite(id);
  await deleteIntegrityForWebsite(id);
  await removeWebsiteSchedules(id);
  await removeSeoSchedule(id);
  await site.deleteOne();

  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "website.deleted", targetType: "website", targetId: id, metadata: { domain: site.normalizedDomain }, ip: ctx.ip });
}

/** Platform override: a super admin vouches for ownership, or withdraws it. */
export async function setVerificationByAdmin(actor: { userId: string; ip?: string }, id: string, verified: boolean) {
  const site = await Website.findById(id);
  if (!site) throw new AppError(404, "Website not found");
  site.verificationStatus = verified ? "verified" : "pending";
  site.verificationMethod = undefined; // no ownership proof was checked
  site.verifiedAt = verified ? new Date() : undefined;
  if (!verified) site.monitoringEnabled = false;
  await site.save();
  await recordAudit({ actorId: actor.userId, workspaceId: String(site.workspaceId), action: verified ? "website.verified_by_admin" : "website.unverified_by_admin", targetType: "website", targetId: id, metadata: { domain: site.normalizedDomain }, ip: actor.ip });
  await syncWebsiteSchedules(id);
  await syncSeoSchedule(id);
  return site;
}

export async function verifyWebsite(ctx: Ctx, id: string, method: VerificationMethod) {
  const site = await getOwned(ctx, id);
  const verified = await checkOwnership(method, site);
  site.verificationMethod = method;
  site.verificationStatus = verified ? "verified" : "failed";
  site.verifiedAt = verified ? new Date() : undefined;
  await site.save();
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: verified ? "website.verified" : "website.verification_failed", targetType: "website", targetId: id, metadata: { method }, ip: ctx.ip });
  await syncWebsiteSchedules(id);
  await syncSeoSchedule(id);
  return present(site);

}

