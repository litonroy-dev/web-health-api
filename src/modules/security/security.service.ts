import { AppError } from "../../utils/response.js";
import { paginationMeta } from "../../utils/pagination.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { Website } from "../websites/website.model.js";
import { SecurityAudit, SecurityIssue } from "./security.model.js";
import { enqueueSecurityAudit } from "../../jobs/security.jobs.js";
import { safeFetch, safeTlsCertificate } from "../../utils/ssrf.js";
import { env } from "../../config/env.js";
import { lookupThreats } from "../integrity/integrity.sources.js";
import { findExposedFiles, politeVisit } from "../integrity/integrity.probes.js";

interface Ctx { workspaceId: string; userId: string; ip?: string }
type Sev = "critical"|"high"|"medium"|"low"|"info";
interface Issue { type:string; severity:Sev; message:string; recommendation:string; details?:Record<string,unknown>; }

async function getOwnedWebsite(ctx: Ctx, websiteId: string) {
  const site = await Website.findOne({ _id: websiteId, workspaceId: ctx.workspaceId });
  if (!site) throw new AppError(404, "Website not found");
  return site;
}
async function getOwnedAudit(ctx: Ctx, id: string) {
  const a = await SecurityAudit.findOne({ _id: id, workspaceId: ctx.workspaceId });
  if (!a) throw new AppError(404, "Security audit not found");
  return a;
}

export async function createAudit(ctx: Ctx, input: { websiteId: string }) {
  const site = await getOwnedWebsite(ctx, input.websiteId);
  if (site.verificationStatus !== "verified") throw new AppError(400, "Verify website ownership before running security audits");
  const audit = await SecurityAudit.create({ workspaceId: ctx.workspaceId, websiteId: site._id, requestedBy: ctx.userId, status: "queued" });
  await enqueueSecurityAudit(String(audit._id));
  await recordAudit({ actorId: ctx.userId, workspaceId: ctx.workspaceId, action: "security.audit_requested", targetType: "security_audit", targetId: audit.id, metadata: { websiteId: String(site._id) }, ip: ctx.ip });
  return audit;
}
export async function listAudits(ctx: Ctx, q: { page: number; limit: number; websiteId?: string; status?: string }) {
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId };
  if (q.websiteId) filter.websiteId = q.websiteId;
  if (q.status) filter.status = q.status;
  const [items, total] = await Promise.all([
    SecurityAudit.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    SecurityAudit.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}
export const getAudit = (ctx: Ctx, id: string) => getOwnedAudit(ctx, id);
export async function listIssues(ctx: Ctx, auditId: string, q: { page: number; limit: number; severity?: string }) {
  await getOwnedAudit(ctx, auditId);
  const filter: Record<string, unknown> = { workspaceId: ctx.workspaceId, auditId };
  if (q.severity) filter.severity = q.severity;
  const [items, total] = await Promise.all([
    SecurityIssue.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit),
    SecurityIssue.countDocuments(filter),
  ]);
  return { items, pagination: paginationMeta(q.page, q.limit, total) };
}
export async function deleteSecurityForWebsite(websiteId: string) {
  const audits = await SecurityAudit.find({ websiteId }).select("_id");
  const ids = audits.map((a) => a._id);
  await SecurityIssue.deleteMany({ auditId: { $in: ids } });
  await SecurityAudit.deleteMany({ websiteId });
}

function header(headers: Record<string, any>, name: string) {
  const v = headers[name.toLowerCase()];
  return Array.isArray(v) ? v.join(", ") : (v as string | undefined);
}
function push(issues: Issue[], i: Issue) { issues.push(i); }

