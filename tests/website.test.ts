import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import dns from "node:dns";

// Network is mocked: every public-looking URL passes SSRF validation, safeFetch is scripted per test.
vi.mock("../src/jobs/checks.jobs.js", () => ({
  syncWebsiteSchedules: vi.fn(async () => {}),
  removeWebsiteSchedules: vi.fn(async () => {}),
  reconcileCheckSchedulers: vi.fn(async () => {}),
}));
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
import { safeFetch } from "../src/utils/ssrf.js";
import * as checkJobs from "../src/jobs/checks.jobs.js";

import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { sha256 } from "../src/utils/crypto.js";

const API = "/api/v1";
const password = "Passw0rdOK";
const fetchMock = vi.mocked(safeFetch);

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await Promise.all([User.init(), WorkspaceMember.init(), Website.init()]);
});
beforeEach(async () => {
  fetchMock.mockReset();
  await Promise.all([User, Workspace, WorkspaceMember, AuditLog, RefreshToken, Website].map((m: any) => m.deleteMany({})));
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
async function invite(owner: U, invitee: U, role: string) {
  const inv = await owner.agent.post(`${API}/workspaces/${owner.workspaceId}/members/invite`).send({ email: invitee.email, role });
  await WorkspaceMember.updateOne({ _id: inv.body.data.member._id }, { inviteTokenHash: sha256("t-" + invitee.email) });
  await invitee.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "t-" + invitee.email });
}
const create = async (u: U, url = "https://www.Example.com/", name = "Example") =>
  (await as(u, "post", "/websites").send({ name, url })).body.data?.website;

describe("create / validation", () => {
  it("creates a website with normalized domain and verification instructions", async () => {
    const a = await makeUser("alice");
    const res = await as(a, "post", "/websites").send({ name: "Example", url: "https://www.Example.com/#frag" });
    expect(res.status).toBe(201);
    const w = res.body.data.website;
    expect(w.normalizedDomain).toBe("example.com");
    expect(w.url).toBe("https://www.example.com");
    expect(w.verificationStatus).toBe("pending");
    expect(w.monitoringEnabled).toBe(false);
    expect(w.verification.dns.host).toBe("_webhealth-verify.example.com");
  });
  it("rejects SSRF targets and bad input", async () => {
    const a = await makeUser("alice");
    for (const url of ["http://localhost", "http://127.0.0.1", "http://169.254.169.254/latest"]) {
      const res = await as(a, "post", "/websites").send({ name: "x", url });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/URL rejected/);
    }
    expect((await as(a, "post", "/websites").send({ name: "x", url: "nope" })).status).toBe(400);
    expect((await as(a, "post", "/websites").send({ url: "https://a.com" })).status).toBe(400);
  });
  it("requires auth and a valid workspace header", async () => {
    const a = await makeUser("alice");
    expect((await request(app).get(`${API}/websites`)).status).toBe(401);
    expect((await a.agent.get(`${API}/websites`)).status).toBe(400);
    expect((await a.agent.get(`${API}/websites`).set("X-Workspace-Id", "bad")).status).toBe(400);
  });
  it("rejects duplicate domains per workspace but allows them across workspaces", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    expect((await as(a, "post", "/websites").send({ name: "A", url: "https://example.com" })).status).toBe(201);
    expect((await as(a, "post", "/websites").send({ name: "B", url: "https://www.example.com/other" })).status).toBe(409);
    expect((await as(b, "post", "/websites").send({ name: "A", url: "https://example.com" })).status).toBe(201);
  });
  it("enforces the workspace website limit", async () => {
    const a = await makeUser("alice");
    await Workspace.updateOne({ _id: a.workspaceId }, { "limits.maxWebsites": 1 });
    await create(a, "https://one.com");
    expect((await as(a, "post", "/websites").send({ name: "2", url: "https://two.com" })).status).toBe(403);
  });
});

