import * as authService from "../services/auth.service.js";
import logger from "../utils/logger.js";

// Mask emails in logs so we can correlate attempts without storing PII.
const maskEmail = (email) => {
  if (typeof email !== "string" || !email.includes("@")) return undefined;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}***@${domain}`;
};

export const registerUser = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { name, email, password } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({
                success: false,
                message: "Name, email, and password are required.",
            });
        }
        if (password.length < 6) {
            return res.status(400).json({
                success: false,
                message: "Password must be at least 6 characters.",
            });
        }
        const result = await authService.registerUser(name, email, password);
        log.info("User registered", { userId: result.user.id, method: "password" });
        return res.status(201).json({
            success: true,
            data: result,
        });
    }
    catch (error) {
        if (error.statusCode) {
            log.warn("Registration rejected", {
                reason: error.message,
                email: maskEmail(req.body?.email),
                ip: req.ip,
            });
            return res.status(error.statusCode).json({
                success: false,
                message: error.message,
            });
        }
        next(error);
    }
};


export const loginUser = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required",
            });
        }
        const result = await authService.emailLogin(email, password);
        log.info("User logged in", { userId: result.user.id, method: "password" });
        return res.json({
            success: true,
            data: result,
        });
    }
    catch (error) {
        if (error.statusCode) {
            log.warn("Login failed", {
                reason: error.message,
                email: maskEmail(req.body?.email),
                ip: req.ip,
            });
            return res.status(error.statusCode).json({
                success: false,
                message: error.message,
            });
        }
        next(error);
    }
};


export const googleAuth = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { credential } = req.body;
        if (!credential) {
            return res.status(400).json({
                success: false,
                message: "Google credential is required.",
            });
        }
        const result = await authService.googleLogin(credential);
        log.info("User logged in", { userId: result.user.id, method: "google" });
        return res.json({
            success: true,
            data: result,
        });
    }
    catch (error) {
        next(error);
    }
};


export const getMe = async (req, res, next) => {
    try {
        const user = await authService.getUserProfile(req.user._id);
        return res.json({
            success: true,
            data: user,
        });
    }
    catch (error) {
        next(error);
    }
};


export const logout = async (req, res, next) => {
    const log = req.log || logger;
    try {
        log.info("User logged out", { userId: req.user?._id ? String(req.user._id) : undefined });
        return res.json({
            success: true,
            data: { message: "Logged out successfully" },
        });
    }
    catch (error) {
        next(error);
    }
}
