import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/utils/ssrf.js", async (orig) => {
  const actual = await orig<typeof import("../src/utils/ssrf.js")>();
  return {
    ...actual,
    assertSafeUrl: vi.fn(async (raw: string) => new URL(raw)),
    safeFetch: vi.fn(),
    safeTlsCertificate: vi.fn(),
  };
});
vi.mock("../src/jobs/checks.jobs.js", () => ({ syncWebsiteSchedules: vi.fn(async()=>{}), removeWebsiteSchedules: vi.fn(async()=>{}), reconcileCheckSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/uptime.jobs.js", () => ({ syncMonitorSchedule: vi.fn(async()=>{}), removeMonitorSchedule: vi.fn(async()=>{}), enqueueManualCheck: vi.fn(async()=>{}), reconcileSchedulers: vi.fn(async()=>{}) }));
vi.mock("../src/jobs/seo.jobs.js", () => ({ enqueueSeoAudit: vi.fn(async()=>{}), syncSeoSchedule: vi.fn(async()=>{}), removeSeoSchedule: vi.fn(async()=>{}), reconcileSeoSchedulers: vi.fn(async()=>{}) }));
const add = vi.fn(async () => {});
vi.mock("../src/queues/index.js", () => ({ QUEUE_NAMES: { performance: "performance-audit-queue", security: "security-audit-queue" }, getQueue: vi.fn(() => ({ add })), closeQueues: vi.fn() }));

import { safeFetch, safeTlsCertificate } from "../src/utils/ssrf.js";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { PerformanceAudit } from "../src/modules/performance/performance.model.js";
import { SecurityAudit, SecurityIssue } from "../src/modules/security/security.model.js";
import { runPerformanceAudit } from "../src/modules/performance/performance.service.js";
import { runSecurityAudit } from "../src/modules/security/security.service.js";
import { env } from "../src/config/env.js";

const API = "/api/v1"; const password = "Passw0rdOK";
const fetchMock = vi.mocked(safeFetch);
const tlsMock = vi.mocked(safeTlsCertificate);
const ALL = [User, Workspace, WorkspaceMember, AuditLog, RefreshToken, Website, PerformanceAudit, SecurityAudit, SecurityIssue];

beforeAll(async () => { await mongoose.connect(process.env.MONGODB_URI!); await Promise.all(ALL.map((m:any)=>m.init())); });
beforeEach(async () => { vi.clearAllMocks(); fetchMock.mockReset(); tlsMock.mockReset(); await Promise.all(ALL.map((m:any)=>m.deleteMany({}))); });
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

type U = Awaited<ReturnType<typeof makeUser>>;
async function makeUser(name: string) {
  const email = `${name}@example.com`;
  await request(app).post(`${API}/auth/register`).send({ name: `${name} user`, email, password });
  const agent = request.agent(app); await agent.post(`${API}/auth/login`).send({ email, password });
  const ws = (await agent.get(`${API}/workspaces`)).body.data.workspaces[0];
  return { agent, workspaceId: (ws.id ?? ws._id) as string };
}
const as = (u: U, method: "get"|"post", path: string) => u.agent[method](`${API}${path}`).set("X-Workspace-Id", u.workspaceId);
async function makeSite(u: U, domain="example.com") {
  return Website.create({ name: domain, url: `https://${domain}`, normalizedDomain: domain, workspaceId: u.workspaceId, createdBy: new mongoose.Types.ObjectId(), verificationToken: "wh-test", verificationStatus: "verified", monitoringEnabled: true });
}

describe("performance audits", () => {
  it("queues and stores PageSpeed results", async () => {
    const a = await makeUser("alice"); const site = await makeSite(a);
    const res = await as(a,"post","/performance/audits").send({ websiteId: site.id, strategy: "mobile" });
    expect(res.status).toBe(202);
    const id = res.body.data.audit._id ?? res.body.data.audit.id;
    (env as any).PAGESPEED_API_KEY = "test-key";
    fetchMock.mockResolvedValueOnce({ status:200, headers:{}, body: JSON.stringify({
      lighthouseResult: { categories: { performance:{score:0.91}, accessibility:{score:0.88}, "best-practices":{score:1}, seo:{score:0.95} },
        audits: { "largest-contentful-paint":{numericValue:2300}, "cumulative-layout-shift":{numericValue:0.05}, "first-contentful-paint":{numericValue:1200}, "speed-index":{numericValue:3000}, "server-response-time":{numericValue:100} } }
    }), finalUrl:"", redirects:[], truncated:false, responseTimeMs:1 } as any);
    const r = await runPerformanceAudit(id);
    expect((r as any).status).toBe("completed");
    const get = await as(a,"get",`/performance/audits/${id}`);
    expect(get.body.data.audit.scores.performance).toBe(91);
    expect(get.body.data.audit.metrics.lcp).toBe(2300);
  });
});

describe("security audits", () => {
  it("detects missing headers / ssl issues and stores issues", async () => {
    const a = await makeUser("bob"); const site = await makeSite(a, "secure.test");
    const res = await as(a,"post","/security/audits").send({ websiteId: site.id });
    expect(res.status).toBe(202);
    const id = res.body.data.audit._id ?? res.body.data.audit.id;
    tlsMock.mockResolvedValueOnce({ host:"secure.test", valid:true, validFrom:new Date(), validTo:new Date(Date.now()+5*86400000), daysRemaining:5, issuer:"CA" } as any);
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("rdap.org")) return { status:200, headers:{}, body: JSON.stringify({ events:[{eventAction:"expiration", eventDate: new Date(Date.now()+10*86400000).toISOString()}] }), finalUrl:String(url), redirects:[], truncated:false, responseTimeMs:1 } as any;
      if (String(url).endsWith("/.env")) return { status:200, headers:{}, body:"DB_PASSWORD=x", finalUrl:String(url), redirects:[], truncated:false, responseTimeMs:1 } as any;
      return { status:200, headers:{ "content-type":"text/html", server:"nginx/1.2" }, body:"<html>http://x</html>", finalUrl:String(url), redirects:[], truncated:false, responseTimeMs:1 } as any;
    });
    const r = await runSecurityAudit(id);
    expect((r as any).status).toBe("completed");
    expect((r as any).score).toBeLessThan(100);
    const issues = await as(a,"get",`/security/audits/${id}/issues?limit=100`);
    const types = issues.body.data.items.map((i:any)=>i.type);
    expect(types).toContain("missing_hsts");
    expect(types).toContain("missing_csp");
    expect(types).toContain("ssl_expiring_soon");
    expect(types).toContain("domain_expiring_soon");
    expect(issues.body.data.items.find((i:any)=>i.type==="exposed_file").details.paths).toEqual(["/.env"]);
  });
});
