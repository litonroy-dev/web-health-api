import { Router } from "express";
import mongoose from "mongoose";
import { redis } from "../config/redis.js";
import { authRouter } from "../modules/auth/auth.routes.js";
import { workspaceRouter } from "../modules/workspaces/workspace.routes.js";
import { websiteRouter } from "../modules/websites/website.routes.js";
import { monitorRouter } from "../modules/monitors/monitor.routes.js";
import { incidentRouter } from "../modules/incidents/incident.routes.js";
import { seoRouter } from "../modules/seo/seo.routes.js";
import { performanceRouter } from "../modules/performance/performance.routes.js";
import { securityRouter } from "../modules/security/security.routes.js";
import { notificationRouter } from "../modules/notifications/notification.routes.js";
import { aiRouter } from "../modules/ai/ai.routes.js";
import { adminRouter } from "../modules/admin/admin.routes.js";
import { reportRouter } from "../modules/reports/report.routes.js";

export const router = Router();
router.use("/auth", authRouter);
router.use("/workspaces", workspaceRouter);
router.use("/websites", websiteRouter);
router.use("/monitors", monitorRouter);
router.use("/incidents", incidentRouter);
router.use("/seo", seoRouter);
router.use("/performance", performanceRouter);
router.use("/security", securityRouter);
router.use("/notifications", notificationRouter);
router.use("/ai", aiRouter);
router.use("/admin", adminRouter);
router.use("/reports", reportRouter);

router.get("/health", async (_req, res) => {
  const redisOk = redis.status === "ready";
  const mongoOk = mongoose.connection.readyState === 1;
  const data = { mongo: mongoOk ? "up" : "down", redis: redisOk ? "up" : "down" };
  res.status(mongoOk && redisOk ? 200 : 503).json({ success: mongoOk && redisOk, message: "Health", data });
});
