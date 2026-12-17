import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { AppError } from "../../utils/response.js";
import { authenticate } from "./auth.service.js";

export const ACCESS_COOKIE = "access_token";

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : req.cookies?.[ACCESS_COOKIE];
  if (!token) throw new AppError(401, "Authentication required");
  const user = await authenticate(token);
  req.user = { id: user.id, email: user.email, systemRole: user.systemRole ?? "user" };
  next();
};

export const requireSystemRole = (...roles: Array<"super_admin">): RequestHandler => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.systemRole as "super_admin")) throw new AppError(403, "Forbidden");
  next();
};

/** CSRF defence for cookie auth: unsafe methods must come from an allowed Origin (when one is sent). */
export const originCheck: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && ![env.FRONTEND_URL, env.ADMIN_URL].includes(origin)) throw new AppError(403, "Origin not allowed");
  next();
};
