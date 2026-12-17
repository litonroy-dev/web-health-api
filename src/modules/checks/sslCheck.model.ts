import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const sslCheckSchema = new Schema({
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  status: { type: String, enum: ["valid", "invalid", "error"], required: true },
  validFrom: Date,
  validTo: Date,
  daysRemaining: Number,
  issuer: String,
  subject: String,
  protocol: String,
  error: String,
  checkedAt: { type: Date, default: Date.now, required: true },
}, { versionKey: false });

sslCheckSchema.index({ websiteId: 1, checkedAt: -1 });
sslCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });

export const SslCheck = model("SslCheck", sslCheckSchema, "sslChecks");
