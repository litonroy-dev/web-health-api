/** Turns a fetched page into a small snapshot and compares it with the approved one. Pure functions. */
import type { DnsSnapshot } from "./integrity.sources.js";

export interface Snapshot {
  host: string;
  words: string[];
  externalHosts: string[];
  hackText: boolean;
  miner: boolean;
  spam: string[];
  formHosts: string[];
  /** Hosts that inner pages redirect to, outside the site. */
  offsite: string[];
  /** Kinds of disguised code found in inline scripts. */
  scriptSigns: string[];
  /** Other sites linked from parts of the page that visitors cannot see. */
  hiddenLinks: string[];
  /** Set once inner pages are part of this snapshot. */
  innerSeen?: boolean;
}
export interface Finding {
  type: "hack_text" | "crypto_miner" | "redirect_changed" | "new_external_source" | "content_changed" | "suspicious_script" | "hidden_links" | "spam_keywords" | "form_target" | "cloaking" | "dns_changed" | "mx_changed" | "safe_browsing";
  message: string;
}

export const PAGE_TYPES: Finding["type"][] = ["hack_text", "crypto_miner", "redirect_changed", "new_external_source", "content_changed", "suspicious_script", "hidden_links", "spam_keywords", "form_target", "cloaking"];
export const DNS_TYPES: Finding["type"][] = ["dns_changed", "mx_changed"];

const MAX_WORDS = 1500;
const MIN_WORDS_TO_COMPARE = 30;
const SIMILARITY_FLOOR = 0.4;

/** Phrases typical of injected spam. A site that really sells these accepts the warning once. */
const SPAM_TERMS = [
  "slot gacor", "slot online", "judi online", "situs judi", "bandar togel", "online casino", "casino bonus",
  "sports betting", "betting tips", "viagra", "cialis", "buy xanax", "payday loan", "free porn", "escort service",
];

/** Everyday embeds that are not reported when they appear in a frame. Scripts are never trusted this way. */
const TRUSTED_FRAMES = /^https?:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com|player\.vimeo\.com|maps\.google\.com|google\.com\/maps|facebook\.com\/plugins)(\/|\?|$)/i;

