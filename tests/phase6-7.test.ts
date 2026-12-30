import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/jobs/checks.jobs.js", () => ({ syncWebsiteSchedules: vi.fn(async()=>{}), removeWebsiteSchedules: vi.fn(async()=>{}), reconcileCheckSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/uptime.jobs.js", () => ({ syncMonitorSchedule: vi.fn(async()=>{}), removeMonitorSchedule: vi.fn(async()=>{}), enqueueManualCheck: vi.fn(async()=>{}), reconcileSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/seo.jobs.js", () => ({ enqueueSeoAudit: vi.fn(async()=>{}), syncSeoSchedule: vi.fn(async()=>{}), removeSeoSchedule: vi.fn(async()=>{}), reconcileSeoSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/modules/notifications/notification.sender.js", () => ({ sendEmail: vi.fn(async()=>{}), sendTelegram: vi.fn(async()=>{}), getTelegramBot: vi.fn(async(t: string)=> t.startsWith("11111:") ? "my_alerts_bot" : null) }));
vi.mock("../src/queues/index.js", () => ({ QUEUE_NAMES: { notification: "notification-queue" }, getQueue: vi.fn(() => ({ add: vi.fn(async()=>{}) })), closeQueues: vi.fn() }));

import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { NotificationPreference, NotificationDelivery } from "../src/modules/notifications/notification.model.js";
import { sendTelegram } from "../src/modules/notifications/notification.sender.js";
import { processNotification } from "../src/modules/notifications/notification.service.js";

const API="/api/v1"; const password="Passw0rdOK";
const ALL=[User,Workspace,WorkspaceMember,AuditLog,RefreshToken,NotificationPreference,NotificationDelivery];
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

  it("sends recovery and opted-in info events despite the minimum severity", async () => {
    const a = await makeUser("carol");
    await as(a,"patch","/notifications/preferences").send({ events:{ seoCompleted:true } });
    const send = (event: any) => processNotification({ workspaceId:a.workspaceId, event, severity:"info", subject:"s", body:"b", dedupeKey:event });

    // default minSeverity is "low"
    expect((await send("monitor.recovered")).delivered).toBe(1);
    expect((await send("incident.resolved")).delivered).toBe(1);
    expect((await send("seo.completed")).delivered).toBe(1);

    // someone who filters out the "down" alert does not get its recovery either
    await NotificationDelivery.deleteMany({});
    await as(a,"patch","/notifications/preferences").send({ minSeverity:"critical" });
    expect((await send("monitor.recovered")).delivered).toBe(0);
  });

  it("uses the member's own Telegram bot and never returns its token", async () => {
    const a = await makeUser("dave");
    const token = "11111:" + "a".repeat(35);
    const saved = await as(a,"patch","/notifications/preferences").send({ telegramEnabled:true, telegramChatId:"42", telegramBotToken:token });
    expect(saved.status).toBe(200);
    expect(saved.body.data.preferences.telegramBotUsername).toBe("my_alerts_bot");
    expect(JSON.stringify(saved.body)).not.toContain(token);
    expect((await as(a,"get","/notifications/preferences")).body.data.preferences.telegramBotToken).toBeUndefined();
    const stored = await NotificationPreference.findOne({ telegramChatId:"42" }).select("+telegramBotToken");
    expect(stored!.telegramBotToken).toBeTruthy();
    expect(stored!.telegramBotToken).not.toContain(token);

    const send = (key: string) => processNotification({ workspaceId:a.workspaceId, event:"monitor.down", severity:"high", subject:"s", body:"b", dedupeKey:key });
    await send("own");
    expect(vi.mocked(sendTelegram)).toHaveBeenLastCalledWith("42", "s\n\nb", token);

    await as(a,"patch","/notifications/preferences").send({ telegramBotToken:null });
    await send("shared");
    expect(vi.mocked(sendTelegram)).toHaveBeenLastCalledWith("42", "s\n\nb", undefined);
  });

  it("rejects a bot token that is malformed or refused by Telegram", async () => {
    const a = await makeUser("erin");
    expect((await as(a,"patch","/notifications/preferences").send({ telegramBotToken:"nope" })).status).toBe(400);
    expect((await as(a,"patch","/notifications/preferences").send({ telegramBotToken:"22222:" + "b".repeat(35) })).status).toBe(400);
  });

  it("reports why a retry failed instead of a 500", async () => {
    const a = await makeUser("frank");
    await as(a,"patch","/notifications/preferences").send({ telegramEnabled:true, telegramChatId:"43", emailEnabled:false });
    await processNotification({ workspaceId:a.workspaceId, event:"monitor.down", severity:"high", subject:"s", body:"b", dedupeKey:"retry" });
    const d = await NotificationDelivery.findOne({ target:"43" });
    await NotificationDelivery.updateOne({ _id:d!._id }, { status:"failed" });

    vi.mocked(sendTelegram).mockRejectedValueOnce(new Error("Telegram failed: 400 chat not found"));
    const failed = await as(a,"post",`/notifications/deliveries/${d!.id}/retry`);
    expect(failed.status).toBe(502);
    expect(failed.body.message).toBe("Telegram failed: 400 chat not found");
  });

  it("blocks non-super-admin from admin endpoints", async () => {
    const a = await makeUser("bob");
    const res = await a.agent.get(`${API}/admin/dashboard`);
    expect(res.status).toBe(403);
  });
});
