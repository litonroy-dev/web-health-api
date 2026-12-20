import { logger } from "../../utils/logger.js";
import { safeTlsCertificate } from "../../utils/ssrf.js";
import { Website } from "../websites/website.model.js";
import { SslCheck } from "./sslCheck.model.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";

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
    if (cert.daysRemaining <= 14) {
      try {
        await enqueueNotification({
          workspaceId: String(website.workspaceId),
          event: "ssl.expiring",
          severity: cert.daysRemaining <= 0 ? "critical" : cert.daysRemaining <= 7 ? "high" : "medium",
          subject: `SSL certificate expiring soon for ${website.normalizedDomain}`,
          body: `Certificate ${cert.daysRemaining <= 0 ? "expired" : `expires in ${cert.daysRemaining} day(s)`}. Valid to: ${cert.validTo.toISOString()}`,
          dedupeKey: `ssl:${website.id}:${cert.validTo.toISOString().slice(0, 10)}`,
        });
      } catch (err) {
        logger.warn({ err, websiteId }, "Failed to enqueue SSL expiry notification");
      }
    }
    return { status: record.status, daysRemaining: cert.daysRemaining, validTo: cert.validTo };
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 300);
    await SslCheck.create({ websiteId: website._id, workspaceId: website.workspaceId, status: "error", error: message });
    return { status: "error" as const, error: message };
  }
}