/** Ways injected code disguises itself. Ordinary minified code does not do these. */
const SCRIPT_SIGNS: [name: string, pattern: RegExp][] = [
  ["runs encoded code", /\b(eval|Function)\s*\(\s*(window\.)?(atob|unescape|String\.fromCharCode)\s*\(/],
  ["writes encoded code into the page", /document\.write(ln)?\s*\(\s*(atob|unescape|String\.fromCharCode)\s*\(/],
  ["builds text from character codes", /String\.fromCharCode\s*\(\s*(\d+\s*,\s*){30}/],
  ["redirects only visitors from search engines", /document\.referrer[\s\S]{0,200}?(google|bing|yahoo)[\s\S]{0,200}?\blocation(\.href\s*=|\s*=[^=]|\.(replace|assign)\s*\()/i],
];
const SOCIAL_HOSTS = /(^|\.)(facebook|twitter|x|instagram|linkedin|youtube|whatsapp|pinterest|tiktok|google)\.com$|^(wa\.me|t\.me|youtu\.be)$/;

const scriptSignsOf = (html: string) => {
  const code = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]!);
  return SCRIPT_SIGNS.filter(([, pattern]) => code.some((c) => pattern.test(c))).map(([name]) => name);
};

/**
 * Links nobody can see. Pushed off the screen, one is enough; merely hidden needs several,
 * because closed menus and popups are hidden too.
 */
function hiddenLinksOf(html: string, pageUrl: string, host: string) {
  const found = new Set<string>();
  const hidden = /<(div|span|p|ul|section|font|marquee)\b[^>]*?\sstyle\s*=\s*["']([^"']*)["'][^>]*>([\s\S]{0,5000}?)<\/\1>/gi;
  for (const [, , style, inside] of html.matchAll(hidden)) {
    const offScreen = /(left|top|text-indent)\s*:\s*-\d{3,}/i.test(style!);
    if (!offScreen && !/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style!)) continue;
    const hosts = [...new Set([...inside!.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi)].map((m) => hostOf(m[1]!, pageUrl)))]
      .filter((h): h is string => !!h && !sameSite(h, host) && !SOCIAL_HOSTS.test(h));
    if (offScreen || hosts.length >= 3) hosts.forEach((h) => found.add(h));
  }
  return [...found].sort();
}

export const hostOf = (raw: string, base: string) => {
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
    ...html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi),
    ...[...html.matchAll(/<iframe\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)].filter((m) => !TRUSTED_FRAMES.test(m[1]!.replace(/^\/\//, "https://"))),
    ...html.matchAll(/<meta\b[^>]*http-equiv\s*=\s*["']refresh["'][^>]*url=([^"'>\s]+)/gi),
  ];
  const forms = [...html.matchAll(/<(?:form\b[^>]*?\saction|(?:button|input)\b[^>]*?\sformaction)\s*=\s*["']([^"']+)["']/gi)];
  const externalOf = (matches: RegExpMatchArray[]) =>
    [...new Set(matches.map((m) => hostOf(m[1]!, finalUrl)).filter((h): h is string => !!h && h !== host))].sort();
  const flat = text.toLowerCase().replace(/\s+/g, " ");
  return {
    host,
    words: [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [])].slice(0, MAX_WORDS),
    externalHosts: externalOf(sources),
    hackText: /\b(hacked|defaced|pwned)\s+by\b/i.test(text),
    miner: /coinhive|cryptonight|coinimp|crypto-?loot|webminepool/i.test(html),
    spam: SPAM_TERMS.filter((term) => new RegExp(`\\b${term}\\b`).test(flat)),
    formHosts: externalOf(forms),
    offsite: [],
    scriptSigns: scriptSignsOf(html),
    hiddenLinks: hiddenLinksOf(html.replace(/<!--[\s\S]*?-->/g, " "), finalUrl, host),
  };
}

const union = (lists: string[][]) => [...new Set(lists.flat())].sort();
/** The same site, counting subdomains such as m.example.com. */
export const sameSite = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/** One snapshot for the whole site: text and address come from the home page, warning signs from every page read. */
export function mergeSnapshots(home: Snapshot, others: Snapshot[]): Snapshot {
  const all = [home, ...others];
  return {
    ...home,
    externalHosts: union(all.map((s) => s.externalHosts)).filter((h) => h !== home.host),
    formHosts: union(all.map((s) => s.formHosts)).filter((h) => h !== home.host),
    spam: union(all.map((s) => s.spam ?? [])),
    scriptSigns: union(all.map((s) => s.scriptSigns ?? [])),
    hiddenLinks: union(all.map((s) => s.hiddenLinks ?? [])),
    hackText: all.some((s) => s.hackText),
    miner: all.some((s) => s.miner),
    offsite: union([others.map((s) => s.host).filter((h) => !sameSite(h, home.host))]),
  };
}

/** What a search engine or a visitor from Google on a phone is shown that a plain visit is not. */
export function compareViews(normal: Snapshot, views: { name: string; page: Snapshot }[]): Finding[] {
  const signs = views.flatMap(({ name, page }) => {
    const spam = page.spam.filter((t) => !normal.spam.includes(t));
    return [
      ...(sameSite(page.host, normal.host) ? [] : [`${name} are sent to ${page.host}`]),
      ...(spam.length ? [`${name} see spam wording (${spam.join(", ")})`] : []),
      ...(page.hackText && !normal.hackText ? [`${name} see a "hacked by" message`] : []),
      ...(page.scriptSigns.some((s) => !normal.scriptSigns.includes(s)) ? [`${name} get a disguised script`] : []),
      ...(page.hiddenLinks.some((h) => !normal.hiddenLinks.includes(h)) ? [`${name} get hidden links`] : []),
      ...(page.miner && !normal.miner ? [`${name} get a crypto-mining script`] : []),
    ];
  });
  return signs.length ? [{ type: "cloaking", message: `Cloaking: ${signs.join("; ")}.` }] : [];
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
  const signs = now.scriptSigns.filter((s) => !base?.scriptSigns?.includes(s));
  if (signs.length) findings.push({ type: "suspicious_script", message: `A script on the site ${signs.join(" and ")}.` });
  const hidden = now.hiddenLinks.filter((h) => !base?.hiddenLinks?.includes(h));
  if (hidden.length) findings.push({ type: "hidden_links", message: `Hidden links to other sites: ${hidden.slice(0, 10).join(", ")}.` });
  const spam = now.spam.filter((t) => !base?.spam?.includes(t));
  if (spam.length) findings.push({ type: "spam_keywords", message: `Spam wording found: ${spam.join(", ")}.` });
  if (!base) return findings;
  const offsite = now.offsite.filter((h) => !base.offsite?.includes(h));
  if (now.host !== base.host) findings.push({ type: "redirect_changed", message: `The page now redirects to ${now.host} (was ${base.host}).` });
  else if (offsite.length) findings.push({ type: "redirect_changed", message: `Some pages now redirect to ${offsite.slice(0, 10).join(", ")}.` });
  const added = now.externalHosts.filter((h) => !base.externalHosts.includes(h));
  if (added.length) findings.push({ type: "new_external_source", message: `New script or frame source: ${added.slice(0, 10).join(", ")}` });
  const forms = now.formHosts.filter((h) => !(base.formHosts ?? []).includes(h));
  if (forms.length) findings.push({ type: "form_target", message: `A form now sends data to ${forms.slice(0, 10).join(", ")}.` });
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
