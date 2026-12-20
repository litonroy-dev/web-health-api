import { Schema, model, Types } from "mongoose";
const schema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", index: true },
  type: { type: String, enum: ["incident_rca","seo_suggestions","error_pattern","chat","fix_verification"], required: true },
  promptContext: { type: Schema.Types.Mixed },
  response: { type: Schema.Types.Mixed },
  status: { type: String, enum: ["queued","completed","failed"], default: "queued" },
  error: String,
  requestedBy: { type: Types.ObjectId, ref: "User" },
}, { timestamps: true });
schema.index({ createdAt: -1 });
export const AiAnalysis = model("AiAnalysis", schema, "aiAnalyses");
