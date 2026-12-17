import { Schema, model, Types, type HydratedDocument, type InferSchemaType } from "mongoose";

const monitorSchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  type: { type: String, enum: ["http", "keyword", "api"], default: "http" },
  url: { type: String, required: true },
  method: { type: String, enum: ["GET", "HEAD"], default: "GET" },
  expectedStatus: { min: { type: Number, default: 200 }, max: { type: Number, default: 399 } },
  keyword: { text: { type: String, maxlength: 200 }, shouldExist: { type: Boolean, default: true } },
  intervalMinutes: { type: Number, default: 5, min: 1, max: 1440 },
  timeoutSeconds: { type: Number, default: 10, min: 1, max: 60 },
  retries: { type: Number, default: 2, min: 0, max: 5 },          // immediate re-tries inside one check run
  failureThreshold: { type: Number, default: 1, min: 1, max: 10 }, // consecutive failed runs before "down"
  enabled: { type: Boolean, default: true },
  // live state, maintained by the uptime worker
  status: { type: String, enum: ["unknown", "up", "down"], default: "unknown" },
  consecutiveFailures: { type: Number, default: 0 },
  lastCheckedAt: Date,
  lastStatusChangeAt: Date,
  createdBy: { type: Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });

monitorSchema.index({ workspaceId: 1, createdAt: -1 });
monitorSchema.index({ websiteId: 1 });
monitorSchema.index({ enabled: 1 });

export const Monitor = model("Monitor", monitorSchema, "monitors");

export type MonitorDoc = HydratedDocument<InferSchemaType<typeof monitorSchema>>;

