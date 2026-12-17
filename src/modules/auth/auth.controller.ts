import type { Request, RequestHandler, Response } from "express";
import { env } from "../../config/env.js";
import { ok } from "../../utils/response.js";
import { toPublicUser } from "../users/user.service.js";
import { findById } from "../users/user.service.js";
import { AppError } from "../../utils/response.js";
import * as auth from "./auth.service.js";
import { ACCESS_COOKIE } from "./auth.middleware.js";

const REFRESH_COOKIE = "refresh_token";
const base = { httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production" } as const;

const meta = (req: Request) => ({ userAgent: req.get("user-agent")?.slice(0, 300), ip: req.ip });

function setSession(res: Response, s: { accessToken: string; refreshToken: string }) {
  res.cookie(ACCESS_COOKIE, s.accessToken, { ...base, path: "/", maxAge: auth.ACCESS_TTL_SECONDS * 1000 });
  res.cookie(REFRESH_COOKIE, s.refreshToken, { ...base, path: `${env.API_PREFIX}/auth`, maxAge: auth.REFRESH_TTL_MS });
}
function clearSession(res: Response) {
  res.clearCookie(ACCESS_COOKIE, { ...base, path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: `${env.API_PREFIX}/auth` });
}

export const register: RequestHandler = async (req, res) => {
  ok(res, await auth.register(req.body), "Registered successfully. Please verify your email.", 201);
};

export const login: RequestHandler = async (req, res) => {
  const { user, ...tokens } = await auth.login(req.body, meta(req));
  setSession(res, tokens);
  ok(res, { user }, "Logged in successfully");
};

export const refresh: RequestHandler = async (req, res) => {
  setSession(res, await auth.refresh(req.cookies?.[REFRESH_COOKIE], meta(req)));
  ok(res, {}, "Session refreshed");
};

export const logout: RequestHandler = async (req, res) => {
  await auth.logout(req.cookies?.[REFRESH_COOKIE]);
  clearSession(res);
  ok(res, {}, "Logged out");
};

export const me: RequestHandler = async (req, res) => {
  const user = await findById(req.user!.id);
  if (!user) throw new AppError(401, "Authentication required");
  ok(res, { user: toPublicUser(user) });
};

export const changePassword: RequestHandler = async (req, res) => {
  setSession(res, await auth.changePassword(req.user!.id, req.body.currentPassword, req.body.newPassword, meta(req)));
  ok(res, {}, "Password changed");
};

export const verifyEmail: RequestHandler = async (req, res) => {
  await auth.verifyEmail(req.body.token);
  ok(res, {}, "Email verified");
};

export const forgotPassword: RequestHandler = async (req, res) => {
  await auth.forgotPassword(req.body.email);
  ok(res, {}, "If that email exists, a reset link has been sent");
};

export const resetPassword: RequestHandler = async (req, res) => {
  await auth.resetPassword(req.body.token, req.body.newPassword);
  clearSession(res);
  ok(res, {}, "Password reset successfully");
};
