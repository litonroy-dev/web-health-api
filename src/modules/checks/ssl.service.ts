import { logger } from "../../utils/logger.js";
import { safeTlsCertificate } from "../../utils/ssrf.js";
import { Website } from "../websites/website.model.js";
import { SslCheck } from "./sslCheck.model.js";

export async function runSslCheck(websiteId: string) {
  const website = await Website.findOne({ _id: websiteId, verificationStatus: "verified", monitoringEnabled: true });
  if (!website) return { skipped: "website-not-monitorable" as const };
  try {
    const cert = await safeTlsCertificate(website.url);
    const record = await SslCheck.create({
      websiteId: website._id, workspaceId: website.workspaceId,
      status: cert.valid ? "valid" : "invalid",
      validFrom: cert.validFrom, validTo: cert.validTo, daysRemaining: cert.daysRemaining,
      issuer: cert.issuer, subject: cert.subject, protocol: cert.protocol, error: cert.authorizationError,
    });
    if (!cert.valid) logger.warn({ websiteId, error: cert.authorizationError }, "Invalid SSL certificate");
    return { status: record.status, daysRemaining: cert.daysRemaining, validTo: cert.validTo };
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 300);
    await SslCheck.create({ websiteId: website._id, workspaceId: website.workspaceId, status: "error", error: message });
    return { status: "error" as const, error: message };
  }
}
