import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

vi.mock("../src/jobs/notification.jobs.js", () => ({ enqueueNotification: vi.fn(async () => {}) }));
vi.mock("../src/jobs/integrity.jobs.js", () => ({ enqueueIntegrityCheck: vi.fn(async () => {}), scheduleIntegritySweep: vi.fn(async () => {}) }));
vi.mock("../src/modules/integrity/integrity.sources.js", () => ({ lookupDns: vi.fn(), lookupThreats: vi.fn() }));
vi.mock("../src/utils/ssrf.js", async (original) => ({ ...(await original<object>()), safeFetch: vi.fn() }));

import { app } from "../src/app.js";
import { lookupDns, lookupThreats } from "../src/modules/integrity/integrity.sources.js";
import { env } from "../src/config/env.js";
import { safeFetch } from "../src/utils/ssrf.js";
import { enqueueNotification } from "../src/jobs/notification.jobs.js";
import { User } from "../src/modules/users/user.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { SiteIntegrity } from "../src/modules/integrity/integrity.model.js";
import { compareSnapshots, takeSnapshot } from "../src/modules/integrity/integrity.analyzer.js";
import { runIntegrityCheck } from "../src/modules/integrity/integrity.service.js";

const API = "/api/v1";
const words = (p: string) => Array.from({ length: 40 }, (_, i) => `${p}${i}`).join(" ");
const page = (body: string, head = "") => `<html><head>${head}</head><body>${body}</body></html>`;
const clean = page(words("shop"), `<script src="/app.js"></script><script src="https://cdn.example.net/a.js"></script>`);
const serve = (body: string, status = 200, finalUrl = "https://site.com/") =>
  vi.mocked(safeFetch).mockResolvedValue({ status, body, finalUrl, headers: {}, redirects: [], truncated: false, responseTimeMs: 1 });

describe("integrity analyzer", () => {
  const snap = (html: string, url = "https://site.com/") => takeSnapshot(html, url);
  const types = (html: string, url?: string) => compareSnapshots(snap(clean), snap(html, url)).map((f) => f.type);

  it("stays quiet for the same page and small edits", () => {
    expect(types(clean)).toEqual([]);
    expect(types(clean.replace("shop1 ", "newword "))).toEqual([]);
  });
  it("reports defacement, new sources, miners and redirects", () => {
    expect(types(page("Hacked by someone"))).toEqual(["hack_text", "content_changed"]);
    expect(types(clean + `<script src="//evil.test/x.js"></script>`)).toEqual(["new_external_source"]);
    expect(types(clean + "<script>new CoinHive.Anonymous('k')</script>")).toEqual(["crypto_miner"]);
    expect(types(clean, "https://other.test/")).toContain("redirect_changed");
  });
});

describe("integrity checks", () => {
  beforeAll(async () => { await mongoose.connect(process.env.MONGODB_URI!); await Promise.all([User.init(), SiteIntegrity.init()]); });
  beforeEach(async () => { await Promise.all([User, Website, SiteIntegrity].map((m: any) => m.deleteMany({}))); vi.mocked(enqueueNotification).mockClear(); vi.mocked(lookupDns).mockReset(); vi.mocked(lookupThreats).mockReset(); });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  async function setup(name = "ivy") {
    const email = `${name}@example.com`;
    await request(app).post(`${API}/auth/register`).send({ name: `${name} user`, email, password: "Passw0rdOK" });
    const agent = request.agent(app);
    await agent.post(`${API}/auth/login`).send({ email, password: "Passw0rdOK" });
    const workspaceId = (await agent.get(`${API}/workspaces`)).body.data.workspaces[0]._id as string;
    const user = (await User.findOne({ email }))!;
    const site = await Website.create({ name, url: "https://site.com/", normalizedDomain: `${name}.com`, workspaceId, createdBy: user._id, verificationToken: "t", verificationStatus: "verified", monitoringEnabled: true });
    const call = (method: "get" | "post", path: string, ws = workspaceId) => agent[method](`${API}/integrity/${path}`).set("X-Workspace-Id", ws);
    return { site, call, workspaceId };
  }

  it("alerts once, and stops after the change is accepted", async () => {
    const { site, call } = await setup();
    serve(clean);
    await runIntegrityCheck(site.id);
    expect(enqueueNotification).not.toHaveBeenCalled();

    serve(page("Hacked by someone"));
    await runIntegrityCheck(site.id);
    await runIntegrityCheck(site.id);
    expect(enqueueNotification).toHaveBeenCalledTimes(1);
    expect((await call("get", site.id)).body.data.integrity.status).toBe("alert");

    expect((await call("post", `${site.id}/accept`)).body.data.integrity.status).toBe("ok");
    expect(await runIntegrityCheck(site.id)).toMatchObject({ status: "ok" });
  });

  it("reports nameserver and Safe Browsing changes even when the page is down", async () => {
    const { site, call } = await setup();
    serve(clean);
    vi.mocked(lookupDns).mockResolvedValue({ ns: ["ns1.host.com"], mx: [] });
    vi.mocked(lookupThreats).mockResolvedValue([]);
    expect(await runIntegrityCheck(site.id)).toMatchObject({ status: "ok" });

    serve("gone", 500);
    vi.mocked(lookupDns).mockResolvedValue({ ns: ["ns1.thief.test"], mx: [] });
    vi.mocked(lookupThreats).mockResolvedValue(["MALWARE"]);
    expect(await runIntegrityCheck(site.id)).toMatchObject({ status: "alert", findings: 2 });
    expect(enqueueNotification).toHaveBeenCalledTimes(1);

    // failed lookups must not clear the alert
    vi.mocked(lookupDns).mockResolvedValue(undefined);
    vi.mocked(lookupThreats).mockResolvedValue(undefined);
    serve(clean);
    expect(await runIntegrityCheck(site.id)).toMatchObject({ findings: 2 });

    // the owner can accept the DNS change, but not Google's verdict
    const accepted = (await call("post", `${site.id}/accept`)).body.data.integrity;
    expect(accepted.status).toBe("alert");
    expect(accepted.findings.map((f: { type: string }) => f.type)).toEqual(["safe_browsing"]);
  });

  it("treats a rejected Safe Browsing request as unknown, not clean", async () => {
    const real = await vi.importActual<typeof import("../src/modules/integrity/integrity.sources.js")>("../src/modules/integrity/integrity.sources.js");
    env.SAFE_BROWSING_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 400 })));
    expect(await real.lookupThreats("https://site.com/")).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    expect(await real.lookupThreats("https://site.com/")).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("ignores error pages and hides other workspaces", async () => {
    const { site } = await setup();
    serve("gone", 500);
    expect(await runIntegrityCheck(site.id)).toEqual({ skipped: "nothing-to-check" });
    const other = await setup("mallory");
    expect((await other.call("get", site.id)).status).toBe(404);
    expect((await other.call("post", `${site.id}/check`)).status).toBe(404);
  });
});
