import { Schema, model, Types } from "mongoose";
import { env } from "../../config/env.js";

const dnsCheckSchema = new Schema({
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  host: { type: String, required: true },
  ok: { type: Boolean, required: true },
  addresses: [String],
  error: String,
  checkedAt: { type: Date, default: Date.now, required: true },
}, { versionKey: false });

dnsCheckSchema.index({ websiteId: 1, checkedAt: -1 });
dnsCheckSchema.index({ checkedAt: 1 }, { expireAfterSeconds: env.CHECK_RETENTION_DAYS * 86400 });

export const DnsCheck = model("DnsCheck", dnsCheckSchema, "dnsChecks");
