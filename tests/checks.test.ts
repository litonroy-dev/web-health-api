import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";

vi.mock("../src/utils/ssrf.js", async (orig) => {
  const actual = await orig<typeof import("../src/utils/ssrf.js")>();
  return {
    ...actual,
    safeFetch: vi.fn(),
    safeTlsCertificate: vi.fn(),
    resolveSafeHost: vi.fn(),
  };
});
const upsertJobScheduler = vi.fn(async () => {});
const removeJobScheduler = vi.fn(async () => {});
vi.mock("../src/queues/index.js", () => ({
  QUEUE_NAMES: { ssl: "ssl-check-queue", dns: "dns-check-queue", domainExpiry: "domain-expiry-queue" },
  getQueue: vi.fn(() => ({ upsertJobScheduler, removeJobScheduler })),
  closeQueues: vi.fn(),
}));
import { safeFetch, safeTlsCertificate, resolveSafeHost } from "../src/utils/ssrf.js";
import { getQueue } from "../src/queues/index.js";
import { Workspace } from "../src/modules/workspaces/workspace.model.js";
import { Website } from "../src/modules/websites/website.model.js";
import { SslCheck } from "../src/modules/checks/sslCheck.model.js";
import { DnsCheck } from "../src/modules/checks/dnsCheck.model.js";
import { DomainCheck } from "../src/modules/checks/domainCheck.model.js";
import { runSslCheck } from "../src/modules/checks/ssl.service.js";
import { runDnsCheck } from "../src/modules/checks/dns.service.js";
import { runDomainExpiryCheck } from "../src/modules/checks/domain.service.js";
import { syncWebsiteSchedules, removeWebsiteSchedules } from "../src/jobs/checks.jobs.js";
import { deleteChecksForWebsite } from "../src/modules/checks/checks.service.js";

const ALL = [Workspace, Website, SslCheck, DnsCheck, DomainCheck];
const fetchMock = vi.mocked(safeFetch);
const tlsMock = vi.mocked(safeTlsCertificate);
const dnsMock = vi.mocked(resolveSafeHost);

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await Promise.all(ALL.map((m: any) => m.init()));
});
beforeEach(async () => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  tlsMock.mockReset();
  dnsMock.mockReset();
  await Promise.all(ALL.map((m: any) => m.deleteMany({})));
});
afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

async function makeSite(over: Record<string, unknown> = {}, plan: "free" | "starter" | "pro" | "business" = "free") {
  const workspace = await Workspace.create({ name: "WS", ownerId: new mongoose.Types.ObjectId(), plan });
  const site = await Website.create({
    name: "example.com", url: "https://example.com", normalizedDomain: "example.com",
    workspaceId: workspace._id, createdBy: workspace.ownerId, verificationToken: "wh-test",
    verificationStatus: "verified", monitoringEnabled: true, ...over,
  });
  return { workspace, site, id: String(site._id) };
}

