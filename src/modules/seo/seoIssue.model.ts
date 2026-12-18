import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const seoIssueSchema = new Schema({
  auditId: { type: Types.ObjectId, ref: "SeoAudit", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  type: { type: String, required: true },
  severity: { type: String, enum: ["critical", "warning", "notice"], required: true },
  pageUrl: { type: String, required: true },
  message: { type: String, required: true },
  recommendation: { type: String, required: true },
  details: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now, required: true },
}, { versionKey: false });

seoIssueSchema.index({ auditId: 1, severity: 1 });
seoIssueSchema.index({ websiteId: 1, createdAt: -1 });
seoIssueSchema.index({ createdAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });

export const SeoIssue = model("SeoIssue", seoIssueSchema, "seoIssues");
