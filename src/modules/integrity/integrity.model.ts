import { Schema, model, Types } from "mongoose";

const schema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  websiteId: { type: Types.ObjectId, ref: "Website", required: true, unique: true },
  status: { type: String, enum: ["ok", "alert"], default: "ok", required: true },
  baseline: { type: Schema.Types.Mixed }, // approved snapshot
  current: { type: Schema.Types.Mixed },  // latest snapshot
  dnsBaseline: { type: Schema.Types.Mixed },
  dnsCurrent: { type: Schema.Types.Mixed },
  inner: { type: Schema.Types.Mixed },    // snapshots of inner pages from the last full check
  deepCheckedAt: Date,
  findings: [{ _id: false, type: { type: String, required: true }, message: { type: String, required: true } }],
  alertedSignature: String, // so the same findings are announced once
  baselineAt: Date,
  checkedAt: Date,
}, { timestamps: true });

export const SiteIntegrity = model("SiteIntegrity", schema, "siteIntegrity");
