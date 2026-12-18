import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const seoAuditSchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  requestedBy: { type: Types.ObjectId, ref: "User" },
  status: { type: String, enum: ["queued", "running", "completed", "failed"], default: "queued", required: true },
  score: { type: Number, min: 0, max: 100 },
  summary: {
    pagesCrawled: { type: Number, default: 0 },
    errors: { type: Number, default: 0 },
    warnings: { type: Number, default: 0 },
    notices: { type: Number, default: 0 },
  },
  options: {
    maxPages: { type: Number, default: 10 },
    maxDepth: { type: Number, default: 2 },
  },
  startedAt: Date,
  completedAt: Date,
  error: String,
}, { timestamps: true });

seoAuditSchema.index({ websiteId: 1, createdAt: -1 });
seoAuditSchema.index({ workspaceId: 1, createdAt: -1 });
seoAuditSchema.index({ createdAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });

export const SeoAudit = model("SeoAudit", seoAuditSchema, "seoAudits");
