import { SslCheck } from "./sslCheck.model.js";
import { DnsCheck } from "./dnsCheck.model.js";
import { DomainCheck } from "./domainCheck.model.js";

export async function deleteChecksForWebsite(websiteId: string) {
  await Promise.all([
    SslCheck.deleteMany({ websiteId }),
    DnsCheck.deleteMany({ websiteId }),
    DomainCheck.deleteMany({ websiteId }),
  ]);
}
