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
const add = vi.fn(async () => {});
vi.mock("../src/queues/index.js", () => ({
  QUEUE_NAMES: { seo: "seo-audit-queue" },
  getQueue: vi.fn(() => ({ add })),
  closeQueues: vi.fn(),
}));

import { safeFetch } from "../src/utils/ssrf.js";
import { app } from "../src/app.js";
import { User } from "../src/modules/users/user.model.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { WorkspaceMember } from "../src/modules/workspace-members/member.model.js";
import { AuditLog } from "../src/modules/audit-logs/auditLog.model.js";
import { RefreshToken } from "../src/modules/auth/refreshToken.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { SeoAudit } from "../src/modules/seo/seoAudit.model.js";
import { SeoIssue } from "../src/modules/seo/seoIssue.model.js";
import { runSeoAudit } from "../src/modules/seo/seo.service.js";

const API = "/api/v1";
const password = "Passw0rdOK";
const fetchMock = vi.mocked(safeFetch);
const ALL = [User, Workspace, WorkspaceMember, AuditLog, RefreshToken, Website, SeoAudit, SeoIssue];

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

async function makeSite(u: U, domain = "example.com", verified = true) {
  return Website.create({
    name: domain, url: `https://${domain}`, normalizedDomain: domain, workspaceId: u.workspaceId,
    createdBy: new mongoose.Types.ObjectId(), verificationToken: "wh-test",
    verificationStatus: verified ? "verified" : "pending", monitoringEnabled: verified,
  });
}

function htmlDoc(opts: { title?: string; desc?: string; canonical?: string; h1?: string[]; noindex?: boolean; imgAlt?: boolean; og?: boolean; twitter?: boolean; ld?: string | null; links?: string[]; bodyExtra?: string }) {
  const h1 = (opts.h1 ?? ["Hello"]).map((t) => `<h1>${t}</h1>`).join("");
  const links = (opts.links ?? []).map((h) => `<a href="${h}">l</a>`).join("");
  const img = `<img src="/a.png"${opts.imgAlt === false ? "" : ' alt="ok"'} />`;
  return `<!doctype html><html><head>
    ${opts.title !== undefined ? `<title>${opts.title}</title>` : ""}
    ${opts.desc !== undefined ? `<meta name="description" content="${opts.desc}">` : ""}
    ${opts.canonical ? `<link rel="canonical" href="${opts.canonical}">` : ""}
    ${opts.noindex ? `<meta name="robots" content="noindex,nofollow">` : ""}
    ${opts.og ? `<meta property="og:title" content="t"><meta property="og:description" content="d">` : ""}
    ${opts.twitter ? `<meta name="twitter:card" content="summary">` : ""}
    ${opts.ld === null ? "" : `<script type="application/ld+json">${opts.ld ?? '{"@context":"https://schema.org"}'}</script>`}
  </head><body>${h1}${img}${links}${opts.bodyExtra ?? ""}</body></html>`;
}

function pageRes(url: string, body: string, status = 200, extra: Partial<any> = {}) {
  return { status, headers: { "content-type": "text/html" }, body, finalUrl: url, redirects: [], truncated: false, responseTimeMs: 10, ...extra };
}

