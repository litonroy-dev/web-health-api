import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/jobs/checks.jobs.js", () => ({
  syncWebsiteSchedules: vi.fn(async () => {}),
  removeWebsiteSchedules: vi.fn(async () => {}),
  reconcileCheckSchedulers: vi.fn(async () => {}),
}));

vi.mock("../src/modules/notifications/notification.sender.js", () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
  sendTelegram: vi.fn(async () => ({ ok: true })),
}));

import request from "supertest";
import mongoose from "mongoose";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { sha256 } from "../src/utils/crypto.js";
import { sendEmail } from "../src/modules/notifications/notification.sender.js";
import { env } from "../src/config/env.js";

const API = "/api/v1";
const password = "Passw0rdOK";

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await Promise.all([User.init(), WorkspaceMember.init()]);
});
beforeEach(async () => {
  await Promise.all([User, Workspace, WorkspaceMember, AuditLog, RefreshToken].map((m: any) => m.deleteMany({})));
});
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

async function makeUser(name: string) {
  const email = `${name}@example.com`;
  await request(app).post(`${API}/auth/register`).send({ name: `${name} user`, email, password });
  const agent = request.agent(app);
  await agent.post(`${API}/auth/login`).send({ email, password });
  const ws = (await agent.get(`${API}/workspaces`)).body.data.workspaces[0];
  return { agent, email, workspaceId: ws.id ?? ws._id } as { agent: ReturnType<typeof request.agent>; email: string; workspaceId: string };
}

/** Invites `invitee` into owner's workspace with the role and accepts it. Returns the member id. */
async function addMember(owner: Awaited<ReturnType<typeof makeUser>>, invitee: Awaited<ReturnType<typeof makeUser>>, role: string) {
  const inv = await owner.agent.post(`${API}/workspaces/${owner.workspaceId}/members/invite`).send({ email: invitee.email, role });
  expect(inv.status).toBe(201);
  await WorkspaceMember.updateOne({ _id: inv.body.data.member._id ?? inv.body.data.member.id }, { inviteTokenHash: sha256("tok-" + invitee.email) });
  const acc = await invitee.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "tok-" + invitee.email });
  expect(acc.status).toBe(200);
  return String(inv.body.data.member._id ?? inv.body.data.member.id);
}

