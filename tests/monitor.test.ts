import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/utils/ssrf.js", async (orig) => {
  const actual = await orig<typeof import("../src/utils/ssrf.js")>();
  return {
    ...actual,
    assertSafeUrl: vi.fn(async (raw: string) => {
      const u = new URL(raw);
      if (["localhost", "127.0.0.1", "169.254.169.254"].includes(u.hostname)) throw new actual.SsrfError("Address not allowed");
      return u;
    }),
    safeFetch: vi.fn(),
  };
});
vi.mock("../src/jobs/checks.jobs.js", () => ({
  syncWebsiteSchedules: vi.fn(async () => {}),
  removeWebsiteSchedules: vi.fn(async () => {}),
  reconcileCheckSchedulers: vi.fn(async () => {}),
}));
vi.mock("../src/jobs/uptime.jobs.js", () => ({

  syncMonitorSchedule: vi.fn(async () => {}),
  removeMonitorSchedule: vi.fn(async () => {}),
  enqueueManualCheck: vi.fn(async () => {}),
  reconcileSchedulers: vi.fn(async () => {}),
}));
import { safeFetch } from "../src/utils/ssrf.js";
import * as jobs from "../src/jobs/uptime.jobs.js";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { Monitor } from "../src/modules/monitors/monitor.model.js";
import { UptimeCheck } from "../src/modules/uptime/uptimeCheck.model.js";
import { runUptimeCheck } from "../src/modules/uptime/uptime.service.js";
import { sha256 } from "../src/utils/crypto.js";

const API = "/api/v1";
const password = "Passw0rdOK";
const fetchMock = vi.mocked(safeFetch);
const ALL = [User, Workspace, WorkspaceMember, AuditLog, RefreshToken, Website, Monitor, UptimeCheck];

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await Promise.all(ALL.map((m: any) => m.init()));
});
beforeEach(async () => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  await Promise.all(ALL.map((m: any) => m.deleteMany({})));
});
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

type U = Awaited<ReturnType<typeof makeUser>>;
async function makeUser(name: string) {
  const email = `${name}@example.com`;
  await request(app).post(`${API}/auth/register`).send({ name: `${name} user`, email, password });
  const agent = request.agent(app);
  await agent.post(`${API}/auth/login`).send({ email, password });
  const ws = (await agent.get(`${API}/workspaces`)).body.data.workspaces[0];
  return { agent, email, workspaceId: (ws.id ?? ws._id) as string };
}
const as = (u: U, method: "get" | "post" | "patch" | "delete", path: string, workspaceId = u.workspaceId) =>
  u.agent[method](`${API}${path}`).set("X-Workspace-Id", workspaceId);

/** A verified, monitoring-enabled website in the user's workspace. */
async function makeSite(u: U, domain = "example.com", verified = true) {
  const site = await Website.create({
    name: domain, url: `https://${domain}`, normalizedDomain: domain, workspaceId: u.workspaceId,
    createdBy: new mongoose.Types.ObjectId(), verificationToken: "wh-test",
    verificationStatus: verified ? "verified" : "pending", monitoringEnabled: verified,
  });
  return site;
}
const makeMonitor = async (u: U, over: Record<string, unknown> = {}) => {
  const site = await makeSite(u);
  const res = await as(u, "post", "/monitors").send({ websiteId: site.id, name: "Home", ...over });
  return { site, res, monitor: res.body.data?.monitor };
};