describe("list / get / update / delete", () => {
  it("paginates and filters", async () => {
    const a = await makeUser("alice");
    await Workspace.updateOne({ _id: a.workspaceId }, { "limits.maxWebsites": 10 });
    for (const d of ["alpha", "beta", "gamma"]) await as(a, "post", "/websites").send({ name: d, url: `https://${d}.com`, group: d === "gamma" ? "g2" : "g1" });
    const page = await as(a, "get", "/websites?limit=2&page=1");
    expect(page.body.data.items).toHaveLength(2);
    expect(page.body.data.pagination).toMatchObject({ total: 3, totalPages: 2 });
    expect((await as(a, "get", "/websites?group=g2")).body.data.items).toHaveLength(1);
    expect((await as(a, "get", "/websites?q=alp")).body.data.items[0].name).toBe("alpha");
    expect((await as(a, "get", "/websites?q=.*")).body.data.items).toHaveLength(0); // regex is escaped
    expect((await as(a, "get", "/websites?limit=999")).status).toBe(400);
    expect((await as(a, "get", "/websites/summary")).body.data).toMatchObject({ total: 3, monitored: 0 });
  });
  it("updates name/group and resets verification when the domain changes", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    await Website.updateOne({ _id: w._id }, { verificationStatus: "verified", monitoringEnabled: true });
    const same = await as(a, "patch", `/websites/${w._id}`).send({ name: "Renamed", url: "https://example.com/new" });
    expect(same.body.data.website.verificationStatus).toBe("verified");
    const moved = await as(a, "patch", `/websites/${w._id}`).send({ url: "https://other.com" });
    expect(moved.body.data.website).toMatchObject({ verificationStatus: "pending", monitoringEnabled: false, normalizedDomain: "other.com" });
    expect(moved.body.data.website.verificationToken).not.toBe(w.verificationToken);
    expect((await as(a, "patch", `/websites/${w._id}`).send({})).status).toBe(400);
    expect((await as(a, "patch", `/websites/${w._id}`).send({ url: "http://127.0.0.1" })).status).toBe(400);
  });
  it("accepts per-website check schedules and resyncs on update", async () => {
    const a = await makeUser("alice");
    const res = await as(a, "post", "/websites").send({ name: "x", url: "https://x.com", checkSchedules: { dns: { intervalMinutes: 10 } } });
    expect(res.status).toBe(201);
    expect(res.body.data.website.checkSchedules.dns.intervalMinutes).toBe(10);
    expect(checkJobs.syncWebsiteSchedules).toHaveBeenCalledWith(res.body.data.website._id);
    expect((await as(a, "patch", `/websites/${res.body.data.website._id}`).send({ checkSchedules: { ssl: { intervalMinutes: 1 } } })).status).toBe(400);
    expect((await as(a, "patch", `/websites/${res.body.data.website._id}`).send({ checkSchedules: {} })).status).toBe(400);
  });
  it("only allows monitoring on verified websites", async () => {

    const a = await makeUser("alice");
    const w = await create(a);
    expect((await as(a, "patch", `/websites/${w._id}`).send({ monitoringEnabled: true })).status).toBe(400);
    await Website.updateOne({ _id: w._id }, { verificationStatus: "verified" });
    expect((await as(a, "patch", `/websites/${w._id}`).send({ monitoringEnabled: true })).body.data.website.monitoringEnabled).toBe(true);
  });
  it("deletes (admin+) and audits", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    expect((await as(a, "delete", `/websites/${w._id}`)).status).toBe(200);
    expect((await as(a, "get", `/websites/${w._id}`)).status).toBe(404);
    expect(await AuditLog.countDocuments({ action: { $in: ["website.created", "website.deleted"] } })).toBe(2);
  });
});

describe("admin verification override", () => {
  it("is limited to super admins, audited, and stops monitoring when withdrawn", async () => {
    const owner = await makeUser("alice");
    const site = await Website.create({ name: "s", url: "https://site.com/", normalizedDomain: "site.com", workspaceId: owner.workspaceId, createdBy: (await User.findOne())!._id, verificationToken: "t" });
    const set = (verified: boolean) => owner.agent.post(`${API}/admin/websites/${site.id}/verification`).send({ verified });

    expect((await set(true)).status).toBe(403);
    await User.updateMany({}, { systemRole: "super_admin" });
    expect((await set(true)).body.data.website.verificationStatus).toBe("verified");
    await Website.updateOne({ _id: site._id }, { monitoringEnabled: true });
    expect((await set(false)).body.data.website).toMatchObject({ verificationStatus: "pending", monitoringEnabled: false });
    expect(await AuditLog.countDocuments({ action: /by_admin$/ })).toBe(2);
  });
});

