/** Lowercased hostname without a leading "www." — example.com and www.example.com are one site. */
export function normalizeDomain(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

/** Canonical stored URL: no hash, no trailing slash on the bare origin. */
export function canonicalUrl(url: URL): string {
  const u = new URL(url.toString());
  u.hash = "";
  const out = u.toString();
  return u.pathname === "/" && !u.search ? out.replace(/\/$/, "") : out;
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
