import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

import { env } from "../config/env.js";

export class SsrfError extends Error {}

const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);
const BLOCKED_HOST_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home.arpa"];

/** Test-only switch (ignored outside NODE_ENV=test) so local fixture servers can be reached. */
export const __testing = { allowPrivate: false };
const allowPrivate = () => env.NODE_ENV === "test" && __testing.allowPrivate;

const blocked = new net.BlockList();
for (const [net4, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net4, prefix, "ipv4");
for (const [net6, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net6, prefix, "ipv6");

export function isBlockedIp(ip: string): boolean {
  const family = net.isIPv4(ip) ? "ipv4" : net.isIPv6(ip) ? "ipv6" : null;
  if (!family) return true; // not a valid IP â†’ refuse
  if (family === "ipv6") {
    // IPv4-mapped (::ffff:a.b.c.d / ::ffff:xxxx:xxxx, any spelling) can smuggle private v4 targets.
    // Not a BlockList rule: Node treats every IPv4 as mapped, so that rule would match all of IPv4.
    const compact = new URL(`http://[${ip}]`).hostname;
    if (compact.startsWith("[::ffff:")) return true;
  }
  return blocked.check(ip, family);
}

const stripBrackets = (h: string) => (h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h);

/** Validates protocol, credentials, port, hostname and every resolved address. */
export async function assertSafeUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SsrfError("Invalid URL"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new SsrfError("Only http and https URLs are allowed");
  if (url.username || url.password) throw new SsrfError("URLs with credentials are not allowed");
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!allowPrivate() && !ALLOWED_PORTS.has(port)) throw new SsrfError("Port not allowed");

  const host = stripBrackets(url.hostname.toLowerCase());
  if (!host) throw new SsrfError("Invalid hostname");
  if (allowPrivate()) return url;
  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) throw new SsrfError("Hostname not allowed");

  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new SsrfError("Address not allowed");
    return url;
  }
  let addresses: dns.LookupAddress[];
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new SsrfError("Domain could not be resolved");
  }
  if (!addresses.length || addresses.some((a) => isBlockedIp(a.address))) throw new SsrfError("Domain resolves to a disallowed address");
  return url;
}

/** Verifies a hostname resolves only to allowed addresses before any other network client uses it. */
export async function resolveSafeHost(raw: string): Promise<{ host: string; addresses: dns.LookupAddress[] }> {
  const url = await assertSafeUrl(raw);
  const host = stripBrackets(url.hostname.toLowerCase());
  const addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((a) => isBlockedIp(a.address))) throw new SsrfError("Address not allowed");
  return { host, addresses };
}

/** DNS lookup used at connect time: validates the exact addresses the socket will use (anti DNS-rebinding). */

const safeLookup = ((hostname: string, options: dns.LookupOptions, cb: (...args: any[]) => void) => {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!allowPrivate() && addrs.some((a) => isBlockedIp(a.address))) return cb(new SsrfError("Domain resolves to a disallowed address"));
    if (options?.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}) as unknown as net.LookupFunction;

export interface TlsCertificateInfo {
  host: string;
  valid: boolean;
  validFrom: Date;
  validTo: Date;
  daysRemaining: number;
  issuer?: string;
  subject?: string;
  protocol?: string;
  authorizationError?: string;
}

/** TLS handshake through the validated DNS lookup; certificate problems become data, not exceptions. */
export async function safeTlsCertificate(raw: string, timeoutMs = 10_000): Promise<TlsCertificateInfo> {
  const url = await assertSafeUrl(raw);
  if (url.protocol !== "https:") throw new SsrfError("SSL checks require https");
  const host = stripBrackets(url.hostname.toLowerCase());
  const port = url.port ? Number(url.port) : 443;

  return new Promise<TlsCertificateInfo>((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, lookup: safeLookup, timeout: timeoutMs, rejectUnauthorized: false }, () => {
      const cert = socket.getPeerCertificate();
      if (!cert.valid_from || !cert.valid_to) {
        socket.destroy();
        return reject(new Error("Certificate dates unavailable"));
      }
      const validFrom = new Date(cert.valid_from);
      const validTo = new Date(cert.valid_to);
      const now = Date.now();
      const authorizationError = socket.authorizationError ? String(socket.authorizationError) : undefined;
      const valid = socket.authorized && !authorizationError && now >= validFrom.getTime() && now <= validTo.getTime();
      socket.destroy();
      resolve({
        host, valid, validFrom, validTo,
        daysRemaining: Math.floor((validTo.getTime() - now) / 86_400_000),
        issuer: typeof cert.issuer?.CN === "string" ? cert.issuer.CN : undefined,
        subject: typeof cert.subject?.CN === "string" ? cert.subject.CN : undefined,
        protocol: socket.getProtocol() ?? undefined,
        authorizationError,
      });
    });
    socket.on("timeout", () => socket.destroy(new Error("TLS handshake timed out")));
    socket.on("error", reject);
  });
}

export interface SafeFetchOptions {

  method?: "GET" | "HEAD";
  headers?: Record<string, string>;
  timeoutMs?: number;   // total time budget across redirects
  maxBytes?: number;    // response body cap
  maxRedirects?: number;
}
export interface SafeFetchResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  finalUrl: string;
  redirects: string[];
  truncated: boolean;
  responseTimeMs: number;
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const { method = "GET", timeoutMs = 10_000, maxBytes = 1_000_000, maxRedirects = 5 } = opts;
  const started = Date.now();
  const deadline = started + timeoutMs;
  const redirects: string[] = [];
  let current = rawUrl;

  for (let hop = 0; ; hop++) {
    const url = await assertSafeUrl(current); // revalidate every hop
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Request timed out");
    const res = await requestOnce(url, method, opts.headers ?? {}, remaining, maxBytes);
    const location = res.headers.location;
    if (REDIRECT_CODES.has(res.status) && location) {
      if (hop >= maxRedirects) throw new Error("Too many redirects");
      current = new URL(location, url).toString();
      redirects.push(current);
      continue;
    }
    return { ...res, finalUrl: url.toString(), redirects, responseTimeMs: Date.now() - started };
  }
}

function requestOnce(url: URL, method: string, headers: Record<string, string>, timeoutMs: number, maxBytes: number) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string; truncated: boolean }>((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(url, {
      method,
      lookup: safeLookup,
      headers: { "user-agent": "SiteStayUpBot/1.0", accept: "*/*", "accept-encoding": "identity", ...headers },
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          truncated = true;
          chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
          res.destroy();
        } else chunks.push(chunk);
      });
      const done = () => { clearTimeout(timer); resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), truncated }); };
      res.on("end", done);
      res.on("close", done);
      res.on("error", (e) => { clearTimeout(timer); if (!truncated) reject(e); });
    });
    const timer = setTimeout(() => req.destroy(new Error("Request timed out")), timeoutMs);
    req.on("error", (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}

