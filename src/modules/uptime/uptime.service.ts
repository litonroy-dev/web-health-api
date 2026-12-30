import { safeFetch } from "../../utils/ssrf.js";
import { logger } from "../../utils/logger.js";
import { paginationMeta } from "../../utils/pagination.js";
import { Website } from "../websites/website.model.js";
import { Monitor, type MonitorDoc } from "../monitors/monitor.model.js";
import { UptimeCheck } from "./uptimeCheck.model.js";
import { hasActiveIncident, openIncident, resolveIncident } from "../incidents/incident.service.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";


interface AttemptResult { ok: boolean; statusCode?: number; responseTime: number; errorMessage?: string }
export type Transition = "down" | "recovered" | null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function attempt(m: MonitorDoc): Promise<AttemptResult> {
  const started = Date.now();
  try {
    const needsBody = m.type === "keyword";
    const res = await safeFetch(m.url, {
      method: needsBody ? "GET" : (m.method as "GET" | "HEAD"),
      timeoutMs: m.timeoutSeconds * 1000,
      maxBytes: needsBody ? 1_000_000 : 64_000,
    });
    const { min = 200, max = 399 } = m.expectedStatus ?? {};
    if (res.status < min || res.status > max) {
      return { ok: false, statusCode: res.status, responseTime: res.responseTimeMs, errorMessage: `Unexpected status code ${res.status}` };
    }
    if (needsBody && m.keyword?.text) {
      const found = res.body.toLowerCase().includes(m.keyword.text.toLowerCase());
      if (found !== (m.keyword.shouldExist ?? true)) {
        return { ok: false, statusCode: res.status, responseTime: res.responseTimeMs, errorMessage: found ? "Forbidden keyword found" : "Keyword not found" };
      }
    }
    return { ok: true, statusCode: res.status, responseTime: res.responseTimeMs };
  } catch (err) {
    return { ok: false, responseTime: Date.now() - started, errorMessage: String((err as Error).message ?? err).slice(0, 300) };
  }
}

/**
 * One scheduled check: up to 1 + retries attempts (a single transient failure never marks a site down),
 * then the failure threshold decides whether the monitor transitions to "down".
 */
export async function runUptimeCheck(monitorId: string, opts: { retryDelayMs?: number } = {}) {
  const monitor = await Monitor.findById(monitorId);
  if (!monitor || !monitor.enabled) return { skipped: "monitor-disabled" as const };
  const website = await Website.findOne({ _id: monitor.websiteId, workspaceId: monitor.workspaceId });
  if (!website || website.verificationStatus !== "verified" || !website.monitoringEnabled) {
    return { skipped: "website-not-monitorable" as const };
  }

  let result!: AttemptResult;
  let attempts = 0;
  for (let i = 0; i <= monitor.retries; i++) {
    attempts++;
    result = await attempt(monitor);
    if (result.ok) break;
    if (i < monitor.retries) await sleep(opts.retryDelayMs ?? 2_000);
  }

  const now = new Date();
  const check = await UptimeCheck.create({
    monitorId: monitor._id, websiteId: monitor.websiteId, workspaceId: monitor.workspaceId,
    status: result.ok ? "up" : "down", statusCode: result.statusCode, responseTime: result.responseTime,
    errorMessage: result.errorMessage, attempts, checkedAt: now,
  });


  const previous = monitor.status;
  let next = previous;
  if (result.ok) {
    monitor.consecutiveFailures = 0;
    next = "up";
  } else {
    monitor.consecutiveFailures += 1;
    if (monitor.consecutiveFailures >= monitor.failureThreshold) next = "down";
  }
  // Still down but its incident was resolved by hand: treat it as going down again.
  const reopened = previous === "down" && next === "down" && !(await hasActiveIncident(monitor._id));
  const transition: Transition = reopened || (previous !== "down" && next === "down") ? "down" : previous === "down" && next === "up" ? "recovered" : null;
  monitor.status = next;
  monitor.lastCheckedAt = now;
  if (next !== previous) monitor.lastStatusChangeAt = now;
  await monitor.save();

  if (transition === "down") {
    const incident = await openIncident(monitor, result.errorMessage, String(check._id));
    // A reopened outage gets its own key, so the cooldown of the earlier alert does not swallow it.
    const dedupeKey = reopened ? `monitor:${monitor.id}:down:${incident.id}` : `monitor:${monitor.id}:down`;
    await enqueueNotification({ workspaceId: String(monitor.workspaceId), event: "monitor.down", severity: "high", subject: `${monitor.name} is down`, body: result.errorMessage ?? "Monitor check failed", dedupeKey });
  }
  if (transition === "recovered") {
    await resolveIncident(monitor, String(check._id));
    await enqueueNotification({ workspaceId: String(monitor.workspaceId), event: "monitor.recovered", severity: "info", subject: `${monitor.name} recovered`, body: "Monitor is back up", dedupeKey: `monitor:${monitor.id}:recovered:${Date.now()}` });
  }
  if (transition) logger.info({ monitorId, websiteId: String(monitor.websiteId), transition, error: result.errorMessage }, "Monitor status changed");

  return { status: next, transition, attempts, monitorId, websiteId: String(monitor.websiteId), workspaceId: String(monitor.workspaceId), error: result.errorMessage };
}

export async function getHistory(workspaceId: string, monitorId: string, q: { page: number; limit: number; from?: Date; to?: Date; status?: "up" | "down" }) {
  const filter: Record<string, unknown> = { workspaceId, monitorId };
  if (q.status) filter.status = q.status;
  if (q.from || q.to) filter.checkedAt = { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) };
  const [items, total] = await Promise.all([
    UptimeCheck.find(filter).sort({ checkedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    UptimeCheck.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}

