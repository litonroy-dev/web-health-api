import * as cheerio from "cheerio";
import type { SeoIssueInput, CrawledPage } from "./seo.types.js";

function text(v: string | undefined | null) { return (v ?? "").trim(); }

export function analyzePage(page: CrawledPage, ctx: { siteOrigin: string; homeHttps: boolean }): SeoIssueInput[] {
  const issues: SeoIssueInput[] = [];
  const push = (i: SeoIssueInput) => issues.push(i);
  const url = page.finalUrl || page.url;
  if (page.error) {
    push({ type: "page_fetch_error", severity: "critical", pageUrl: url, message: `Page could not be fetched: ${page.error}`, recommendation: "Make the page reachable and return a successful HTTP response." });
    return issues;
  }
  if (page.status >= 400) {
    push({ type: "http_error", severity: "critical", pageUrl: url, message: `Page returned HTTP ${page.status}.`, recommendation: "Fix broken pages or redirect them to a valid URL." });
  }
  if (page.redirects.length > 0) {
    push({ type: "redirect_chain", severity: page.redirects.length > 1 ? "warning" : "notice", pageUrl: page.url, message: `URL redirects ${page.redirects.length} time(s) before final URL.`, recommendation: "Use a single direct redirect to the final canonical URL.", details: { redirects: page.redirects, finalUrl: page.finalUrl } });
  }
  const isHttps = url.startsWith("https://");
  if (!isHttps) {
    push({ type: "not_https", severity: "warning", pageUrl: url, message: "Page is not served over HTTPS.", recommendation: "Serve the page over HTTPS and redirect HTTP to HTTPS." });
  } else if (!ctx.homeHttps) {
    // ignore; home context handled separately
  }

  const ct = (page.contentType || "").toLowerCase();
  if (!ct.includes("text/html")) return issues; // only analyze HTML pages

  const $ = cheerio.load(page.html);
  const title = text($("title").first().text());
  const metaDesc = text($('meta[name="description"]').attr("content"));
  const canonical = text($('link[rel="canonical"]').attr("href"));
  const robotsMeta = text($('meta[name="robots"]').attr("content")).toLowerCase();
  const h1s = $("h1").map((_, el) => text($(el).text())).get().filter(Boolean);
  const headings = $("h1,h2,h3,h4,h5,h6").map((_, el) => ({ tag: (el as any).tagName?.toLowerCase?.() ?? "", text: text($(el).text()) })).get();

  if (!title) push({ type: "missing_title", severity: "critical", pageUrl: url, message: "Missing title tag.", recommendation: "Add a unique, descriptive <title> tag." });
  else if (title.length < 10 || title.length > 70) push({ type: "title_length", severity: "warning", pageUrl: url, message: `Title length is ${title.length} characters.`, recommendation: "Keep title around 10-70 characters.", details: { title } });

  if (!metaDesc) push({ type: "missing_meta_description", severity: "warning", pageUrl: url, message: "Missing meta description.", recommendation: "Add a concise meta description (about 50-160 chars)." });
  else if (metaDesc.length < 50 || metaDesc.length > 160) push({ type: "meta_description_length", severity: "notice", pageUrl: url, message: `Meta description length is ${metaDesc.length} characters.`, recommendation: "Keep meta description around 50-160 characters." });

  if (!canonical) push({ type: "missing_canonical", severity: "warning", pageUrl: url, message: "Missing canonical link.", recommendation: "Add a canonical link pointing to the preferred URL." });
  if (robotsMeta.includes("noindex")) push({ type: "noindex", severity: "warning", pageUrl: url, message: "Page has a noindex robots directive.", recommendation: "Remove noindex if this page should appear in search results.", details: { robots: robotsMeta } });

  if (h1s.length === 0) push({ type: "missing_h1", severity: "warning", pageUrl: url, message: "Missing H1 heading.", recommendation: "Add one clear H1 describing the page topic." });
  else if (h1s.length > 1) push({ type: "multiple_h1", severity: "notice", pageUrl: url, message: `Page has ${h1s.length} H1 headings.`, recommendation: "Use a single primary H1 heading." });

  // heading hierarchy (skip/ jump)
  let prev = 0;
  for (const h of headings) {
    const level = Number(h.tag.replace("h", ""));
    if (!level) continue;
    if (prev && level > prev + 1) {
      push({ type: "heading_hierarchy", severity: "notice", pageUrl: url, message: `Heading jumps from H${prev} to H${level}.`, recommendation: "Use heading levels in order without skipping levels.", details: { from: prev, to: level, heading: h.text.slice(0, 120) } });
      break;
    }
    prev = level;
  }

  const images = $("img").toArray();
  const missingAlt = images.filter((el) => !text($(el).attr("alt"))).length;
  if (missingAlt > 0) push({ type: "missing_alt", severity: "warning", pageUrl: url, message: `${missingAlt} image(s) missing alt text.`, recommendation: "Add descriptive alt text to meaningful images.", details: { missingAlt, total: images.length } });

  const ogTitle = text($('meta[property="og:title"]').attr("content"));
  const ogDesc = text($('meta[property="og:description"]').attr("content"));
  const twitterCard = text($('meta[name="twitter:card"]').attr("content"));
  if (!ogTitle || !ogDesc) push({ type: "missing_open_graph", severity: "notice", pageUrl: url, message: "Missing Open Graph title/description.", recommendation: "Add og:title and og:description for better social sharing." });
  if (!twitterCard) push({ type: "missing_twitter_card", severity: "notice", pageUrl: url, message: "Missing Twitter card metadata.", recommendation: "Add twitter:card (and related tags) for social previews." });

  const ldJson = $('script[type="application/ld+json"]').toArray();
  if (ldJson.length === 0) push({ type: "missing_structured_data", severity: "notice", pageUrl: url, message: "No structured data (JSON-LD) found.", recommendation: "Add relevant schema.org JSON-LD where appropriate." });
  else {
    const bad = ldJson.some((el) => { try { JSON.parse($(el).contents().text() || "{}"); return false; } catch { return true; } });
    if (bad) push({ type: "invalid_structured_data", severity: "warning", pageUrl: url, message: "Structured data contains invalid JSON-LD.", recommendation: "Fix JSON-LD syntax so search engines can parse it." });
  }

  // basic mixed-content signal: https page loading http assets
  if (isHttps) {
    const insecure = new Set<string>();
    $("[src],[href]").each((_, el) => {
      const v = text($(el).attr("src") || $(el).attr("href"));
      if (v.toLowerCase().startsWith("http://")) insecure.add(v);
    });
    if (insecure.size > 0) push({ type: "mixed_content", severity: "warning", pageUrl: url, message: `Page references ${insecure.size} insecure HTTP resource(s).`, recommendation: "Load all resources over HTTPS.", details: { sample: [...insecure].slice(0, 5) } });
  }

  return issues;
}

