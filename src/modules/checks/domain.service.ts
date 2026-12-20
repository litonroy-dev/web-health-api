import { safeFetch } from "../../utils/ssrf.js";
import { logger } from "../../utils/logger.js";
import { Website } from "../websites/website.model.js";
import { DomainCheck } from "./domainCheck.model.js";
import { enqueueNotification } from "../../jobs/notification.jobs.js";

interface RdapEvent { eventAction?: string; eventDate?: string }

function expiryFromRdap(body: string): { expiresAt?: Date; registrar?: string } {
  let json: any;
  try { json = JSON.parse(body); } catch { return {}; }
  const event = (json.events as RdapEvent[] | undefined)?.find((e) => /expir/i.test(e.eventAction ?? ""));
  const expiresAt = event?.eventDate ? new Date(event.eventDate) : undefined;
  const vcard = json.entities?.[0]?.vcardArray?.[1];
  const registrar = Array.isArray(vcard)
    ? (vcard.find((entry: unknown[]) => entry[0] === "fn")?.[3] as string | undefined)
    : undefined;
  return { expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : undefined, registrar };
}

export async function runDomainExpiryCheck(websiteId: string) {
  const website = await Website.findOne({ _id: websiteId, verificationStatus: "verified", monitoringEnabled: true });
  if (!website) return { skipped: "website-not-monitorable" as const };
  try {
    const res = await safeFetch(`https://rdap.org/domain/${encodeURIComponent(website.normalizedDomain)}`, {
      timeoutMs: 15_000, maxBytes: 1_000_000,
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`RDAP returned ${res.status}`);
    const { expiresAt, registrar } = expiryFromRdap(res.body);
    if (!expiresAt) throw new Error("RDAP response has no expiry date");
    const daysRemaining = Math.floor((expiresAt.getTime() - Date.now()) / 86_400_000);
    await DomainCheck.create({
      websiteId: website._id, workspaceId: website.workspaceId, domain: website.normalizedDomain,
      expiresAt, daysRemaining, registrar, ok: true,
    });
    if (daysRemaining <= 30) {
      try {
        await enqueueNotification({
          workspaceId: String(website.workspaceId),
          event: "domain.expiring",
          severity: daysRemaining <= 0 ? "critical" : daysRemaining <= 7 ? "high" : "medium",
          subject: `Domain expiring soon for ${website.normalizedDomain}`,
          body: `Domain ${daysRemaining <= 0 ? "expired" : `expires in ${daysRemaining} day(s)`}. Expiry: ${expiresAt.toISOString()}`,
          dedupeKey: `domain:${website.id}:${expiresAt.toISOString().slice(0, 10)}`,
        });
      } catch (err) {
        logger.warn({ err, websiteId }, "Failed to enqueue domain expiry notification");
      }
    }
    return { ok: true, expiresAt, daysRemaining, registrar };
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 300);
    await DomainCheck.create({ websiteId: website._id, workspaceId: website.workspaceId, domain: website.normalizedDomain, ok: false, error: message });
    return { ok: false as const, error: message };
  }
}