export async function runSecurityAudit(auditId: string) {
  const audit = await SecurityAudit.findById(auditId);
  if (!audit) return { skipped: "audit-not-found" as const };
  if (audit.status === "completed") return { skipped: "already-completed" as const };
  const site = await Website.findOne({ _id: audit.websiteId, workspaceId: audit.workspaceId });
  if (!site) { audit.status="failed"; audit.error="Website not found"; audit.completedAt=new Date(); await audit.save(); return { skipped:"website-not-found" as const }; }
  audit.status="running"; audit.startedAt=new Date(); audit.error=undefined; await audit.save();
  try {
    const issues: Issue[] = [];
    const checks: Record<string, unknown> = {};
    const isHttps = site.url.startsWith("https://");
    checks.https = isHttps;
    if (!isHttps) push(issues,{type:"no_https",severity:"critical",message:"Website is not using HTTPS.",recommendation:"Serve the site over HTTPS and redirect HTTP to HTTPS."});

    // TLS cert
    if (isHttps) {
      try {
        const cert = await safeTlsCertificate(site.url);
        checks.ssl = { valid: cert.valid, daysRemaining: cert.daysRemaining, issuer: cert.issuer, validTo: cert.validTo, authorizationError: cert.authorizationError };
        if (!cert.valid) push(issues,{type:"invalid_ssl",severity:"high",message:`SSL certificate is not valid (${cert.authorizationError ?? "invalid"}).`,recommendation:"Install a valid certificate and fix chain/hostname issues.",details:{authorizationError:cert.authorizationError}});
        else if (cert.daysRemaining <= 0) push(issues,{type:"ssl_expired",severity:"critical",message:"SSL certificate has expired.",recommendation:"Renew the SSL certificate immediately.",details:{validTo:cert.validTo}});
        else if (cert.daysRemaining <= 14) push(issues,{type:"ssl_expiring_soon",severity:"medium",message:`SSL certificate expires in ${cert.daysRemaining} days.`,recommendation:"Renew the certificate before expiry.",details:{daysRemaining:cert.daysRemaining}});
      } catch (err) {
        checks.ssl = { error: String((err as Error).message ?? err) };
        push(issues,{type:"ssl_check_failed",severity:"medium",message:"Could not complete SSL certificate check.",recommendation:"Verify TLS configuration and certificate availability.",details:{error:String((err as Error).message ?? err).slice(0,200)}});
      }
    }

    // HTTP headers
    try {
      const res = await safeFetch(site.url, { method: "GET", timeoutMs: 10_000, maxBytes: 256_000 });
      const h = res.headers as Record<string, any>;
      const hsts = header(h,"strict-transport-security");
      const csp = header(h,"content-security-policy");
      const xcto = header(h,"x-content-type-options");
      const xfo = header(h,"x-frame-options");
      const refp = header(h,"referrer-policy");
      const perm = header(h,"permissions-policy");
      const server = header(h,"server");
      checks.headers = { hsts: !!hsts, csp: !!csp, xContentTypeOptions: xcto ?? null, xFrameOptions: xfo ?? null, referrerPolicy: refp ?? null, permissionsPolicy: !!perm, server: server ?? null, status: res.status, finalUrl: res.finalUrl };
      if (isHttps && !hsts) push(issues,{type:"missing_hsts",severity:"medium",message:"Missing Strict-Transport-Security header.",recommendation:"Add HSTS to enforce HTTPS."});
      if (!csp) push(issues,{type:"missing_csp",severity:"medium",message:"Missing Content-Security-Policy header.",recommendation:"Add a CSP to reduce XSS/injection risk."});
      if ((xcto ?? "").toLowerCase() !== "nosniff") push(issues,{type:"missing_x_content_type_options",severity:"low",message:"Missing or weak X-Content-Type-Options header.",recommendation:"Set X-Content-Type-Options: nosniff."});
      const hasFrame = !!xfo || (csp ?? "").toLowerCase().includes("frame-ancestors");
      if (!hasFrame) push(issues,{type:"missing_frame_protection",severity:"low",message:"Missing X-Frame-Options / frame-ancestors protection.",recommendation:"Set X-Frame-Options or CSP frame-ancestors to prevent clickjacking."});
      if (!refp) push(issues,{type:"missing_referrer_policy",severity:"info",message:"Missing Referrer-Policy header.",recommendation:"Set a Referrer-Policy (e.g. strict-origin-when-cross-origin)."});
      if (!perm) push(issues,{type:"missing_permissions_policy",severity:"info",message:"Missing Permissions-Policy header.",recommendation:"Set Permissions-Policy to limit powerful browser features."});
      if (server) push(issues,{type:"server_header_disclosure",severity:"info",message:"Server header exposes server information.",recommendation:"Consider hiding detailed server/version information.",details:{server}});
      // mixed content quick signal
      if (isHttps && /http:\/\//i.test(res.body)) push(issues,{type:"possible_mixed_content",severity:"medium",message:"HTTPS page contains http:// references (possible mixed content).",recommendation:"Serve all subresources over HTTPS."});
    } catch (err) {
      checks.headers = { error: String((err as Error).message ?? err) };
      push(issues,{type:"header_check_failed",severity:"medium",message:"Could not fetch site headers/content for security checks.",recommendation:"Ensure the site is reachable for audits.",details:{error:String((err as Error).message ?? err).slice(0,200)}});
    }

    // Safe Browsing (optional, Google endpoint - not user-supplied)
    if (env.SAFE_BROWSING_API_KEY) {
      const threats = await lookupThreats(site.url);
      if (!threats) {
        checks.safeBrowsing = { checked:false, reason:"Safe Browsing lookup failed" };
        push(issues,{type:"safe_browsing_check_failed",severity:"info",message:"Could not complete the Google Safe Browsing check.",recommendation:"Run the audit again later. If it keeps failing, check the Safe Browsing API key and quota."});
      } else {
        checks.safeBrowsing = { checked: true, matches: threats.length };
        if (threats.length > 0) push(issues,{type:"safe_browsing_match",severity:"critical",message:`Google Safe Browsing reported ${threats.length} threat type(s).`,recommendation:"Investigate and clean the site, then request a review in Google Search Console.",details:{threatTypes: threats}});
      }
    } else {
      checks.safeBrowsing = { checked:false, reason:"SAFE_BROWSING_API_KEY not configured" };
      push(issues,{type:"safe_browsing_not_configured",severity:"info",message:"Google Safe Browsing check not configured.",recommendation:"Configure SAFE_BROWSING_API_KEY to enable reputation checks."});
    }

    // files that should never be downloadable; only on request, as firewalls dislike these probes
    const exposed = await findExposedFiles(politeVisit(), site.url);
    checks.exposedFiles = exposed ? { checked: true, found: exposed } : { checked: false };
    if (!exposed) push(issues,{type:"exposed_files_check_failed",severity:"info",message:"Could not check for exposed private files.",recommendation:"Run the audit again later. A firewall may be blocking the requests."});
    else if (exposed.length) push(issues,{type:"exposed_file",severity:"critical",message:`Private files anyone can download: ${exposed.join(", ")}.`,recommendation:"Remove or block these files and change any passwords inside them.",details:{paths:exposed}});

    // domain expiry (best-effort info)
    try {
      const rdap = await safeFetch(`https://rdap.org/domain/${encodeURIComponent(site.normalizedDomain)}`, { timeoutMs: 10_000, maxBytes: 1_000_000 });
      if (rdap.status >= 200 && rdap.status < 300) {
        const json = JSON.parse(rdap.body);
        const event = (json.events as any[] | undefined)?.find((e) => /expir/i.test(e?.eventAction ?? ""));
        if (event?.eventDate) {
          const days = Math.floor((new Date(event.eventDate).getTime() - Date.now()) / 86_400_000);
          checks.domainExpiry = { daysRemaining: days, expiresAt: event.eventDate };
          if (days <= 0) push(issues,{type:"domain_expired",severity:"critical",message:"Domain appears expired.",recommendation:"Renew domain registration immediately."});
          else if (days <= 30) push(issues,{type:"domain_expiring_soon",severity:"high",message:`Domain expires in ${days} days.`,recommendation:"Renew domain before expiry."});
        }
      }
    } catch { /* optional */ }

    const summary = { critical:0, high:0, medium:0, low:0, info:0 };
    for (const i of issues) summary[i.severity]++;
    const penalty = issues.reduce((s,i)=> s + ({critical:25,high:15,medium:8,low:3,info:1}[i.severity]),0);
    const score = Math.max(0, 100 - penalty);

    await SecurityIssue.deleteMany({ auditId: audit._id });
    if (issues.length) await SecurityIssue.insertMany(issues.map((i)=>({ ...i, auditId:audit._id, websiteId:audit.websiteId, workspaceId:audit.workspaceId })), { ordered:false });
    audit.status="completed"; audit.score=score; audit.summary=summary as any; audit.checks=checks as any; audit.completedAt=new Date(); await audit.save();
    return { status:"completed" as const, score, issues: issues.length };
  } catch (err) {
    audit.status="failed"; audit.error=String((err as Error).message ?? err).slice(0,500); audit.completedAt=new Date(); await audit.save();
    return { status:"failed" as const, error:audit.error };
  }
}
