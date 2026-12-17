import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const uptimeCheckSchema = new Schema({
  monitorId: { type: Types.ObjectId, ref: "Monitor", required: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true },
  status: { type: String, enum: ["up", "down"], required: true },
  statusCode: Number,
  responseTime: Number,
  errorMessage: String,
  attempts: { type: Number, default: 1 },
  region: { type: String, default: "default" },
  checkedAt: { type: Date, default: Date.now },
}, { versionKey: false });

uptimeCheckSchema.index({ websiteId: 1, checkedAt: -1 });
uptimeCheckSchema.index({ monitorId: 1, checkedAt: -1 });
// history is retained for a limited time; one document per check, never an ever-growing array
uptimeCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: env.UPTIME_RETENTION_DAYS * 86400 });

export const UptimeCheck = model("UptimeCheck", uptimeCheckSchema, "uptimeChecks");
