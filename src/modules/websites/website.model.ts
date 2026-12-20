import { Schema, model, Types } from "mongoose";

const websiteSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  url: { type: String, required: true },
  normalizedDomain: { type: String, required: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true },
  group: { type: String, trim: true, maxlength: 50 },
  verificationStatus: { type: String, enum: ["pending", "verified", "failed"], default: "pending" },
  verificationMethod: { type: String, enum: ["dns", "meta", "file"] },
  verificationToken: { type: String, required: true },
  verifiedAt: Date,
  monitoringEnabled: { type: Boolean, default: false },
  monitoringSettings: {
    intervalMinutes: { type: Number, default: 5, min: 1, max: 1440 },
    timeoutSeconds: { type: Number, default: 10, min: 1, max: 60 },
    retries: { type: Number, default: 2, min: 0, max: 5 },
  },
  checkSchedules: {
    ssl: { enabled: Boolean, intervalMinutes: { type: Number, min: 30, max: 10080 } },
    dns: { enabled: Boolean, intervalMinutes: { type: Number, min: 5, max: 1440 } },
    domainExpiry: { enabled: Boolean, intervalMinutes: { type: Number, min: 60, max: 10080 } },
  },
  seoSchedule: {
    enabled: { type: Boolean, default: false },
    intervalMinutes: { type: Number, min: 60, max: 43200, default: 10080 },
    maxPages: { type: Number, min: 1, max: 50, default: 10 },
    maxDepth: { type: Number, min: 0, max: 5, default: 2 },
  },
  createdBy: { type: Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });

websiteSchema.index({ workspaceId: 1, normalizedDomain: 1 }, { unique: true });
websiteSchema.index({ workspaceId: 1, createdAt: -1 });
websiteSchema.index({ workspaceId: 1, group: 1 });

export const Website = model("Website", websiteSchema, "websites");
