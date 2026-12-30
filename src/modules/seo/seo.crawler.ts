import { safeFetch } from "../../utils/ssrf.js";
import type { CrawledPage, SeoAuditOptions } from "./seo.types.js";

const SKIP_EXT = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|map|pdf|zip|gz|mp4|mp3|woff2?|ttf|eot)(\?|#|$)/i;

function normalizeUrl(raw: string, base: string) {
  try {
    const u = new URL(raw, base);
    u.hash = "";
    if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
    // normalize trailing slash only for pathname root-less duplicates
    if (u.pathname !== "/" && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch { return null; }
}

function sameOrigin(a: string, b: string) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

function parseRobotsDisallow(body: string, userAgent = "sitestayupbot") {
  const lines = body.split(/\r?\n/).map((l) => l.trim());
  let active = false;
  const rules: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    const [kRaw, ...rest] = line.split(":");
    const k = kRaw.toLowerCase();
    const v = rest.join(":").trim();
    if (k === "user-agent") {
      const ua = v.toLowerCase();
      active = ua === "*" || ua.includes(userAgent);
    } else if (active && k === "disallow") {
      if (v) rules.push(v);
    } else if (k === "user-agent") {
      // handled
    }
  }
  return rules;
}

function isAllowed(pathname: string, disallows: string[]) {
  return !disallows.some((rule) => {
    if (rule === "/") return true;
    return pathname.startsWith(rule);
  });
}

async function fetchText(url: string, maxBytes = 1_000_000) {
  const res = await safeFetch(url, { timeoutMs: 10_000, maxBytes });
  return res;
}

export async function crawlSite(startUrl: string, opts: SeoAuditOptions): Promise<{ pages: CrawledPage[]; robotsTxt?: { found: boolean; disallows: string[] }; sitemap?: { found: boolean; url: string; status?: number } }> {
  const start = normalizeUrl(startUrl, startUrl);
  if (!start) throw new Error("Invalid start URL");
  const origin = new URL(start).origin;

  // robots.txt
  let disallows: string[] = [];
  let robotsFound = false;
  try {
    const robotsUrl = new URL("/robots.txt", origin).toString();
    const r = await fetchText(robotsUrl, 256_000);
    if (r.status === 200 && (r.headers["content-type"] || "").toString().toLowerCase().includes("text")) {
      robotsFound = true;
      disallows = parseRobotsDisallow(r.body);
    }
  } catch { /* ignore */ }

  // sitemap probe
  let sitemap: { found: boolean; url: string; status?: number } = { found: false, url: new URL("/sitemap.xml", origin).toString() };
  try {
    const sm = await safeFetch(sitemap.url, { method: "GET", timeoutMs: 10_000, maxBytes: 256_000 });
    sitemap = { found: sm.status === 200, url: sitemap.url, status: sm.status };
    if (!sitemap.found) {
      const alt = new URL("/sitemap_index.xml", origin).toString();
      const sm2 = await safeFetch(alt, { method: "GET", timeoutMs: 10_000, maxBytes: 256_000 });
      if (sm2.status === 200) sitemap = { found: true, url: alt, status: sm2.status };
    }
  } catch { /* ignore */ }

  const visited = new Set<string>();
  const queue: { url: string; depth: number }[] = [{ url: start, depth: 0 }];
  const pages: CrawledPage[] = [];

  while (queue.length && pages.length < opts.maxPages) {
    const next = queue.shift()!;
    const norm = normalizeUrl(next.url, next.url);
    if (!norm || visited.has(norm)) continue;
    visited.add(norm);
    if (!sameOrigin(norm, origin)) continue;
    const u = new URL(norm);
    if (SKIP_EXT.test(u.pathname)) continue;
    if (!isAllowed(u.pathname, disallows)) continue;

    let page: CrawledPage;
    try {
      const res = await fetchText(norm, 1_000_000);
      const contentType = (res.headers["content-type"] || "").toString();
      page = { url: norm, status: res.status, finalUrl: res.finalUrl, redirects: res.redirects, contentType, html: contentType.toLowerCase().includes("text/html") ? res.body : "", depth: next.depth };
      // enqueue links
      if (next.depth < opts.maxDepth && contentType.toLowerCase().includes("text/html") && res.status < 400) {
        const links = extractLinks(res.body, res.finalUrl || norm);
        for (const link of links) {
          const n = normalizeUrl(link, res.finalUrl || norm);
          if (!n) continue;
          if (!sameOrigin(n, origin)) continue;
          if (SKIP_EXT.test(new URL(n).pathname)) continue;
          if (visited.has(n)) continue;
          if (queue.some((q) => q.url === n)) continue;
          queue.push({ url: n, depth: next.depth + 1 });
          if (visited.size + queue.length >= opts.maxPages * 4) break; // bound queue growth
        }
      }
    } catch (err) {
      page = { url: norm, status: 0, finalUrl: norm, redirects: [], contentType: "", html: "", error: String((err as Error).message ?? err).slice(0, 200), depth: next.depth };
    }
    pages.push(page);
  }

  return { pages, robotsTxt: { found: robotsFound, disallows }, sitemap };
}

function extractLinks(html: string, base: string) {
  // lightweight href extraction (cheerio avoided here to keep crawler independent & fast)
  const out: string[] = [];
  const re = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const href = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (!href) continue;
    if (href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) continue;
    try { out.push(new URL(href, base).toString()); } catch { /* ignore */ }
    if (out.length >= 200) break;
  }
  return out;
}
