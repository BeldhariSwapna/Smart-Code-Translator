import { Router } from "express";
import {
    registerUser,
    loginUser,
    googleAuth,
    refreshSession,
    logout,
    logoutAll,
    getMe,
    forgotPassword,
    resetPassword,
} from "../controllers/auth.controller.js";
import authenticate from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { authLimiter, refreshLimiter } from "../middleware/rateLimit.middleware.js";
import {
    registerSchema,
    loginSchema,
    googleSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
} from "../validation/schemas.js";

const router = Router();

// Public routes (no auth needed, but rate-limited against brute force)
router.post("/register", authLimiter, validate({ body: registerSchema }), registerUser);
router.post("/login", authLimiter, validate({ body: loginSchema }), loginUser);
router.post("/google", authLimiter, validate({ body: googleSchema }), googleAuth);

// Session lifecycle
router.post("/refresh", refreshLimiter, refreshSession);
router.post("/logout", logout);

// Password reset
router.post("/forgot-password", authLimiter, validate({ body: forgotPasswordSchema }), forgotPassword);
router.post("/reset-password", authLimiter, validate({ body: resetPasswordSchema }), resetPassword);

// Protected routes
router.get("/me", authenticate, getMe);
router.post("/logout-all", authenticate, logoutAll);

export default router;