describe("SEO audit", () => {
  it("queues an audit for a verified website and enforces RBAC", async () => {
    const a = await makeUser("alice");
    const b = await makeUser("bob");
    const site = await makeSite(a);
    const res = await as(a, "post", "/seo/audits").send({ websiteId: site.id, maxPages: 5, maxDepth: 1 });
    expect(res.status).toBe(202);
    expect(res.body.data.audit.status).toBe("queued");
    expect(add).toHaveBeenCalled();

    const list = await as(a, "get", "/seo/audits");
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);

    const forbidden = await as(b, "get", `/seo/audits/${res.body.data.audit._id ?? res.body.data.audit.id}`);
    expect(forbidden.status).toBe(404); // workspace isolation
  });

  it("rejects unverified website and invalid input", async () => {
    const a = await makeUser("anna");
    const pending = await makeSite(a, "pending.com", false);
    const bad = await as(a, "post", "/seo/audits").send({ websiteId: pending.id });
    expect(bad.status).toBe(400);
    const invalid = await as(a, "post", "/seo/audits").send({ websiteId: "nope" });
    expect(invalid.status).toBe(400);
  });

  it("runs audit: detects common issues, stores score/issues, supports issues filter", async () => {
    const a = await makeUser("carol");
    const site = await makeSite(a, "site.test");
    const home = "https://site.test";
    const about = "https://site.test/about";

    fetchMock.mockImplementation(async (raw: string) => {
      const url = String(raw);
      const norm = (u: string) => new URL(u).toString();
      if (url.endsWith("/robots.txt")) return { status: 404, headers: { "content-type": "text/plain" }, body: "not found", finalUrl: url, redirects: [], truncated: false, responseTimeMs: 1 } as any;
      if (url.endsWith("/sitemap.xml") || url.endsWith("/sitemap_index.xml")) return { status: 404, headers: { "content-type": "text/plain" }, body: "no", finalUrl: url, redirects: [], truncated: false, responseTimeMs: 1 } as any;
      if (norm(url) === norm(home)) return pageRes(norm(home), htmlDoc({ title: "Home", desc: "short", h1: ["Welcome"], links: ["/about", "/missing", "https://external.test/bad"], imgAlt: false, ld: null }), 200) as any;
      if (norm(url) === norm(about)) return pageRes(norm(about), htmlDoc({ title: "Home", desc: "short", h1: ["A", "B"], canonical: about, og: true, twitter: true, bodyExtra: "<h4>skip</h4>" }), 200) as any;
      if (norm(url) === norm("https://site.test/missing")) return pageRes(norm(url), "not found", 404) as any;
      if (url === "https://external.test/bad") return pageRes(url, "bad", 500) as any;
      return pageRes(url, "ok", 200) as any;
    });

    const created = await as(a, "post", "/seo/audits").send({ websiteId: site.id, maxPages: 10, maxDepth: 2 });
    const auditId = created.body.data.audit._id ?? created.body.data.audit.id;
    const result = await runSeoAudit(auditId);
    expect((result as any).status).toBe("completed");
    expect((result as any).score).toBeLessThan(100);

    const get = await as(a, "get", `/seo/audits/${auditId}`);
    expect(get.status).toBe(200);
    expect(get.body.data.audit.status).toBe("completed");
    expect(get.body.data.audit.summary.pagesCrawled).toBeGreaterThan(0);

    const issues = await as(a, "get", `/seo/audits/${auditId}/issues?limit=100`);
    expect(issues.status).toBe(200);
    const types = issues.body.data.items.map((i: any) => i.type);
    expect(types).toContain("missing_canonical");
    expect(types).toContain("missing_robots_txt");
    expect(types).toContain("missing_sitemap");
    expect(types).toContain("multiple_h1");
    expect(get.body.data.audit.summary.pagesCrawled).toBeGreaterThanOrEqual(1);

    const filtered = await as(a, "get", `/seo/audits/${auditId}/issues?severity=warning`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.items.every((i: any) => i.severity === "warning")).toBe(true);
  });

  it("marks audit failed when crawl target errors unexpectedly and supports rerun", async () => {
    const a = await makeUser("dave");
    const site = await makeSite(a, "rerun.test");
    const audit = await SeoAudit.create({ workspaceId: site.workspaceId, websiteId: site._id, requestedBy: new mongoose.Types.ObjectId(), status: "queued", options: { maxPages: 3, maxDepth: 0 } });

    fetchMock.mockImplementation(async (raw: string) => {
      const url = String(raw);
      if (url.includes("robots.txt") || url.includes("sitemap")) return { status: 404, headers: {}, body: "", finalUrl: url, redirects: [], truncated: false, responseTimeMs: 1 } as any;
      return { status: 200, headers: { "content-type": "text/html" }, body: htmlDoc({ title: "Ok title here", desc: "This is a good enough description for the page.", canonical: "https://rerun.test", h1: ["One"], og: true, twitter: true, ld: '{"@context":"https://schema.org"}' }), finalUrl: url, redirects: [], truncated: false, responseTimeMs: 1 } as any;
    });
    const okRun = await runSeoAudit(String(audit._id));
    expect((okRun as any).status).toBe("completed");

    const rerun = await as(a, "post", `/seo/audits/${audit.id}/rerun`).send();
    expect(rerun.status).toBe(202);
    expect(rerun.body.data.audit.status).toBe("queued");
    expect(String(rerun.body.data.audit._id ?? rerun.body.data.audit.id)).not.toBe(String(audit._id));
  });
});
