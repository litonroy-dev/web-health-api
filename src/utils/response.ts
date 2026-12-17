import type { Response } from "express";

export const ok = (res: Response, data: unknown = {}, message = "OK", status = 200) =>
  res.status(status).json({ success: true, message, data });

export class AppError extends Error {
  constructor(public status: number, message: string, public errors: unknown[] = []) {
    super(message);
  }
}
