import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/response.js";
import { logger } from "../utils/logger.js";
import { env } from "../config/env.js";

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ success: false, message: "Route not found", errors: [] });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    return void res.status(400).json({ success: false, message: "Validation failed", errors: err.issues });
  }
  if (err instanceof AppError) {
    return void res.status(err.status).json({ success: false, message: err.message, errors: err.errors });
  }
  logger.error({ err }, "Unhandled error");
  res.status(500).json({
    success: false,
    message: "Internal server error",
    errors: env.NODE_ENV === "production" ? [] : [String(err?.message ?? err)],
  });
};