describe("monitor API", () => {
  it("creates a monitor for a verified website and schedules it", async () => {
    const a = await makeUser("alice");
    const { res, monitor } = await makeMonitor(a);
    expect(res.status).toBe(201);
    expect(monitor).toMatchObject({ url: "https://example.com/", type: "http", intervalMinutes: 5, retries: 2, status: "unknown", enabled: true });
    expect(jobs.syncMonitorSchedule).toHaveBeenCalledWith({ id: monitor._id, enabled: true, intervalMinutes: 5 });
  });
  it("requires a verified website, an in-domain safe URL, and valid input", async () => {
    const a = await makeUser("alice");
    const pending = await makeSite(a, "pending.com", false);
    expect((await as(a, "post", "/monitors").send({ websiteId: pending.id, name: "x" })).status).toBe(400);
    const site = await makeSite(a);
    const post = (body: object) => as(a, "post", "/monitors").send({ websiteId: site.id, name: "x", ...body });
    expect((await post({ url: "http://127.0.0.1" })).status).toBe(400);
    expect((await post({ url: "https://evil.com/path" })).body.message).toMatch(/domain/);
    expect((await post({ url: "https://notexample.com" })).status).toBe(400);
    expect((await post({ url: "https://api.example.com/health" })).status).toBe(201); // subdomain OK
    expect((await post({ type: "keyword" })).status).toBe(400);                        // keyword missing
    expect((await post({ intervalMinutes: 0 })).status).toBe(400);
    expect((await post({ expectedStatus: { min: 500, max: 200 } })).status).toBe(400);
  });
  it("enforces the workspace monitor limit", async () => {
    const a = await makeUser("alice");
    await Workspace.updateOne({ _id: a.workspaceId }, { "limits.maxMonitors": 1 });
    const { site } = await makeMonitor(a);
    expect((await as(a, "post", "/monitors").send({ websiteId: site.id, name: "2" })).status).toBe(403);
  });
  it("updates and re-syncs the schedule; disabling removes it", async () => {
    const a = await makeUser("alice");
    const { monitor } = await makeMonitor(a);
    const res = await as(a, "patch", `/monitors/${monitor._id}`).send({ intervalMinutes: 15 });
    expect(res.body.data.monitor.intervalMinutes).toBe(15);
    expect(jobs.syncMonitorSchedule).toHaveBeenLastCalledWith({ id: monitor._id, enabled: true, intervalMinutes: 15 });
    await as(a, "patch", `/monitors/${monitor._id}`).send({ enabled: false });
    expect(jobs.syncMonitorSchedule).toHaveBeenLastCalledWith({ id: monitor._id, enabled: false, intervalMinutes: 15 });
    expect((await as(a, "patch", `/monitors/${monitor._id}`).send({})).status).toBe(400);
  });
  it("queues manual checks (202) except for disabled monitors", async () => {
    const a = await makeUser("alice");
    const { monitor } = await makeMonitor(a);
    expect((await as(a, "post", `/monitors/${monitor._id}/check`)).status).toBe(202);
    expect(jobs.enqueueManualCheck).toHaveBeenCalledWith(monitor._id);
    await Monitor.updateOne({ _id: monitor._id }, { enabled: false });
    expect((await as(a, "post", `/monitors/${monitor._id}/check`)).status).toBe(400);
  });
  it("lists with filters and serves paginated history", async () => {
    const a = await makeUser("alice");
    const { monitor, site } = await makeMonitor(a);
    expect((await as(a, "get", "/monitors?status=down")).body.data.items).toHaveLength(0);
    expect((await as(a, "get", `/monitors?websiteId=${site.id}`)).body.data.pagination.total).toBe(1);
    const base = { monitorId: monitor._id, websiteId: site._id, workspaceId: a.workspaceId };
    await UptimeCheck.create([
      { ...base, status: "up", checkedAt: new Date("2026-01-01") },
      { ...base, status: "down", checkedAt: new Date("2026-01-02") },
      { ...base, status: "up", checkedAt: new Date("2026-01-03") },
    ]);
    const all = await as(a, "get", `/monitors/${monitor._id}/history?limit=2`);
    expect(all.body.data.items).toHaveLength(2);
    expect(all.body.data.items[0].status).toBe("up"); // newest first
    expect(all.body.data.pagination.total).toBe(3);
    expect((await as(a, "get", `/monitors/${monitor._id}/history?status=down`)).body.data.items).toHaveLength(1);
    expect((await as(a, "get", `/monitors/${monitor._id}/history?from=2026-01-02&to=2026-01-02T23:00:00Z`)).body.data.items).toHaveLength(1);
  });
  it("deleting a monitor / website cascades checks and schedules", async () => {
    const a = await makeUser("alice");
    const { monitor, site } = await makeMonitor(a);
    await UptimeCheck.create({ monitorId: monitor._id, websiteId: site._id, workspaceId: a.workspaceId, status: "up" });
    expect((await as(a, "delete", `/websites/${site.id}`)).status).toBe(200);
    expect(jobs.removeMonitorSchedule).toHaveBeenCalledWith(monitor._id);
    expect(await Monitor.countDocuments()).toBe(0);
    expect(await UptimeCheck.countDocuments()).toBe(0);
  });
  it("enforces roles and workspace isolation", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    const { monitor, site } = await makeMonitor(a);
    for (const res of [
      await as(b, "get", `/monitors/${monitor._id}`),
      await as(b, "patch", `/monitors/${monitor._id}`).send({ name: "hacked" }),
      await as(b, "delete", `/monitors/${monitor._id}`),
      await as(b, "post", `/monitors/${monitor._id}/check`),
      await as(b, "get", `/monitors/${monitor._id}/history`),
      await as(b, "post", "/monitors").send({ websiteId: site.id, name: "steal" }),
      await as(b, "get", "/monitors", a.workspaceId),
    ]) expect(res.status).toBe(404);
    expect((await as(b, "get", "/monitors")).body.data.items).toHaveLength(0);
    expect((await request(app).get(`${API}/monitors`)).status).toBe(401);
    // viewer: read only
    const inv = await a.agent.post(`${API}/workspaces/${a.workspaceId}/members/invite`).send({ email: b.email, role: "viewer" });
    await WorkspaceMember.updateOne({ _id: inv.body.data.member._id }, { inviteTokenHash: sha256("token-for-bob-1") });
    await b.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "token-for-bob-1" });
    expect((await as(b, "get", `/monitors/${monitor._id}`, a.workspaceId)).status).toBe(200);
    expect((await as(b, "patch", `/monitors/${monitor._id}`, a.workspaceId).send({ name: "x" })).status).toBe(403);
    expect((await as(b, "delete", `/monitors/${monitor._id}`, a.workspaceId)).status).toBe(403);
  });
});