describe("workspace isolation & roles", () => {
  it("never exposes another workspace's websites", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    const w = await create(a);
    // bob using alice's workspace id → not a member
    expect((await as(b, "get", `/websites`, a.workspaceId)).status).toBe(404);
    expect((await as(b, "post", `/websites`, a.workspaceId).send({ name: "x", url: "https://x.com" })).status).toBe(404);
    // bob using his own workspace but alice's website id → not found
    for (const res of [
      await as(b, "get", `/websites/${w._id}`),
      await as(b, "patch", `/websites/${w._id}`).send({ name: "hacked" }),
      await as(b, "delete", `/websites/${w._id}`),
      await as(b, "post", `/websites/${w._id}/verify`).send({ method: "dns" }),
    ]) expect(res.status).toBe(404);
    expect((await as(b, "get", "/websites")).body.data.items).toHaveLength(0);
    expect((await Website.findById(w._id))!.name).toBe("Example");
  });
  it("viewer reads only, member writes, admin deletes", async () => {
    const owner = await makeUser("alice");
    const viewer = await makeUser("vera");
    const member = await makeUser("mike");
    await invite(owner, viewer, "viewer");
    await invite(owner, member, "member");
    const w = await create(owner);
    const ws = owner.workspaceId;
    expect((await as(viewer, "get", `/websites/${w._id}`, ws)).status).toBe(200);
    expect((await as(viewer, "post", `/websites`, ws).send({ name: "x", url: "https://v.com" })).status).toBe(403);
    expect((await as(viewer, "patch", `/websites/${w._id}`, ws).send({ name: "x" })).status).toBe(403);
    expect((await as(member, "patch", `/websites/${w._id}`, ws).send({ name: "by member" })).status).toBe(200);
    expect((await as(member, "delete", `/websites/${w._id}`, ws)).status).toBe(403);
  });
});

describe("ownership verification", () => {
  const spyTxt = (values: string[][] | Error) => {
    const s = vi.spyOn(dns.promises, "resolveTxt");
    values instanceof Error ? s.mockRejectedValue(values) : s.mockResolvedValue(values);
    return s;
  };
  it("verifies via DNS TXT", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    const s = spyTxt([["unrelated"], [w.verificationToken]]);
    const res = await as(a, "post", `/websites/${w._id}/verify`).send({ method: "dns" });
    expect(s).toHaveBeenCalledWith("_webhealth-verify.example.com");
    expect(res.body.data.website).toMatchObject({ verificationStatus: "verified", verificationMethod: "dns" });
    s.mockRestore();
  });
  it("fails DNS verification on a wrong or missing record", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    const s = spyTxt([["wrong-token"]]);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "dns" })).body.data.website.verificationStatus).toBe("failed");
    s.mockRestore();
    const s2 = spyTxt(new Error("ENOTFOUND"));
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "dns" })).body.data.website.verificationStatus).toBe("failed");
    s2.mockRestore();
  });
  it("verifies via meta tag (any attribute order) and rejects a mismatched token", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    fetchMock.mockResolvedValueOnce({ status: 200, body: `<head><meta content="${w.verificationToken}" name="webhealth-verification"></head>` } as never);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "meta" })).body.data.website.verificationStatus).toBe("verified");
    fetchMock.mockResolvedValueOnce({ status: 200, body: `<meta name="webhealth-verification" content="wh-other">` } as never);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "meta" })).body.data.website.verificationStatus).toBe("failed");
  });
  it("verifies via file and fails on 404 or network errors", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    fetchMock.mockResolvedValueOnce({ status: 200, body: `${w.verificationToken}\n` } as never);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "file" })).body.data.website.verificationStatus).toBe("verified");
    expect(fetchMock.mock.calls[0][0]).toBe("https://www.example.com/.well-known/webhealth-verification.txt");
    fetchMock.mockResolvedValueOnce({ status: 404, body: "" } as never);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "file" })).body.data.website.verificationStatus).toBe("failed");
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "file" })).body.data.website.verificationStatus).toBe("failed");
  });
  it("rejects unknown methods", async () => {
    const a = await makeUser("alice");
    const w = await create(a);
    expect((await as(a, "post", `/websites/${w._id}/verify`).send({ method: "email" })).status).toBe(400);
  });
});
