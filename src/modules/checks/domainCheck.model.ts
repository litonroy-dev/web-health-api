import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const domainCheckSchema = new Schema({
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  domain: { type: String, required: true },
  expiresAt: Date,
  daysRemaining: Number,
  registrar: String,
  ok: { type: Boolean, required: true },
  error: String,
  checkedAt: { type: Date, default: Date.now, required: true },
}, { versionKey: false });

domainCheckSchema.index({ websiteId: 1, checkedAt: -1 });
domainCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });

export const DomainCheck = model("DomainCheck", domainCheckSchema, "domainChecks");
