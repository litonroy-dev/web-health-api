import { Schema, model, Types } from "mongoose";

const refreshTokenSchema = new Schema({
  userId: { type: Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date },
  userAgent: String,
  ip: String,
}, { timestamps: true });

// TTL: Mongo removes expired sessions automatically
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = model("RefreshToken", refreshTokenSchema, "refreshTokens");