export function analyzeSite(pages: CrawledPage[], site: { url: string }) {
  const issues: SeoIssueInput[] = [];
  const home = pages[0];
  const homeHttps = (home?.finalUrl || site.url).startsWith("https://");

  // duplicate title/description across pages
  const titleMap = new Map<string, string[]>();
  const descMap = new Map<string, string[]>();
  for (const p of pages) {
    if (!p.html || !(p.contentType || "").toLowerCase().includes("text/html")) continue;
    const $ = cheerio.load(p.html);
    const title = text($("title").first().text()).toLowerCase();
    const desc = text($('meta[name="description"]').attr("content")).toLowerCase();
    const u = p.finalUrl || p.url;
    if (title) titleMap.set(title, [...(titleMap.get(title) ?? []), u]);
    if (desc) descMap.set(desc, [...(descMap.get(desc) ?? []), u]);
  }
  for (const [title, urls] of titleMap) {
    if (urls.length > 1) issues.push({ type: "duplicate_title", severity: "warning", pageUrl: urls[0], message: `Title is duplicated across ${urls.length} pages.`, recommendation: "Give each page a unique title.", details: { title, pages: urls } });
  }
  for (const [desc, urls] of descMap) {
    if (urls.length > 1) issues.push({ type: "duplicate_meta_description", severity: "notice", pageUrl: urls[0], message: `Meta description is duplicated across ${urls.length} pages.`, recommendation: "Write unique meta descriptions per page.", details: { description: desc.slice(0, 120), pages: urls } });
  }

  for (const p of pages) issues.push(...analyzePage(p, { siteOrigin: new URL(site.url).origin, homeHttps }));

  // broken internal/external links from crawled pages
  const byUrl = new Map<string, CrawledPage>();
  for (const p of pages) { byUrl.set(p.url, p); byUrl.set(p.finalUrl, p); }
  for (const p of pages) {
    if (!p.html || !(p.contentType || "").toLowerCase().includes("text/html")) continue;
    const $ = cheerio.load(p.html);
    const pageUrl = p.finalUrl || p.url;
    $("a[href]").each((_, el) => {
      const href = text($(el).attr("href"));
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) return;
      let abs: string;
      try { abs = new URL(href, pageUrl).toString(); } catch { return; }
      const target = byUrl.get(abs);
      if (target && (target.status >= 400 || target.error)) {
        const internal = new URL(abs).origin === new URL(site.url).origin;
        issues.push({ type: internal ? "broken_internal_link" : "broken_external_link", severity: internal ? "warning" : "notice", pageUrl, message: `Link points to broken URL (${target.status || "error"}): ${abs}`, recommendation: internal ? "Update or remove the broken internal link." : "Update or remove the broken external link.", details: { href: abs, status: target.status, error: target.error } });
      }
    });
  }

  return issues;
}

export function computeScore(issues: SeoIssueInput[]) {
  const penalty = issues.reduce((sum, i) => sum + (i.severity === "critical" ? 15 : i.severity === "warning" ? 5 : 1), 0);
  return Math.max(0, Math.min(100, 100 - penalty));
}
