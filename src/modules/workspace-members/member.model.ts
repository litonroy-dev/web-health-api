import { Schema, model, Types } from "mongoose";

const memberSchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true },
  userId: { type: Types.ObjectId, ref: "User" },
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ["owner", "admin", "member", "viewer"], required: true },
  status: { type: String, enum: ["active", "invited"], required: true },
  invitedBy: { type: Types.ObjectId, ref: "User" },
  inviteTokenHash: { type: String, select: false },
  inviteExpiresAt: { type: Date },
}, { timestamps: true });

memberSchema.index({ workspaceId: 1, email: 1 }, { unique: true });
memberSchema.index({ userId: 1, status: 1 });
memberSchema.index({ inviteTokenHash: 1 }, { sparse: true });

export const WorkspaceMember = model("WorkspaceMember", memberSchema, "workspaceMembers");
