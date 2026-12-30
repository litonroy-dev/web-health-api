import { Schema, model, Types } from "mongoose";

const prefSchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", required: true, index: true },
  userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
  emailEnabled: { type: Boolean, default: true },
  telegramEnabled: { type: Boolean, default: false },
  telegramChatId: { type: String },
  telegramBotToken: { type: String, select: false }, // encrypted; never sent to clients
  telegramBotUsername: { type: String },
  events: {
    monitorDown: { type: Boolean, default: true },
    monitorRecovered: { type: Boolean, default: true },
    sslExpiring: { type: Boolean, default: true },
    domainExpiring: { type: Boolean, default: true },
    seoCompleted: { type: Boolean, default: false },
    criticalSeo: { type: Boolean, default: true },
    performanceDrop: { type: Boolean, default: false },
    incidentCreated: { type: Boolean, default: true },
    incidentAcknowledged: { type: Boolean, default: true },
    incidentResolved: { type: Boolean, default: true },
    securityAlert: { type: Boolean, default: true },
  },
  minSeverity: { type: String, enum: ["info","low","medium","high","critical"], default: "low" },
  cooldownMinutes: { type: Number, default: 30, min: 0, max: 1440 },
}, { timestamps: true });
prefSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
export const NotificationPreference = model("NotificationPreference", prefSchema, "notificationPreferences");

const deliverySchema = new Schema({
  workspaceId: { type: Types.ObjectId, ref: "Workspace", index: true },
  userId: { type: Types.ObjectId, ref: "User", index: true },
  channel: { type: String, enum: ["email","telegram"], required: true },
  event: { type: String, required: true },
  target: { type: String, required: true }, // email/chat id
  subject: { type: String },
  body: { type: String, required: true },
  status: { type: String, enum: ["queued","sent","failed","skipped"], default: "queued" },
  error: String,
  dedupeKey: { type: String, index: true },
  attempts: { type: Number, default: 0 },
  sentAt: Date,
}, { timestamps: true });
deliverySchema.index({ createdAt: -1 });
export const NotificationDelivery = model("NotificationDelivery", deliverySchema, "notificationDeliveries");
