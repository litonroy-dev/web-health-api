import type { RequestHandler } from "express";
import type { ZodType } from "zod";

interface Schemas { body?: ZodType; query?: ZodType; params?: ZodType }

/**
 * Validates request parts with Zod. Parsed body replaces req.body;
 * parsed query/params are placed on res.locals (req.query is read-only in Express 5).
 */
export const validate = (schemas: Schemas): RequestHandler => (req, res, next) => {
  if (schemas.body) req.body = schemas.body.parse(req.body ?? {});
  if (schemas.query) res.locals.query = schemas.query.parse(req.query);
  if (schemas.params) res.locals.params = schemas.params.parse(req.params);
  next();
};
