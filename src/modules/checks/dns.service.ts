import { logger } from "../../utils/logger.js";
import { resolveSafeHost, SsrfError } from "../../utils/ssrf.js";
import { Website } from "../websites/website.model.js";
import { DnsCheck } from "./dnsCheck.model.js";

export async function runDnsCheck(websiteId: string) {
  const website = await Website.findOne({ _id: websiteId, verificationStatus: "verified", monitoringEnabled: true });
  if (!website) return { skipped: "website-not-monitorable" as const };
  try {
    const { host, addresses } = await resolveSafeHost(website.url);
    const record = await DnsCheck.create({
      websiteId: website._id, workspaceId: website.workspaceId, host,
      ok: true, addresses: addresses.map((a) => a.address),
    });
    return { ok: record.ok, host, addresses: record.addresses };
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 300);
    await DnsCheck.create({ websiteId: website._id, workspaceId: website.workspaceId, host: website.normalizedDomain, ok: false, error: message });
    if (!(err instanceof SsrfError)) logger.warn({ websiteId, error: message }, "DNS check failed");
    return { ok: false as const, error: message };
  }
}
