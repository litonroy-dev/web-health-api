import dns from "node:dns";
import { safeFetch } from "../../utils/ssrf.js";
import { escapeRegex } from "./website.utils.js";
import {
  VERIFICATION_DNS_PREFIX, VERIFICATION_FILE_PATH, VERIFICATION_META_NAME, type VerificationMethod,
} from "./website.types.js";

export const verificationInstructions = (domain: string, token: string) => ({
  dns: { type: "TXT", host: `${VERIFICATION_DNS_PREFIX}.${domain}`, value: token },
  meta: { tag: `<meta name="${VERIFICATION_META_NAME}" content="${token}">`, placement: "inside <head> of the home page" },
  file: { path: VERIFICATION_FILE_PATH, content: token },
});

async function checkDns(domain: string, token: string) {
  try {
    const records = await dns.promises.resolveTxt(`${VERIFICATION_DNS_PREFIX}.${domain}`);
    return records.some((chunks) => chunks.join("").trim() === token);
  } catch {
    return false;
  }
}

async function checkMeta(siteUrl: string, token: string) {
  const res = await safeFetch(siteUrl, { timeoutMs: 10_000, maxBytes: 512_000 });
  if (res.status !== 200) return false;
  const tags = res.body.match(/<meta\b[^>]*>/gi) ?? [];
  const nameRe = new RegExp(`name\\s*=\\s*["']${escapeRegex(VERIFICATION_META_NAME)}["']`, "i");
  const contentRe = new RegExp(`content\\s*=\\s*["']${escapeRegex(token)}["']`, "i");
  return tags.some((t) => nameRe.test(t) && contentRe.test(t));
}

async function checkFile(siteUrl: string, token: string) {
  const res = await safeFetch(new URL(VERIFICATION_FILE_PATH, siteUrl).toString(), { timeoutMs: 10_000, maxBytes: 4096 });
  return res.status === 200 && res.body.trim() === token;
}

/** Returns true when the site proves ownership through the chosen method. Network errors count as "not verified". */
export async function checkOwnership(method: VerificationMethod, site: { url: string; normalizedDomain: string; verificationToken: string }) {
  try {
    if (method === "dns") return await checkDns(site.normalizedDomain, site.verificationToken);
    if (method === "meta") return await checkMeta(site.url, site.verificationToken);
    return await checkFile(site.url, site.verificationToken);
  } catch {
    return false;
  }
}
