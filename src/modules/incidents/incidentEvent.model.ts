import { Schema, model, Types } from "mongoose";

export type IncidentEventType = "detected" | "updated" | "acknowledged" | "resolved" | "note";

const incidentEventSchema = new Schema(
  {
    incidentId: { type: Types.ObjectId, ref: "Incident", required: true, index: true },
    workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true },
    type: {
      type: String,
      enum: ["detected", "updated", "acknowledged", "resolved", "note"],
      required: true,
    },
    message: { type: String, required: true },
    actorId: { type: Types.ObjectId, ref: "User" },
    meta: { type: Schema.Types.Mixed },
    at: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

incidentEventSchema.index({ incidentId: 1, at: -1 });

export const IncidentEvent = model("IncidentEvent", incidentEventSchema, "incidentEvents");
