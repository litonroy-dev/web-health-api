import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const perfSchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  requestedBy: { type: Types.ObjectId, ref: "User" },
  status: { type: String, enum: ["queued", "running", "completed", "failed"], default: "queued", required: true },
  strategy: { type: String, enum: ["mobile", "desktop"], default: "mobile" },
  scores: { performance: Number, accessibility: Number, bestPractices: Number, seo: Number },
  metrics: { lcp: Number, inp: Number, cls: Number, fcp: Number, speedIndex: Number, ttfb: Number },
  error: String,
  startedAt: Date,
  completedAt: Date,
}, { timestamps: true });
perfSchema.index({ websiteId: 1, createdAt: -1 });
perfSchema.index({ createdAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });
export const PerformanceAudit = model("PerformanceAudit", perfSchema, "performanceAudits");
