import { Schema, model, type InferSchemaType } from "mongoose";

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  systemRole: { type: String, enum: ["user", "super_admin"], default: "user" },
  status: { type: String, enum: ["active", "suspended"], default: "active" },
  emailVerified: { type: Boolean, default: false },
  emailVerificationTokenHash: { type: String, select: false },
  emailVerificationExpiresAt: { type: Date, select: false },
  passwordResetTokenHash: { type: String, select: false },
  passwordResetExpiresAt: { type: Date, select: false },
  passwordChangedAt: { type: Date },
  lastLoginAt: { type: Date },
}, { timestamps: true });

userSchema.index({ status: 1, createdAt: -1 });

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User = model("User", userSchema, "users");
