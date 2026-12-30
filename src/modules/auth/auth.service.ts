import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import { AppError } from "../../utils/response.js";
import { randomToken, sha256 } from "../../utils/crypto.js";
import { User } from "../users/user.model.js";
import { toPublicUser } from "../users/user.service.js";
import { RefreshToken } from "./refreshToken.model.js";
import { createWorkspace } from "../workspaces/workspace.service.js";
import { recordAudit } from "../audit-logs/audit.service.js";
import { sendEmail } from "../notifications/notification.sender.js";

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const BCRYPT_COST = 12;
// Used to keep login timing similar when the email doesn't exist
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_COST);

interface Meta { userAgent?: string; ip?: string }

const signAccess = (user: { id: string; email: string; systemRole?: string | null }) =>
  jwt.sign({ email: user.email, role: user.systemRole }, env.JWT_ACCESS_SECRET, {
    subject: user.id, expiresIn: ACCESS_TTL_SECONDS,
  });

async function issueSession(user: { id: string; email: string; systemRole?: string | null }, meta: Meta) {
  const refreshToken = randomToken(48);
  await RefreshToken.create({
    userId: user.id,
    tokenHash: sha256(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    ...meta,
  });
  return { accessToken: signAccess(user), refreshToken };
}

const revokeAll = (userId: string) =>
  RefreshToken.updateMany({ userId, revokedAt: { $exists: false } }, { revokedAt: new Date() });

async function createVerificationToken(userId: string, email: string) {
  const token = randomToken();
  await User.updateOne({ _id: userId }, {
    emailVerificationTokenHash: sha256(token),
    emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600_000),
  });
  const link = `${env.FRONTEND_URL}/verify-email?token=${encodeURIComponent(token)}`;
  if (!env.SEND_VERIFICATION_EMAIL) {
    logger.info({ email }, "Verification email disabled (SEND_VERIFICATION_EMAIL=false)");
  } else try {
    await sendEmail(email, "Verify your email", `Verify your email: ${link}\n\nToken: ${token}`);
  } catch (err) {
    // The account already exists; a mail outage must not turn registration into a 500.
    logger.error({ err, email }, "Failed to send verification email");
  }
  if (env.NODE_ENV !== "production") logger.info({ email, token }, "Email verification token (dev only)");
}

export async function register(input: { name: string; email: string; password: string }) {
  if (await User.exists({ email: input.email })) throw new AppError(409, "Email already registered");
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  const user = await User.create({ name: input.name, email: input.email, passwordHash });
  await createWorkspace(user, `${user.name}'s Workspace`);
  await createVerificationToken(user.id, user.email);
  await recordAudit({ actorId: user.id, action: "auth.registered" });
  return { ...toPublicUser(user), verificationEmailSent: env.SEND_VERIFICATION_EMAIL };
}

export async function login(input: { email: string; password: string }, meta: Meta) {
  const user = await User.findOne({ email: input.email }).select("+passwordHash");
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) throw new AppError(401, "Invalid email or password");
  if (user.status !== "active") throw new AppError(403, "Account is suspended");
  user.lastLoginAt = new Date();
  await user.save();
  await recordAudit({ actorId: user.id, action: "auth.login", ip: meta.ip });
  return { user: toPublicUser(user), ...(await issueSession(user, meta)) };
}

/** Rotates the refresh token. Reuse of a revoked token revokes every session of that user. */
export async function refresh(rawToken: string | undefined, meta: Meta) {
  if (!rawToken) throw new AppError(401, "Missing refresh token");
  const stored = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });
  if (!stored || stored.expiresAt < new Date()) throw new AppError(401, "Invalid refresh token");
  if (stored.revokedAt) {
    await revokeAll(String(stored.userId));
    throw new AppError(401, "Refresh token reuse detected");
  }
  const user = await User.findById(stored.userId);
  if (!user || user.status !== "active") throw new AppError(401, "Invalid refresh token");
  stored.revokedAt = new Date();
  await stored.save();
  return issueSession(user, meta);
}

export async function logout(rawToken: string | undefined) {
  if (!rawToken) return;
  await RefreshToken.updateOne({ tokenHash: sha256(rawToken), revokedAt: { $exists: false } }, { revokedAt: new Date() });
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string, meta: Meta) {
  const user = await User.findById(userId).select("+passwordHash");
  if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError(400, "Current password is incorrect");
  }
  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  user.passwordChangedAt = new Date();
  await user.save();
  await revokeAll(userId);
  await recordAudit({ actorId: userId, action: "auth.password_changed", ip: meta.ip });
  return issueSession(user, meta);
}

export async function verifyEmail(token: string) {
  const user = await User.findOne({
    emailVerificationTokenHash: sha256(token),
    emailVerificationExpiresAt: { $gt: new Date() },
  });
  if (!user) throw new AppError(400, "Invalid or expired verification token");
  user.emailVerified = true;
  user.set({ emailVerificationTokenHash: undefined, emailVerificationExpiresAt: undefined });
  await user.save();
}

export async function forgotPassword(email: string) {
  const user = await User.findOne({ email });
  if (!user) return; // never reveal whether the email exists
  const token = randomToken();
  user.set({
    passwordResetTokenHash: sha256(token),
    passwordResetExpiresAt: new Date(Date.now() + 3600_000),
  });
  await user.save();
  const link = `${env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(token)}`;
  // Not awaited: a mail error or delay must not tell the caller that this email has an account.
  void sendEmail(email, "Reset your password", `Reset your password: ${link}\n\nToken: ${token}`)
    .catch((err) => logger.error({ err, email }, "Failed to send password reset email"));
  if (env.NODE_ENV !== "production") logger.info({ email, token }, "Password reset token (dev only)");
}

export async function resetPassword(token: string, newPassword: string) {
  const user = await User.findOne({
    passwordResetTokenHash: sha256(token),
    passwordResetExpiresAt: { $gt: new Date() },
  });
  if (!user) throw new AppError(400, "Invalid or expired reset token");
  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  user.passwordChangedAt = new Date();
  user.set({ passwordResetTokenHash: undefined, passwordResetExpiresAt: undefined });
  await user.save();
  await revokeAll(String(user._id));
}

/** Verifies an access token and loads the current user (blocks suspended users / tokens older than a password change). */
export async function authenticate(accessToken: string) {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(accessToken, env.JWT_ACCESS_SECRET) as jwt.JwtPayload;
  } catch {
    throw new AppError(401, "Invalid or expired token");
  }
  const user = await User.findById(payload.sub);
  if (!user || user.status !== "active") throw new AppError(401, "Invalid or expired token");
  if (user.passwordChangedAt && (payload.iat ?? 0) * 1000 < user.passwordChangedAt.getTime() - 1000) {
    throw new AppError(401, "Invalid or expired token");
  }
  return user;
}
