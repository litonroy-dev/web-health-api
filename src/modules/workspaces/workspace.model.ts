import { Schema, model, Types } from "mongoose";

const workspaceSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  ownerId: { type: Types.ObjectId, ref: "User", required: true, index: true },
  settings: { timezone: { type: String, default: "UTC" } },
  limits: { maxWebsites: { type: Number, default: 5 }, maxMembers: { type: Number, default: 5 }, maxMonitors: { type: Number, default: 10 } },
}, { timestamps: true });

workspaceSchema.index({ createdAt: -1 });

export const Workspace = model("Workspace", workspaceSchema, "workspaces");
