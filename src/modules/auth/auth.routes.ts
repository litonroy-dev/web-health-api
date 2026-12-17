import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { env } from "../../config/env.js";
import { validate } from "../../middlewares/validate.js";
import { requireAuth } from "./auth.middleware.js";
import * as c from "./auth.controller.js";
import * as v from "./auth.validation.js";

const strictLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  skip: () => env.NODE_ENV === "test",
  message: { success: false, message: "Too many attempts, try again later", errors: [] },
});

export const authRouter = Router();
authRouter.post("/register", strictLimit, validate({ body: v.registerSchema }), c.register);
authRouter.post("/login", strictLimit, validate({ body: v.loginSchema }), c.login);
authRouter.post("/refresh", c.refresh);
authRouter.post("/logout", c.logout);
authRouter.get("/me", requireAuth, c.me);
authRouter.post("/change-password", requireAuth, validate({ body: v.changePasswordSchema }), c.changePassword);
authRouter.post("/verify-email", validate({ body: v.tokenSchema }), c.verifyEmail);
authRouter.post("/forgot-password", strictLimit, validate({ body: v.forgotPasswordSchema }), c.forgotPassword);
authRouter.post("/reset-password", strictLimit, validate({ body: v.resetPasswordSchema }), c.resetPassword);
