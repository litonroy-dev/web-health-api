import { Router } from "express";
import mongoose from "mongoose";
import { redis } from "../config/redis.js";
import { authRouter } from "../modules/auth/auth.routes.js";

export const router = Router();
router.use("/auth", authRouter);

router.get("/health", async (_req, res) => {
  const redisOk = redis.status === "ready";
  const mongoOk = mongoose.connection.readyState === 1;
  const data = { mongo: mongoOk ? "up" : "down", redis: redisOk ? "up" : "down" };
  res.status(mongoOk && redisOk ? 200 : 503).json({ success: mongoOk && redisOk, message: "Health", data });
});
