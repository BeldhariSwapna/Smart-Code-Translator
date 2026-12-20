import * as authService from "../services/auth.service.js";
import * as sessionService from "../services/session.service.js";
import User from "../models/User.model.js";
import {
  clearAuthCookies,
  getAccessTokenFromRequest,
  getRefreshTokenFromRequest,
  setAuthCookies,
  signAccessToken,
  verifyAccessToken,
} from "../utils/authTokens.js";
import logger from "../utils/logger.js";

// Mask emails in logs so we can correlate attempts without storing PII.
const maskEmail = (email) => {
  if (typeof email !== "string" || !email.includes("@")) return undefined;
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}***@${domain}`;
};

/**
 * Creates a refresh-token session and sets the httpOnly auth cookies.
 * The access token is also returned in the body so non-browser API clients
 * can use `Authorization: Bearer <token>`.
 */
const startSession = async (req, res, user) => {
  const { session, refreshToken } = await sessionService.createSession(user._id, req);
  const accessToken = signAccessToken(user, session._id);

  setAuthCookies(res, { accessToken, refreshToken });

  return { token: accessToken, user: authService.toPublicUser(user) };
};

export const registerUser = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { name, email, password } = req.body;
        const user = await authService.registerUser(name, email, password);
        const data = await startSession(req, res, user);
        log.info("User registered", { userId: String(user._id), method: "password" });
        return res.status(201).json({ success: true, data });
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
        const user = await authService.emailLogin(email, password);
        const data = await startSession(req, res, user);
        log.info("User logged in", { userId: String(user._id), method: "password" });
        return res.json({ success: true, data });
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
        const user = await authService.googleLogin(credential);
        const data = await startSession(req, res, user);
        log.info("User logged in", { userId: String(user._id), method: "google" });
        return res.json({ success: true, data });
    }
    catch (error) {
        next(error);
    }
};


/**
 * Rotates the refresh token and issues a new access token.
 * Reusing an already-rotated token revokes every session for that user.
 */
export const refreshSession = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const refreshToken = getRefreshTokenFromRequest(req);
        const result = await sessionService.rotateSession(refreshToken, req);

        if (result.status === "reuse") {
            clearAuthCookies(res);
            return res.status(401).json({
                success: false,
                code: "SESSION_REVOKED",
                message: "Session revoked for security reasons. Please log in again.",
            });
        }

        if (result.status !== "ok") {
            clearAuthCookies(res);
            return res.status(401).json({
                success: false,
                code: "INVALID_REFRESH_TOKEN",
                message: "Session expired. Please log in again.",
            });
        }

        const user = await User.findById(result.userId);
        if (!user) {
            clearAuthCookies(res);
            return res.status(401).json({
                success: false,
                message: "User not found. Please log in again.",
            });
        }

        const accessToken = signAccessToken(user, result.session._id);
        setAuthCookies(res, { accessToken, refreshToken: result.refreshToken });
        log.debug("Session refreshed", { userId: String(result.userId) });

        return res.json({
            success: true,
            data: {
                token: accessToken,
                user: authService.toPublicUser(user),
            },
        });
    }
    catch (error) {
        next(error);
    }
};


export const logout = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const refreshToken = getRefreshTokenFromRequest(req);
        const revoked = await sessionService.revokeByRefreshToken(refreshToken);

        // Also revoke the session referenced by a (possibly expired) access token.
        if (!revoked) {
            try {
                const accessToken = getAccessTokenFromRequest(req);
                if (accessToken) {
                    const decoded = verifyAccessToken(accessToken);
                    await sessionService.revokeBySessionId(decoded.sid, decoded.sub);
                }
            } catch {
                // Expired/invalid access token: nothing else to revoke.
            }
        }

        clearAuthCookies(res);
        log.info("User logged out", {
            userId: revoked?.userId ? String(revoked.userId) : undefined,
        });
        return res.json({
            success: true,
            data: { message: "Logged out successfully" },
        });
    }
    catch (error) {
        next(error);
    }
};


export const logoutAll = async (req, res, next) => {
    const log = req.log || logger;
    try {
        req.user.tokenVersion = (req.user.tokenVersion || 0) + 1;
        await req.user.save();
        await sessionService.revokeAllSessions(req.user._id);
        clearAuthCookies(res);
        log.info("All sessions revoked", { userId: String(req.user._id) });
        return res.json({
            success: true,
            data: { message: "Logged out from all devices" },
        });
    }
    catch (error) {
        next(error);
    }
};


export const getMe = async (req, res, next) => {
    try {
        const user = await authService.getUserProfile(req.user._id);
        return res.json({ success: true, data: user });
    }
    catch (error) {
        next(error);
    }
};


export const forgotPassword = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { email } = req.body;
        const result = await authService.requestPasswordReset(email);
        log.info("Password reset requested", {
            email: maskEmail(email),
            accountFound: result.sent,
            delivered: result.delivered,
        });
        // Generic response either way: no account enumeration.
        return res.json({
            success: true,
            data: { message: "If that email is registered, a reset link has been sent." },
        });
    }
    catch (error) {
        next(error);
    }
};


export const resetPassword = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const { token, password } = req.body;
        const user = await authService.resetPassword(token, password);
        clearAuthCookies(res);
        log.info("Password reset completed", { userId: String(user._id) });
        return res.json({
            success: true,
            data: { message: "Password updated. Please log in with your new password." },
        });
    }
    catch (error) {
        if (error.statusCode) {
            log.warn("Password reset rejected", { reason: error.message });
            return res.status(error.statusCode).json({
                success: false,
                message: error.message,
            });
        }
        next(error);
    }
};