describe("workspace basics", () => {
  it("registration creates a personal workspace with owner role", async () => {
    const a = await makeUser("alice");
    const res = await a.agent.get(`${API}/workspaces/${a.workspaceId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.workspace.role).toBe("owner");
  });
  it("requires authentication", async () => {
    expect((await request(app).get(`${API}/workspaces`)).status).toBe(401);
  });
  it("updates workspace as owner and records an audit log", async () => {
    const a = await makeUser("alice");
    const res = await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(await AuditLog.countDocuments({ action: "workspace.updated" })).toBe(1);
  });
  it("does not let a workspace owner change the plan", async () => {
    const a = await makeUser("alice");
    const res = await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ plan: "pro" });
    expect(res.status).toBe(403);
    expect((await Workspace.findById(a.workspaceId))!.plan).toBe("free");
  });
  it("returns a link instead of sending mail when email is switched off", async () => {
    env.SEND_VERIFICATION_EMAIL = false;
    const a = await makeUser("alice");
    vi.mocked(sendEmail).mockClear();
    const res = await a.agent.post(`${API}/workspaces/${a.workspaceId}/members/invite`).send({ email: "new@example.com", role: "member" });
    expect(res.body.data.emailSent).toBe(false);
    expect(res.body.data.inviteLink).toContain("/invitations/accept?token=");
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it("still creates the invitation when the email cannot be sent", async () => {
    env.SEND_VERIFICATION_EMAIL = true;
    const a = await makeUser("alice");
    const url = `${API}/workspaces/${a.workspaceId}/members/invite`;
    const ok = await a.agent.post(url).send({ email: "first@example.com", role: "member" });
    expect(ok.body.data.emailSent).toBe(true);
    expect(ok.body.data.inviteLink).toBeUndefined();
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("mail down"));
    const res = await a.agent.post(url).send({ email: "second@example.com", role: "member" });
    expect(res.status).toBe(201);
    expect(res.body.data.emailSent).toBe(false);
    expect(await WorkspaceMember.countDocuments({ email: "second@example.com", status: "invited" })).toBe(1);
  });
  it("configures plan-level check schedules", async () => {
    const a = await makeUser("alice");
    await User.updateOne({ email: a.email }, { systemRole: "super_admin" });
    const res = await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ plan: "pro", settings: { checkSchedules: { dns: { intervalMinutes: 15 } } } });
    expect(res.status).toBe(200);
    expect(res.body.data.workspace).toMatchObject({ plan: "pro", settings: { checkSchedules: { dns: { intervalMinutes: 15 } } } });
    expect((await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ plan: "gold" })).status).toBe(400);
    expect((await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ settings: { checkSchedules: { ssl: { intervalMinutes: 1 } } } })).status).toBe(400);
  });
  it("rejects invalid ids and bodies", async () => {

    const a = await makeUser("alice");
    expect((await a.agent.get(`${API}/workspaces/not-an-id`)).status).toBe(400);
    expect((await a.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({})).status).toBe(400);
  });
});

describe("workspace isolation", () => {
  it("hides other tenants' workspaces and members (404)", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    for (const res of [
      await b.agent.get(`${API}/workspaces/${a.workspaceId}`),
      await b.agent.patch(`${API}/workspaces/${a.workspaceId}`).send({ name: "hacked" }),
      await b.agent.delete(`${API}/workspaces/${a.workspaceId}`),
      await b.agent.get(`${API}/workspaces/${a.workspaceId}/members`),
      await b.agent.post(`${API}/workspaces/${a.workspaceId}/members/invite`).send({ email: "x@example.com", role: "admin" }),
    ]) expect(res.status).toBe(404);
    expect((await Workspace.findById(a.workspaceId))!.name).not.toBe("hacked");
  });
  it("lists only workspaces the user belongs to", async () => {
    const a = await makeUser("alice");
    await makeUser("bob");
    const list = (await a.agent.get(`${API}/workspaces`)).body.data.workspaces;
    expect(list).toHaveLength(1);
  });
});

describe("roles (RBAC)", () => {
  it("viewer can read but not modify; member cannot invite", async () => {
    const owner = await makeUser("alice");
    const viewer = await makeUser("vera");
    const member = await makeUser("mike");
    await addMember(owner, viewer, "viewer");
    await addMember(owner, member, "member");
    expect((await viewer.agent.get(`${API}/workspaces/${owner.workspaceId}`)).status).toBe(200);
    expect((await viewer.agent.get(`${API}/workspaces/${owner.workspaceId}/members`)).status).toBe(200);
    expect((await viewer.agent.patch(`${API}/workspaces/${owner.workspaceId}`).send({ name: "x" })).status).toBe(403);
    expect((await member.agent.post(`${API}/workspaces/${owner.workspaceId}/members/invite`).send({ email: "n@example.com", role: "viewer" })).status).toBe(403);
    expect((await member.agent.delete(`${API}/workspaces/${owner.workspaceId}`)).status).toBe(403);
  });
  it("admin manages members but cannot touch admins/owner or grant admin", async () => {
    const owner = await makeUser("alice");
    const admin = await makeUser("adam");
    const admin2 = await makeUser("amy");
    const member = await makeUser("mike");
    await addMember(owner, admin, "admin");
    const admin2Id = await addMember(owner, admin2, "admin");
    const memberId = await addMember(owner, member, "member");
    const base = `${API}/workspaces/${owner.workspaceId}/members`;
    expect((await admin.agent.patch(`${base}/${memberId}`).send({ role: "viewer" })).status).toBe(200);
    expect((await admin.agent.patch(`${base}/${memberId}`).send({ role: "admin" })).status).toBe(403);
    expect((await admin.agent.delete(`${base}/${admin2Id}`)).status).toBe(403);
    const ownerMember = await WorkspaceMember.findOne({ workspaceId: owner.workspaceId, role: "owner" });
    expect((await admin.agent.delete(`${base}/${ownerMember!.id}`)).status).toBe(403);
    expect((await admin.agent.delete(`${API}/workspaces/${owner.workspaceId}`)).status).toBe(403);
    expect((await owner.agent.patch(`${base}/${admin2Id}`).send({ role: "member" })).status).toBe(200);
  });
  it("members can leave but the owner cannot", async () => {
    const owner = await makeUser("alice");
    const member = await makeUser("mike");
    const memberId = await addMember(owner, member, "member");
    const base = `${API}/workspaces/${owner.workspaceId}/members`;
    const ownerMember = await WorkspaceMember.findOne({ workspaceId: owner.workspaceId, role: "owner" });
    expect((await owner.agent.delete(`${base}/${ownerMember!.id}`)).status).toBe(403);
    expect((await member.agent.delete(`${base}/${memberId}`)).status).toBe(200);
    expect((await member.agent.get(`${API}/workspaces/${owner.workspaceId}`)).status).toBe(404);
  });
});

describe("invitations", () => {
  it("rejects acceptance by a different email and invalid tokens", async () => {
    const owner = await makeUser("alice");
    const invitee = await makeUser("ian");
    const other = await makeUser("oscar");
    const inv = await owner.agent.post(`${API}/workspaces/${owner.workspaceId}/members/invite`).send({ email: invitee.email, role: "member" });
    await WorkspaceMember.updateOne({ _id: inv.body.data.member._id ?? inv.body.data.member.id }, { inviteTokenHash: sha256("secret-token-1") });
    expect((await other.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "secret-token-1" })).status).toBe(403);
    expect((await invitee.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "wrong-token-123" })).status).toBe(400);
    expect((await invitee.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "secret-token-1" })).status).toBe(200);
  });
  it("blocks duplicate members, owner role invites, and expired invites", async () => {
    const owner = await makeUser("alice");
    const ian = await makeUser("ian");
    const base = `${API}/workspaces/${owner.workspaceId}/members/invite`;
    expect((await owner.agent.post(base).send({ email: "z@example.com", role: "owner" })).status).toBe(400);
    const id = await addMember(owner, ian, "member");
    expect((await owner.agent.post(base).send({ email: ian.email, role: "viewer" })).status).toBe(409);
    await WorkspaceMember.updateOne({ _id: id }, { status: "invited", inviteTokenHash: sha256("expired-token-1"), inviteExpiresAt: new Date(Date.now() - 1000) });
    expect((await ian.agent.post(`${API}/workspaces/invitations/accept`).send({ token: "expired-token-1" })).status).toBe(400);
  });
  it("enforces the member limit", async () => {
    const owner = await makeUser("alice");
    await Workspace.updateOne({ _id: owner.workspaceId }, { "limits.maxMembers": 1 });
    const res = await owner.agent.post(`${API}/workspaces/${owner.workspaceId}/members/invite`).send({ email: "n@example.com", role: "member" });
    expect(res.status).toBe(403);
  });
});

describe("audit + delete", () => {
  it("owner deletes workspace and its members; audit entries exist", async () => {
    const owner = await makeUser("alice");
    expect((await owner.agent.delete(`${API}/workspaces/${owner.workspaceId}`)).status).toBe(200);
    expect(await WorkspaceMember.countDocuments({ workspaceId: owner.workspaceId })).toBe(0);
    expect(await AuditLog.countDocuments({ action: "workspace.deleted" })).toBe(1);
    expect(await AuditLog.countDocuments({ action: "auth.login" })).toBeGreaterThan(0);
  });
});

