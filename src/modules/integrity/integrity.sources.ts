/** Signals that come from outside the page: DNS delegation and Google Safe Browsing. */
import dns from "node:dns";
import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";

/** Nameservers and mail servers. Address records are left out: CDNs rotate them all the time. */
export interface DnsSnapshot {
  ns: string[];
  mx: string[];
}

const isAbsent = (err: unknown) => ["ENODATA", "ENOTFOUND"].includes((err as { code?: string }).code ?? "");
const clean = (names: string[]) => names.map((n) => n.toLowerCase().replace(/\.$/, "")).sort();

async function records<T>(lookup: Promise<T[]>) {
  try {
    return await lookup;
  } catch (err) {
    if (isAbsent(err)) return [];
    throw err;
  }
}

/** `undefined` means "could not find out", which must never look like a change. */
export async function lookupDns(domain: string): Promise<DnsSnapshot | undefined> {
  try {
    // A subdomain has no NS records of its own, so walk up to the zone that does.
    const labels = domain.split(".");
    let ns: string[] = [];
    for (let i = 0; i <= labels.length - 2 && !ns.length; i++) ns = await records(dns.promises.resolveNs(labels.slice(i).join(".")));
    if (!ns.length) return undefined;
    const mx = await records(dns.promises.resolveMx(domain));
    return { ns: clean(ns), mx: clean(mx.map((m) => m.exchange)) };
  } catch (err) {
    logger.warn({ domain, err: (err as Error).message }, "DNS lookup failed");
    return undefined;
  }
}

/** Threat types Google lists the URL under; `undefined` when not configured or the lookup failed. */
export async function lookupThreats(url: string): Promise<string[] | undefined> {
  if (!env.SAFE_BROWSING_API_KEY) return undefined;
  try {
    const res = await fetch(`https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(env.SAFE_BROWSING_API_KEY)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client: { clientId: "sitestayup", clientVersion: "1.0" },
        threatInfo: {
          threatTypes: ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE", "POTENTIALLY_HARMFUL_APPLICATION"],
          platformTypes: ["ANY_PLATFORM"],
          threatEntryTypes: ["URL"],
          threatEntries: [{ url }],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    // A rejected key or quota error is not a clean result.
    if (!res.ok) throw new Error(`Safe Browsing returned ${res.status}`);
    const json = (await res.json()) as { matches?: { threatType: string }[] };
    return [...new Set((json.matches ?? []).map((m) => m.threatType))].sort();
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "Safe Browsing lookup failed");
    return undefined;
  }
}
