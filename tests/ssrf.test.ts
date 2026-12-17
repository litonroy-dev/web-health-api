import http from "node:http";
import type { AddressInfo } from "node:net";
import dns from "node:dns";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { __testing, assertSafeUrl, isBlockedIp, safeFetch } from "../src/utils/ssrf.js";

describe("isBlockedIp", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd00:ec2::254",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "not-an-ip",
  ])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(["8.8.8.8", "93.184.216.34", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"])("allows %s", (ip) =>
    expect(isBlockedIp(ip)).toBe(false));
});

describe("assertSafeUrl", () => {
  it.each([
    "ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "gopher://example.com",
    "http://localhost", "http://LOCALHOST:80", "http://127.0.0.1", "http://2130706433", "http://0x7f.0.0.1",
    "http://[::1]/", "http://169.254.169.254/latest/meta-data", "http://metadata.google.internal",
    "http://printer.local", "http://user:pass@example.com", "http://example.com:22", "http://10.0.0.5:8080",
    "not a url",
  ])("rejects %s", async (u) => { await expect(assertSafeUrl(u)).rejects.toThrow(); });

  it("rejects domains that resolve to private addresses", async () => {
    const spy = vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "10.0.0.8", family: 4 }] as never);
    await expect(assertSafeUrl("https://internal.example.com")).rejects.toThrow(/disallowed/);
    spy.mockRestore();
  });
  it("rejects when ANY resolved address is private (mixed records)", async () => {
    const spy = vi.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 },
    ] as never);
    await expect(assertSafeUrl("https://mixed.example.com")).rejects.toThrow();
    spy.mockRestore();
  });
  it("accepts public domains and public IPs", async () => {
    const spy = vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
    await expect(assertSafeUrl("https://example.com/path")).resolves.toBeInstanceOf(URL);
    spy.mockRestore();
    await expect(assertSafeUrl("http://8.8.8.8")).resolves.toBeInstanceOf(URL);
  });
});

describe("safeFetch", () => {
  let server: http.Server; let base: string;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/ok") return void res.end("hello");
      if (req.url === "/redirect") { res.writeHead(302, { location: "/ok" }); return void res.end(); }
      if (req.url === "/loop") { res.writeHead(302, { location: "/loop" }); return void res.end(); }
      if (req.url === "/to-metadata") { res.writeHead(302, { location: "http://169.254.169.254/latest" }); return void res.end(); }
      if (req.url === "/big") return void res.end("x".repeat(5000));
      if (req.url === "/slow") return void setTimeout(() => res.end("late"), 2000);
      res.statusCode = 404; res.end("nope");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  afterEach(() => { __testing.allowPrivate = false; });

  it("refuses loopback targets by default", async () => {
    await expect(safeFetch(`${base}/ok`)).rejects.toThrow();
  });
  it("fetches, follows redirects and reports metadata (fixture allowed)", async () => {
    __testing.allowPrivate = true;
    const r = await safeFetch(`${base}/redirect`);
    expect(r.status).toBe(200);
    expect(r.body).toBe("hello");
    expect(r.redirects).toHaveLength(1);
    expect(r.finalUrl).toBe(`${base}/ok`);
  });
  it("caps redirects", async () => {
    __testing.allowPrivate = true;
    await expect(safeFetch(`${base}/loop`, { maxRedirects: 3 })).rejects.toThrow(/redirects/);
  });
  it("caps response size and flags truncation", async () => {
    __testing.allowPrivate = true;
    const r = await safeFetch(`${base}/big`, { maxBytes: 1000 });
    expect(r.truncated).toBe(true);
    expect(r.body.length).toBe(1000);
  });
  it("enforces the total timeout", async () => {
    __testing.allowPrivate = true;
    await expect(safeFetch(`${base}/slow`, { timeoutMs: 300 })).rejects.toThrow(/timed out/);
  });
});

describe("connect-time validation", () => {
  it("blocks a hostname whose DNS answer is loopback, even when it looks public", async () => {
    const spy = vi.spyOn(dns.promises, "lookup").mockResolvedValue([{ address: "127.0.0.1", family: 4 }] as never);
    await expect(safeFetch("http://evil.example.com/to-metadata")).rejects.toThrow();
    spy.mockRestore();
  });
});