describe("runUptimeCheck", () => {
  const ok = (over = {}) => ({ status: 200, body: "<html>Welcome</html>", responseTimeMs: 120, ...over }) as never;
  const run = (id: string) => runUptimeCheck(id, { retryDelayMs: 0 });
  async function setup(over: Record<string, unknown> = {}) {
    const a = await makeUser("alice");
    const { monitor } = await makeMonitor(a, over);
    return { a, id: monitor._id as string };
  }

  it("records an up check and marks the monitor up", async () => {
    const { id } = await setup();
    fetchMock.mockResolvedValueOnce(ok());
    const r = await run(id);
    expect(r).toMatchObject({ status: "up", transition: null, attempts: 1 });
    const check = await UptimeCheck.findOne();
    expect(check).toMatchObject({ status: "up", statusCode: 200, responseTime: 120, attempts: 1 });
    expect((await Monitor.findById(id))!.status).toBe("up");
  });
  it("a single transient failure does not mark the site down (retry succeeds)", async () => {
    const { id } = await setup();
    fetchMock.mockRejectedValueOnce(new Error("socket hang up")).mockResolvedValueOnce(ok());
    const r = await run(id);
    expect(r).toMatchObject({ status: "up", attempts: 2 });
    expect(await UptimeCheck.countDocuments({ status: "down" })).toBe(0);
  });
  it("marks down after retries are exhausted, records one check, and reports the transition once", async () => {
    const { id } = await setup({ retries: 2 });
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const first = await run(id);
    expect(first).toMatchObject({ status: "down", transition: "down", attempts: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(await UptimeCheck.countDocuments()).toBe(1);
    const second = await run(id);
    expect(second).toMatchObject({ status: "down", transition: null }); // no repeated "down" events
    const m = (await Monitor.findById(id))!;
    expect(m.consecutiveFailures).toBe(2);
  });
  it("detects recovery", async () => {
    const { id } = await setup({ retries: 0 });
    fetchMock.mockRejectedValueOnce(new Error("boom"));
    await run(id);
    fetchMock.mockResolvedValueOnce(ok());
    const r = await run(id);
    expect(r).toMatchObject({ status: "up", transition: "recovered" });
    expect((await Monitor.findById(id))!.consecutiveFailures).toBe(0);
  });
  it("honours the failure threshold", async () => {
    const { id } = await setup({ retries: 0, failureThreshold: 3 });
    fetchMock.mockRejectedValue(new Error("boom"));
    expect((await run(id)) as any).toMatchObject({ transition: null });
    expect((await run(id)) as any).toMatchObject({ transition: null });
    expect((await run(id)) as any).toMatchObject({ status: "down", transition: "down" });
  });
  it("treats unexpected status codes as failures and respects a custom expected range", async () => {
    const { id } = await setup({ retries: 0 });
    fetchMock.mockResolvedValueOnce(ok({ status: 503 }));
    const r: any = await run(id);
    expect(r).toMatchObject({ status: "down", error: "Unexpected status code 503" });
    expect(await UptimeCheck.findOne()).toMatchObject({ statusCode: 503, errorMessage: "Unexpected status code 503" });
    await Monitor.updateOne({ _id: id }, { expectedStatus: { min: 200, max: 599 } });
    fetchMock.mockResolvedValueOnce(ok({ status: 503 }));
    expect(((await run(id)) as any).status).toBe("up");
  });
  it("keyword monitors check the body (case-insensitive, shouldExist)", async () => {
    const { id } = await setup({ type: "keyword", keyword: { text: "WELCOME", shouldExist: true }, retries: 0 });
    fetchMock.mockResolvedValueOnce(ok());
    expect(((await run(id)) as any).status).toBe("up");
    fetchMock.mockResolvedValueOnce(ok({ body: "<html>Error page</html>" }));
    expect(((await run(id)) as any)).toMatchObject({ status: "down", error: "Keyword not found" });
    await Monitor.updateOne({ _id: id }, { "keyword.shouldExist": false });
    fetchMock.mockResolvedValueOnce(ok({ body: "Fatal error" }));
    expect(((await run(id)) as any).status).toBe("up");
  });
  it("skips disabled monitors and unverified/non-monitored websites", async () => {
    const { id, a } = await setup();
    await Monitor.updateOne({ _id: id }, { enabled: false });
    expect(await run(id)).toEqual({ skipped: "monitor-disabled" });
    await Monitor.updateOne({ _id: id }, { enabled: true });
    await Website.updateMany({ workspaceId: a.workspaceId }, { monitoringEnabled: false });
    expect(await run(id)).toEqual({ skipped: "website-not-monitorable" });
    expect(await run(new mongoose.Types.ObjectId().toString())).toEqual({ skipped: "monitor-disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await UptimeCheck.countDocuments()).toBe(0);
  });
});


