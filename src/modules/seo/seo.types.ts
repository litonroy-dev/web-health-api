export type SeoSeverity = "critical" | "warning" | "notice";

export interface SeoIssueInput {
  type: string;
  severity: SeoSeverity;
  pageUrl: string;
  message: string;
  recommendation: string;
  details?: Record<string, unknown>;
}

export interface CrawledPage {
  url: string;
  status: number;
  finalUrl: string;
  redirects: string[];
  contentType: string;
  html: string;
  error?: string;
  depth: number;
}

export interface SeoAuditOptions {
  maxPages: number;
  maxDepth: number;
}
