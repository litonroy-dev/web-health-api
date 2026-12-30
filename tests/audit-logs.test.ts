import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";

const API = "/api/v1";
const password = "Passw0rdOK";
const ALL = [User, Workspace, WorkspaceMember, AuditLog, RefreshToken];

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await Promise.all(ALL.map((m: any) => m.init()));
});
beforeEach(async () => {
  await Promise.all(ALL.map((m: any) => m.deleteMany({})));
});
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

async function makeUser(name: string) {
  const email = `${name}@example.com`;
  await request(app).post(`${API}/auth/register`).send({ name: `${name} user`, email, password });
  const agent = request.agent(app);
  await agent.post(`${API}/auth/login`).send({ email, password });
  const ws = (await agent.get(`${API}/workspaces`)).body.data.workspaces[0];
  const user = await User.findOne({ email });
  return { agent, workspaceId: (ws.id ?? ws._id) as string, userId: user!.id as string };
}
const list = (u: { agent: ReturnType<typeof request.agent> }, workspaceId: string, qs = "") =>
  u.agent.get(`${API}/audit-logs${qs}`).set("X-Workspace-Id", workspaceId);

describe("workspace audit logs", () => {
  it("owner sees only their workspace's entries, newest first, with actor info", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    await AuditLog.create({ workspaceId: alice.workspaceId, actorId: alice.userId, action: "test.first" });
    await AuditLog.create({ workspaceId: alice.workspaceId, actorId: alice.userId, action: "test.second" });
    await AuditLog.create({ workspaceId: bob.workspaceId, actorId: bob.userId, action: "test.other" });

    const res = await list(alice, alice.workspaceId);
    expect(res.status).toBe(200);
    const actions = res.body.data.items.map((i: { action: string }) => i.action);
    expect(actions).not.toContain("test.other");
    expect(actions.indexOf("test.second")).toBeLessThan(actions.indexOf("test.first"));
    const item = res.body.data.items.find((i: { action: string }) => i.action === "test.first");
    expect(item.actorId).toMatchObject({ email: "alice@example.com" });
    expect(res.body.data.pagination.total).toBe(actions.length);
  });

  it("filters by action and paginates", async () => {
    const alice = await makeUser("alice");
    for (let i = 0; i < 3; i++) await AuditLog.create({ workspaceId: alice.workspaceId, action: "test.same" });
    const filtered = await list(alice, alice.workspaceId, "?action=test.same&limit=2");
    expect(filtered.body.data.items).toHaveLength(2);
    expect(filtered.body.data.pagination).toMatchObject({ total: 3, totalPages: 2 });
  });

  it("requires auth, admin role, and membership", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    expect((await request(app).get(`${API}/audit-logs`).set("X-Workspace-Id", alice.workspaceId)).status).toBe(401);
    // non-member: 404, no tenant disclosure
    expect((await list(bob, alice.workspaceId)).status).toBe(404);
    // plain member: 403
    await WorkspaceMember.create({ workspaceId: alice.workspaceId, userId: bob.userId, email: "bob@example.com", role: "member", status: "active" });
    expect((await list(bob, alice.workspaceId)).status).toBe(403);
    // admin: allowed
    await WorkspaceMember.updateOne({ userId: bob.userId, workspaceId: alice.workspaceId }, { role: "admin" });
    expect((await list(bob, alice.workspaceId)).status).toBe(200);
  });
});
