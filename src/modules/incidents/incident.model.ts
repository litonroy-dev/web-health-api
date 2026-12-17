import { Schema, model, Types } from "mongoose";

export type IncidentStatus = "open" | "investigating" | "acknowledged" | "resolved";

const incidentSchema = new Schema(
  {
    workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
    websiteId: { type: Types.ObjectId, ref: "Website", required: true, index: true },
    monitorId: { type: Types.ObjectId, ref: "Monitor", required: true },
    status: {
      type: String,
      enum: ["open", "investigating", "acknowledged", "resolved"],
      default: "open",
      required: true,
    },
    title: { type: String, required: true },
    startedAt: { type: Date, default: Date.now, required: true },
    acknowledgedAt: { type: Date },
    acknowledgedBy: { type: Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
    durationSeconds: { type: Number },
    lastErrorMessage: { type: String },
    detectedCheckId: { type: Types.ObjectId, ref: "UptimeCheck" },
    resolvedCheckId: { type: Types.ObjectId, ref: "UptimeCheck" },
  },
  { timestamps: true, versionKey: false },
);

incidentSchema.index({ monitorId: 1, status: 1, startedAt: -1 });
incidentSchema.index({ workspaceId: 1, createdAt: -1 });
incidentSchema.index(
  { monitorId: 1 },
  { name: "one-active-incident-per-monitor", unique: true, partialFilterExpression: { status: { $in: ["open", "investigating", "acknowledged"] } } },
);

export const Incident = model("Incident", incidentSchema, "incidents");
