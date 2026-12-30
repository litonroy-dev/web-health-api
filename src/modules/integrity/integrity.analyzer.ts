/** Turns a fetched page into a small snapshot and compares it with the approved one. Pure functions. */
import type { DnsSnapshot } from "./integrity.sources.js";

export interface Snapshot {
  host: string;
  words: string[];
  externalHosts: string[];
  hackText: boolean;
  miner: boolean;
}
export interface Finding {
  type: "hack_text" | "crypto_miner" | "redirect_changed" | "new_external_source" | "content_changed" | "dns_changed" | "mx_changed" | "safe_browsing";
  message: string;
}

export const PAGE_TYPES: Finding["type"][] = ["hack_text", "crypto_miner", "redirect_changed", "new_external_source", "content_changed"];
export const DNS_TYPES: Finding["type"][] = ["dns_changed", "mx_changed"];

const MAX_WORDS = 1500;
const MIN_WORDS_TO_COMPARE = 30;
const SIMILARITY_FLOOR = 0.4;

const hostOf = (raw: string, base: string) => {
  try {
    const url = new URL(raw, base);
    return url.protocol.startsWith("http") ? url.hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

export function takeSnapshot(html: string, finalUrl: string): Snapshot {
  const host = hostOf(finalUrl, finalUrl)!;
  const text = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  const sources = [
    ...html.matchAll(/<(?:script|iframe)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi),
    ...html.matchAll(/<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*url=([^"'>\s]+)/gi),
  ];
  const external = sources.map((m) => hostOf(m[1]!, finalUrl)).filter((h): h is string => !!h && h !== host);
  return {
    host,
    words: [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])].slice(0, MAX_WORDS),
    externalHosts: [...new Set(external)].sort(),
    hackText: /\b(hacked|defaced|pwned)\s+by\b/i.test(text),
    miner: /coinhive|cryptonight|coinimp|crypto-?loot|webminepool/i.test(html),
  };
}

function similarity(a: string[], b: string[]) {
  const set = new Set(a);
  const shared = b.filter((w) => set.has(w)).length;
  return shared / (a.length + b.length - shared || 1);
}

/** `base` is undefined on the very first check: only signs that are suspicious on their own are reported. */
export function compareSnapshots(base: Snapshot | undefined, now: Snapshot): Finding[] {
  const findings: Finding[] = [];
  if (now.hackText && !base?.hackText) findings.push({ type: "hack_text", message: "The page contains text such as \"hacked by\"." });
  if (now.miner && !base?.miner) findings.push({ type: "crypto_miner", message: "A known crypto-mining script was found." });
  if (!base) return findings;
  if (now.host !== base.host) findings.push({ type: "redirect_changed", message: `The page now redirects to ${now.host} (was ${base.host}).` });
  const added = now.externalHosts.filter((h) => !base.externalHosts.includes(h));
  if (added.length) findings.push({ type: "new_external_source", message: `New script or frame source: ${added.slice(0, 10).join(", ")}` });
  if (base.words.length >= MIN_WORDS_TO_COMPARE && similarity(base.words, now.words) < SIMILARITY_FLOOR) {
    findings.push({ type: "content_changed", message: "Most of the page text has changed." });
  }
  return findings;
}

export function compareDns(base: DnsSnapshot, now: DnsSnapshot): Finding[] {
  const changed = (x: string[], y: string[]) => x.join() !== y.join();
  const list = (x: string[]) => x.join(", ") || "none";
  const findings: Finding[] = [];
  if (changed(base.ns, now.ns)) findings.push({ type: "dns_changed", message: `Nameservers changed from ${list(base.ns)} to ${list(now.ns)}.` });
  if (changed(base.mx, now.mx)) findings.push({ type: "mx_changed", message: `Mail servers changed from ${list(base.mx)} to ${list(now.mx)}.` });
  return findings;
}

export const threatFindings = (threats: string[]): Finding[] =>
  threats.length ? [{ type: "safe_browsing", message: `Google Safe Browsing lists this site as dangerous (${threats.join(", ").toLowerCase().replace(/_/g, " ")}).` }] : [];
