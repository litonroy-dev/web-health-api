import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/jobs/checks.jobs.js", () => ({ syncWebsiteSchedules: vi.fn(async()=>{}), removeWebsiteSchedules: vi.fn(async()=>{}), reconcileCheckSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/uptime.jobs.js", () => ({ syncMonitorSchedule: vi.fn(async()=>{}), removeMonitorSchedule: vi.fn(async()=>{}), enqueueManualCheck: vi.fn(async()=>{}), reconcileSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/seo.jobs.js", () => ({ enqueueSeoAudit: vi.fn(async()=>{}), syncSeoSchedule: vi.fn(async()=>{}), removeSeoSchedule: vi.fn(async()=>{}), reconcileSeoSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/queues/index.js", () => ({ QUEUE_NAMES: { notification: "notification-queue" }, getQueue: vi.fn(() => ({ add: vi.fn(async()=>{}) })), closeQueues: vi.fn() }));

import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { NotificationPreference } from "../src/modules/notifications/notification.model.js";

const API="/api/v1"; const password="Passw0rdOK";
const ALL=[User,Workspace,WorkspaceMember,AuditLog,RefreshToken,NotificationPreference];
beforeAll(async()=>{ await mongoose.connect(process.env.MONGODB_URI!); await Promise.all(ALL.map((m:any)=>m.init())); });
beforeEach(async()=>{ await Promise.all(ALL.map((m:any)=>m.deleteMany({}))); });
afterAll(async()=>{ await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

async function makeUser(name:string){
  const email=`${name}@example.com`;
  await request(app).post(`${API}/auth/register`).send({name:`${name} user`,email,password});
  const agent=request.agent(app); await agent.post(`${API}/auth/login`).send({email,password});
  const ws=(await agent.get(`${API}/workspaces`)).body.data.workspaces[0];
  return {agent, workspaceId:(ws.id ?? ws._id) as string, email};
}
const as=(u:any,method:"get"|"patch"|"post",path:string)=>u.agent[method](`${API}${path}`).set("X-Workspace-Id",u.workspaceId);

describe("notifications prefs + admin guard", () => {
  it("gets/updates notification preferences", async () => {
    const a = await makeUser("alice");
    const get = await as(a,"get","/notifications/preferences");
    expect(get.status).toBe(200);
    expect(get.body.data.preferences.emailEnabled).toBe(true);
    const upd = await as(a,"patch","/notifications/preferences").send({ emailEnabled:false, minSeverity:"high" });
    expect(upd.status).toBe(200);
    expect(upd.body.data.preferences.emailEnabled).toBe(false);
    expect(upd.body.data.preferences.minSeverity).toBe("high");
  });

  it("blocks non-super-admin from admin endpoints", async () => {
    const a = await makeUser("bob");
    const res = await a.agent.get(`${API}/admin/dashboard`);
    expect(res.status).toBe(403);
  });
});
