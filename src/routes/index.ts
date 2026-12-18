import { Router } from "express";
import mongoose from "mongoose";
import { redis } from "../config/redis.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { workspaceRouter } from "../modules/workspaces/workspace.routes.js";
import { websiteRouter } from "../modules/websites/website.routes.js";
import { monitorRouter } from "../modules/monitors/monitor.routes.js";
import { incidentRouter } from "../modules/incidents/incident.routes.js";
import { seoRouter } from "../modules/seo/seo.routes.js";

export const router = Router();
router.use("/auth", authRouter);
router.use("/workspaces", workspaceRouter);
router.use("/websites", websiteRouter);
router.use("/monitors", monitorRouter);
router.use("/incidents", incidentRouter);
router.use("/seo", seoRouter);

router.get("/health", async (_req, res) => {
  const redisOk = redis.status === "ready";
  const mongoOk = mongoose.connection.readyState === 1;
  const data = { mongo: mongoOk ? "up" : "down", redis: redisOk ? "up" : "down" };
  res.status(mongoOk && redisOk ? 200 : 503).json({ success: mongoOk && redisOk, message: "Health", data });
});
