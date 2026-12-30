import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/utils/ssrf.js", async (orig) => {
  const actual = await orig<typeof import("../src/utils/ssrf.js")>();
  return {
    ...actual,
    assertSafeUrl: vi.fn(async (raw: string) => new URL(raw)),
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
vi.mock("../src/jobs/notification.jobs.js", () => ({ enqueueNotification: vi.fn(async () => {}) }));
import { enqueueNotification } from "../src/jobs/notification.jobs.js";
import { safeFetch } from "../src/utils/ssrf.js";
import { enqueueManualCheck } from "../src/jobs/uptime.jobs.js";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { Monitor } from "../src/modules/monitors/monitor.model.js";
import { UptimeCheck } from "../src/modules/uptime/uptimeCheck.model.js";
import { Incident } from "../src/modules/incidents/incident.model.js";
import { IncidentEvent } from "../src/modules/incidents/incidentEvent.model.js";
import { runUptimeCheck } from "../src/modules/uptime/uptime.service.js";
import { sha256 } from "../src/utils/crypto.js";

const API = "/api/v1";
const password = "Passw0rdOK";
const fetchMock = vi.mocked(safeFetch);
const ALL = [User, Workspace, WorkspaceMember, AuditLog, RefreshToken, Website, Monitor, UptimeCheck, Incident, IncidentEvent];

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

async function setup(over: Record<string, unknown> = {}, domain = "example.com") {
  const user = await makeUser("alice");
  const site = await Website.create({
    name: domain, url: `https://${domain}`, normalizedDomain: domain, workspaceId: user.workspaceId,
    createdBy: new mongoose.Types.ObjectId(), verificationToken: "wh-test", verificationStatus: "verified", monitoringEnabled: true,
  });
  const res = await as(user, "post", "/monitors").send({ websiteId: site.id, name: "Home", ...over });
  return { user, site, monitor: res.body.data.monitor as { _id: string } };
}
const ok = (over = {}) => ({ status: 200, body: "Welcome", responseTimeMs: 100, ...over }) as never;
const run = (id: string) => runUptimeCheck(id, { retryDelayMs: 0 });
async function toDown(id: string) {
  fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
  return run(id);
}
async function toUp(id: string) {
  fetchMock.mockResolvedValueOnce(ok());
  return run(id);
}

describe("incidents + uptime hook", { timeout: 20_000 }, () => {
  it("opens one incident on down, no duplicate while ongoing, resolves on recovery", async () => {
    const { monitor, site, user } = await setup({ retries: 0 });
    const first = await toDown(monitor._id);
    expect(first).toMatchObject({ transition: "down" });
    expect(await Incident.countDocuments()).toBe(1);
    const incident = await Incident.findOne();
    expect(incident).toMatchObject({ monitorId: new mongoose.Types.ObjectId(monitor._id), websiteId: site._id, status: "open" });
    expect(incident!.detectedCheckId).toBeDefined();
    expect(await IncidentEvent.countDocuments({ type: "detected" })).toBe(1);

    await toDown(monitor._id);
    expect(await Incident.countDocuments()).toBe(1);
    expect(await IncidentEvent.countDocuments({ type: "detected" })).toBe(1);
    expect((await as(user, "get", "/incidents")).body.data.pagination.total).toBe(1);

    const recovered = await toUp(monitor._id);
    expect(recovered).toMatchObject({ transition: "recovered" });
    const resolved = await Incident.findOne();
    expect(resolved).toMatchObject({ status: "resolved" });
    expect(resolved!.resolvedAt).toBeInstanceOf(Date);
    expect(resolved!.durationSeconds).toBeGreaterThanOrEqual(0);
    expect(resolved!.resolvedCheckId).toBeDefined();
    expect(await IncidentEvent.countDocuments({ type: "resolved" })).toBe(1);
    await toUp(monitor._id);
    expect(await Incident.countDocuments()).toBe(1);
  });

  it("alerts again when a manually resolved monitor is still down", async () => {
    const { monitor, user } = await setup({ retries: 0 });
    await toDown(monitor._id);
    await as(user, "post", `/incidents/${(await Incident.findOne())!.id}/resolve`);
    vi.mocked(enqueueNotification).mockClear();

    expect(await toDown(monitor._id)).toMatchObject({ transition: "down" });
    const reopened = await Incident.findOne({ status: "open" });
    expect(await Incident.countDocuments()).toBe(2);
    expect(enqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ event: "monitor.down", dedupeKey: `monitor:${monitor._id}:down:${reopened!.id}` }));
    expect(await toDown(monitor._id)).toMatchObject({ transition: null });
  });

  it("lists, filters and serves incident timeline", async () => {
    const { monitor, site, user } = await setup({ retries: 0 });
    await toDown(monitor._id);
    const id = (await Incident.findOne())!.id;
    const list = await as(user, "get", `/incidents?status=open&websiteId=${site.id}&monitorId=${monitor._id}&limit=1`);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.pagination.total).toBe(1);
    expect((await as(user, "get", "/incidents?status=resolved")).body.data.items).toHaveLength(0);
    expect((await as(user, "get", `/incidents/${id}`)).body.data.incident.status).toBe("open");
    const timeline = await as(user, "get", `/incidents/${id}/timeline`);
    expect(timeline.body.data.events).toHaveLength(1);
    expect(timeline.body.data.events[0]).toMatchObject({ type: "detected" });
    expect((await as(user, "get", "/incidents?status=invalid")).status).toBe(400);
    expect((await as(user, "get", `/incidents/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });

  it("updates, acknowledges and manually resolves with RBAC", async () => {
    const { monitor, user } = await setup({ retries: 0 });
    await toDown(monitor._id);
    const id = (await Incident.findOne())!.id;
    expect((await as(user, "patch", `/incidents/${id}`).send({ status: "investigating", title: "Investigating outage" })).body.data.incident).toMatchObject({ status: "investigating", title: "Investigating outage" });
    vi.mocked(enqueueNotification).mockClear();
    const ack = await as(user, "post", `/incidents/${id}/acknowledge`);
    await as(user, "post", `/incidents/${id}/acknowledge`); // a second click stays quiet
    expect(enqueueNotification).toHaveBeenCalledOnce();
    expect(enqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ event: "incident.acknowledged", body: "alice user is looking into it" }));
    expect(ack.body.data.incident).toMatchObject({ status: "acknowledged" });
    expect(ack.body.data.incident.acknowledgedAt).toBeDefined();
    vi.mocked(enqueueNotification).mockClear();
    const resolved = await as(user, "post", `/incidents/${id}/resolve`);
    expect(enqueueNotification).toHaveBeenCalledOnce();
    expect(enqueueNotification).toHaveBeenCalledWith(expect.objectContaining({ event: "incident.resolved", body: "Incident resolved manually" }));
    expect(enqueueManualCheck).toHaveBeenCalledWith(monitor._id);
    expect(resolved.body.data.incident).toMatchObject({ status: "resolved" });
    expect(resolved.body.data.incident.durationSeconds).toBeGreaterThanOrEqual(0);
    expect((await as(user, "post", `/incidents/${id}/acknowledge`)).status).toBe(400);
    expect((await as(user, "patch", `/incidents/${id}`).send({})).status).toBe(400);
    expect((await as(user, "patch", `/incidents/${id}`).send({ status: "resolved" })).status).toBe(400);
    expect(await IncidentEvent.countDocuments({ type: "acknowledged" })).toBe(2); // both clicks are on the timeline
    expect(await AuditLog.countDocuments({ action: "incident.acknowledged" })).toBe(2);
    expect(await AuditLog.countDocuments({ action: "incident.resolved" })).toBe(1);
  });

  it("enforces workspace isolation, role checks and authentication", async () => {
    const { monitor, user } = await setup({ retries: 0 });
    await toDown(monitor._id);
    const id = (await Incident.findOne())!.id;
    const bob = await makeUser("bob");
    for (const res of [
      await as(bob, "get", `/incidents/${id}`),
      await as(bob, "get", `/incidents/${id}/timeline`),
      await as(bob, "patch", `/incidents/${id}`).send({ status: "investigating" }),
      await as(bob, "post", `/incidents/${id}/acknowledge`),
      await as(bob, "post", `/incidents/${id}/resolve`),
      await as(bob, "get", "/incidents", user.workspaceId),
    ]) expect(res.status).toBe(404);
    expect((await as(bob, "get", "/incidents")).body.data.items).toHaveLength(0);
    expect((await request(app).get(`${API}/incidents`)).status).toBe(401);

    const inv = await as(user, "post", `/workspaces/${user.workspaceId}/members/invite`).send({ email: bob.email, role: "viewer" });
    await WorkspaceMember.updateOne({ _id: inv.body.data.member._id }, { inviteTokenHash: sha256("incident-token-bob") });
    await bob.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "incident-token-bob" });
    expect((await as(bob, "get", `/incidents/${id}`, user.workspaceId)).status).toBe(200);
    expect((await as(bob, "patch", `/incidents/${id}`, user.workspaceId).send({ title: "x" })).status).toBe(403);
    expect((await as(bob, "post", `/incidents/${id}/acknowledge`, user.workspaceId)).status).toBe(403);
    expect((await as(bob, "post", `/incidents/${id}/resolve`, user.workspaceId)).status).toBe(403);

    // a member may edit, but not resolve through PATCH
    await WorkspaceMember.updateOne({ _id: inv.body.data.member._id }, { role: "member" });
    expect((await as(bob, "patch", `/incidents/${id}`, user.workspaceId).send({ title: "x" })).status).toBe(200);
    expect((await as(bob, "patch", `/incidents/${id}`, user.workspaceId).send({ status: "resolved" })).status).toBe(403);
    await WorkspaceMember.updateOne({ _id: inv.body.data.member._id }, { role: "admin" });
    expect((await as(bob, "patch", `/incidents/${id}`, user.workspaceId).send({ status: "resolved" })).status).toBe(200);
  });

  it("cascades incident events when a monitor or website is deleted", async () => {
    const { monitor, site, user } = await setup({ retries: 0 });
    await toDown(monitor._id);
    expect((await as(user, "delete", `/monitors/${monitor._id}`)).status).toBe(200);
    expect(await Incident.countDocuments()).toBe(0);
    expect(await IncidentEvent.countDocuments()).toBe(0);

    const { monitor: m2, site: site2 } = await setup({ retries: 0 }, "other.com");
    await toDown(m2._id);
    expect((await as(user, "delete", `/websites/${site2.id}`)).status).toBe(200);
    expect(await Incident.countDocuments()).toBe(0);
    expect(await IncidentEvent.countDocuments()).toBe(0);
    expect(site2).toBeDefined();
  });
});
