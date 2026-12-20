import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const securitySchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  requestedBy: { type: Types.ObjectId, ref: "User" },
  status: { type: String, enum: ["queued", "running", "completed", "failed"], default: "queued", required: true },
  score: { type: Number, min: 0, max: 100 },
  summary: { critical: { type: Number, default: 0 }, high: { type: Number, default: 0 }, medium: { type: Number, default: 0 }, low: { type: Number, default: 0 }, info: { type: Number, default: 0 } },
  checks: { type: Schema.Types.Mixed },
  error: String,
  startedAt: Date,
  completedAt: Date,
}, { timestamps: true });
securitySchema.index({ websiteId: 1, createdAt: -1 });
securitySchema.index({ createdAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });
export const SecurityAudit = model("SecurityAudit", securitySchema, "securityAudits");

const issueSchema = new Schema({
  auditId: { type: Types.ObjectId, ref: "SecurityAudit", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  type: { type: String, required: true },
  severity: { type: String, enum: ["critical", "high", "medium", "low", "info"], required: true },
  message: { type: String, required: true },
  recommendation: { type: String, required: true },
  details: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now, required: true },
}, { versionKey: false });
issueSchema.index({ auditId: 1, severity: 1 });
issueSchema.index({ createdAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });
export const SecurityIssue = model("SecurityIssue", issueSchema, "securityIssues");
