import { Schema, model, Types } from "mongoose";

const auditLogSchema = new Schema({
  actorId: { type: Types.ObjectId, ref: "User", index: true },
  workspaceId: { type: Types.ObjectId, ref: "Workspace" },
  action: { type: String, required: true },
  targetType: String,
  targetId: String,
  metadata: Schema.Types.Mixed,
  ip: String,
}, { timestamps: { createdAt: true, updatedAt: false } });

auditLogSchema.index({ workspaceId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export const AuditLog = model("AuditLog", auditLogSchema, "auditLogs");
