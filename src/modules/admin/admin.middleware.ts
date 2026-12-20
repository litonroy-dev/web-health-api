import type { Request, Response, NextFunction, RequestHandler } from "express";
import { AppError } from "../../utils/response.js";

export const requireSuperAdmin: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (req.user?.systemRole !== "super_admin") throw new AppError(403, "Super admin access required");
  next();
};