describe("SSL / DNS / domain workers", () => {
  it("stores a valid SSL certificate result", async () => {
    const { id, site } = await makeSite();
    const validTo = new Date(Date.now() + 60 * 86_400_000);
    tlsMock.mockResolvedValueOnce({ host: "example.com", valid: true, validFrom: new Date("2026-01-01"), validTo, daysRemaining: 60, issuer: "CA", subject: "example.com", protocol: "TLSv1.3" });
    const result = await runSslCheck(id);
    expect(result).toMatchObject({ status: "valid", daysRemaining: 60 });
    expect(tlsMock).toHaveBeenCalledWith("https://example.com");
    expect(await SslCheck.findOne()).toMatchObject({ workspaceId: site.workspaceId, status: "valid", issuer: "CA", validTo });
  });

  it("stores SSL authorization errors as invalid, not thrown", async () => {
    const { id } = await makeSite();
    tlsMock.mockResolvedValueOnce({ host: "example.com", valid: false, validFrom: new Date("2026-01-01"), validTo: new Date("2026-02-01"), daysRemaining: -1, authorizationError: "certificate has expired" });
    expect(await runSslCheck(id)).toMatchObject({ status: "invalid" });
    expect(await SslCheck.findOne()).toMatchObject({ status: "invalid", error: "certificate has expired" });
    tlsMock.mockRejectedValueOnce(new Error("handshake failed"));
    expect(await runSslCheck(id)).toMatchObject({ status: "error", error: "handshake failed" });
  });

  it("resolves DNS only through ssrf and records failures", async () => {
    const { id } = await makeSite();
    dnsMock.mockResolvedValueOnce({ host: "example.com", addresses: [{ address: "1.2.3.4", family: 4 }] });
    expect(await runDnsCheck(id)).toMatchObject({ ok: true, addresses: ["1.2.3.4"] });
    expect(await DnsCheck.findOne()).toMatchObject({ host: "example.com", ok: true });
    dnsMock.mockRejectedValueOnce(new Error("ENOTFOUND"));
    expect(await runDnsCheck(id)).toMatchObject({ ok: false, error: "ENOTFOUND" });
    expect(await DnsCheck.countDocuments({ ok: false })).toBe(1);
  });

  it("parses RDAP expiry data and records errors", async () => {
    const { id } = await makeSite();
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    fetchMock.mockResolvedValueOnce({
      status: 200, headers: {}, body: JSON.stringify({
        events: [{ eventAction: "expiration", eventDate: expiresAt }],
        entities: [{ vcardArray: ["vcard", [["fn", {}, "text", "Registrar Inc"]]] }],
      }),
      finalUrl: "", redirects: [], truncated: false, responseTimeMs: 10,
    });
    const result = await runDomainExpiryCheck(id);
    expect(result).toMatchObject({ ok: true, registrar: "Registrar Inc" });
    expect(fetchMock).toHaveBeenCalledWith("https://rdap.org/domain/example.com", expect.any(Object));
    expect(await DomainCheck.findOne()).toMatchObject({ ok: true, domain: "example.com" });

    fetchMock.mockResolvedValueOnce({ status: 404, headers: {}, body: "", finalUrl: "", redirects: [], truncated: false, responseTimeMs: 10 });
    expect(await runDomainExpiryCheck(id)).toMatchObject({ ok: false });
    expect(await DomainCheck.countDocuments({ ok: false })).toBe(1);
  });

  it("skips unverified or non-monitored websites", async () => {
    const { id } = await makeSite({ verificationStatus: "pending" });
    expect(await runSslCheck(id)).toEqual({ skipped: "website-not-monitorable" });
    expect(await runDnsCheck(id)).toEqual({ skipped: "website-not-monitorable" });
    expect(await runDomainExpiryCheck(id)).toEqual({ skipped: "website-not-monitorable" });
    expect(await SslCheck.countDocuments()).toBe(0);
  });
});

describe("check schedules", () => {
  it("uses plan defaults (ssl 12h, dns 30m) and reschedules on updates", async () => {
    const { id } = await makeSite();
    await syncWebsiteSchedules(id);
    expect(getQueue).toHaveBeenCalledTimes(3);
    expect(upsertJobScheduler).toHaveBeenCalledTimes(3);
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":ssl", { every: 720 * 60_000 }, expect.objectContaining({ name: "ssl-check", data: { websiteId: id } }));
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":dns", { every: 30 * 60_000 }, expect.any(Object));
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":domainExpiry", { every: 1440 * 60_000 }, expect.any(Object));
    await Website.updateOne({ _id: id }, { checkSchedules: { dns: { intervalMinutes: 10 }, ssl: { enabled: false } } });
    await syncWebsiteSchedules(id);
    expect(removeJobScheduler).toHaveBeenCalledWith("website:" + id + ":ssl");
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":dns", { every: 10 * 60_000 }, expect.any(Object));
  });

  it("lets workspace plan and settings configure defaults, and removes schedules for inactive sites", async () => {
    const { id, workspace } = await makeSite({}, "pro");
    await syncWebsiteSchedules(id);
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":ssl", { every: 180 * 60_000 }, expect.any(Object));
    await Workspace.updateOne({ _id: workspace._id }, { "settings.checkSchedules.ssl.intervalMinutes": 240 });
    await syncWebsiteSchedules(id);
    expect(upsertJobScheduler).toHaveBeenCalledWith("website:" + id + ":ssl", { every: 240 * 60_000 }, expect.any(Object));
    await Website.updateOne({ _id: id }, { monitoringEnabled: false });
    await syncWebsiteSchedules(id);
    expect(removeJobScheduler).toHaveBeenCalledTimes(3);
    await removeWebsiteSchedules(id);
    expect(removeJobScheduler).toHaveBeenCalledTimes(6);
  });

  it("deletes all stored check history with the website", async () => {
    const { id, site } = await makeSite();
    await SslCheck.create({ websiteId: site._id, workspaceId: site.workspaceId, status: "valid" });
    await DnsCheck.create({ websiteId: site._id, workspaceId: site.workspaceId, host: "example.com", ok: true });
    await DomainCheck.create({ websiteId: site._id, workspaceId: site.workspaceId, domain: "example.com", ok: true });
    await deleteChecksForWebsite(id);
    expect(await SslCheck.countDocuments()).toBe(0);
    expect(await DnsCheck.countDocuments()).toBe(0);
    expect(await DomainCheck.countDocuments()).toBe(0);
  });
});
