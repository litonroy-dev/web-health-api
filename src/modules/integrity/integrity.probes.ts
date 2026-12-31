/** Extra requests to the monitored site itself: other views of the home page, inner pages and (for security audits) files that should be private. */
import { env } from "../../config/env.js";
import { safeFetch } from "../../utils/ssrf.js";
import { hostOf, sameSite, takeSnapshot, type Snapshot } from "./integrity.analyzer.js";

const MAX_PAGES = 10;

const VIEWS = [
  { name: "search engines", userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
  { name: "mobile visitors from Google", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36" },
];

async function get(url: string, headers?: Record<string, string>, maxBytes = 1_000_000) {
  try {
    return await safeFetch(url, { timeoutMs: 10_000, maxBytes, headers });
  } catch {
    return undefined;
  }
}
const ok = (status: number) => status >= 200 && status < 300;

/** Pause between extra requests, so a site's firewall does not take them for an attack. */
const GAP_MS = env.NODE_ENV === "test" ? 0 : 1500;

/**
 * One round of extra requests: one at a time, and nothing more once the site pushes back.
 * A 429 always ends the round; a 403 only where `stopOn403` says it means "you are blocked".
 */
export function politeVisit() {
  let blocked = false;
  return {
    get blocked() { return blocked; },
    async get(url: string, { headers, maxBytes, stopOn403 = false }: { headers?: Record<string, string>; maxBytes?: number; stopOn403?: boolean } = {}) {
      if (blocked) return undefined;
      await new Promise((resolve) => setTimeout(resolve, GAP_MS));
      const res = await get(url, headers, maxBytes);
      if (res && (res.status === 429 || (stopOn403 && res.status === 403))) blocked = true;
      return res;
    },
  };
}
type Visit = ReturnType<typeof politeVisit>;

const toPage = (res: Awaited<ReturnType<typeof get>>) =>
  res && ok(res.status) ? { snapshot: takeSnapshot(res.body, res.finalUrl), html: res.body, finalUrl: res.finalUrl } : undefined;

/** Error pages are the uptime monitor's business, and must not replace the baseline. */
export const readPage = async (url: string) => toPage(await get(url));

/** `undefined` when the site refused, which says nothing about what others are shown. */
export async function readViews(visit: Visit, url: string) {
  const views = [];
  for (const { name, userAgent } of VIEWS) {
    const res = toPage(await visit.get(url, { headers: { "user-agent": userAgent, referer: "https://www.google.com/" } }));
    if (res) views.push({ name, page: res.snapshot });
  }
  return visit.blocked && !views.length ? undefined : views;
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));

async function sitemapUrls(visit: Visit, origin: string) {
  const res = await visit.get(`${origin}/sitemap.xml`);
  if (!res || !ok(res.status)) return [];
  if (!/<sitemapindex/i.test(res.body)) return locs(res.body);
  const urls: string[] = [];
  for (const child of locs(res.body).slice(0, 2)) {
    const c = await visit.get(child);
    if (c && ok(c.status)) urls.push(...locs(c.body));
  }
  return urls;
}

/** Up to MAX_PAGES inner pages: from the sitemap first, then from links on the home page. */
export async function readInnerPages(visit: Visit, home: { html: string; finalUrl: string }): Promise<Snapshot[] | undefined> {
  const base = new URL(home.finalUrl);
  const links = [...home.html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#]+)/gi)].map((m) => m[1]!);
  const host = hostOf(home.finalUrl, home.finalUrl)!;
  const urls = new Set<string>();
  for (const raw of [...(await sitemapUrls(visit, base.origin)), ...links]) {
    if (urls.size >= MAX_PAGES) break;
    if (!URL.canParse(raw, base)) continue;
    const url = new URL(raw, base);
    url.hash = "";
    const linkHost = hostOf(url.href, url.href);
    if (!linkHost || !sameSite(linkHost, host) || url.pathname === base.pathname) continue;
    if (/\.(?!(?:html?|php|aspx?)$)[a-z0-9]{2,5}$/i.test(url.pathname)) continue;
    urls.add(url.href);
  }
  const pages: Snapshot[] = [];
  for (const url of urls) {
    const page = toPage(await visit.get(url, { stopOn403: true }));
    // Only the warning signs are kept from inner pages, not their text.
    if (page) pages.push({ ...page.snapshot, words: [] });
  }
  return visit.blocked ? undefined : pages;
}

/** The content must match too: many sites answer any address with status 200. */
const PRIVATE_FILES: [path: string, looksReal: RegExp][] = [
  ["/.env", /^(?!\s*<)[\s\S]*?^[A-Z][A-Z0-9_]*\s*=/m],
  ["/.git/config", /^\s*\[core\]/m],
  ["/wp-config.php.bak", /DB_PASSWORD/],
  ["/phpinfo.php", /<title>[^<]*phpinfo\(\)/i],
  ["/backup.zip", /^PK\u0003\u0004/],
  ["/backup.sql", /^(?!\s*<)[\s\S]*?^(CREATE TABLE|INSERT INTO)\b/m],
  ["/database.sql", /^(?!\s*<)[\s\S]*?^(CREATE TABLE|INSERT INTO)\b/m],
];

/** Paths that are downloadable; `undefined` when some could not be checked and none were found. */
export async function findExposedFiles(visit: Visit, siteUrl: string): Promise<string[] | undefined> {
  const { origin } = new URL(siteUrl);
  const results: (string | null | undefined)[] = [];
  for (const [path, looksReal] of PRIVATE_FILES) {
    // 403 here is what a well set up server answers, not a sign that we are blocked.
    const res = await visit.get(`${origin}${path}`, { maxBytes: 64_000 });
    results.push(res && res.status !== 429 ? (res.status === 200 && looksReal.test(res.body) ? path : null) : undefined);
  }
  const found = results.filter((r): r is string => !!r);
  return found.length || !results.includes(undefined) ? found : undefined;
}
