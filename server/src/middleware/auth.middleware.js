import * as Sentry from "@sentry/node";
import User from "../models/User.model.js";
import logger from "../utils/logger.js";
import { getAccessTokenFromRequest, verifyAccessToken } from "../utils/authTokens.js";
import { isSessionActive } from "../services/session.service.js";

const unauthorized = (res, message) =>
  res.status(401).json({ success: false, message, code: "UNAUTHORIZED" });

/**
 * Authenticates via the httpOnly access-token cookie (browser) or a
 * `Bearer` token (API clients). Verifies the token signature, that the
 * session has not been revoked, and that the user's token version still
 * matches (so "log out everywhere" and password resets take effect at once).
 */
const authenticate = async (req, res, next) => {
  const log = req.log || logger;
  try {
    const token = getAccessTokenFromRequest(req);
    if (!token) {
      log.debug("Auth rejected: no token", { path: req.originalUrl });
      return unauthorized(res, "Please log in to access this route.");
    }

    const decoded = verifyAccessToken(token);

    if (!decoded.sid || !decoded.sub) {
      return unauthorized(res, "Invalid or expired token. Please log in again.");
    }

    const sessionActive = await isSessionActive(decoded.sid, decoded.sub);
    if (!sessionActive) {
      log.warn("Auth rejected: session revoked or expired", {
        path: req.originalUrl,
        sessionId: decoded.sid,
        userId: decoded.sub,
      });
      return unauthorized(res, "Session expired. Please log in again.");
    }

    const user = await User.findById(decoded.sub);
    if (!user || (user.tokenVersion || 0) !== (decoded.ver || 0)) {
      log.warn("Auth rejected: user missing or token version mismatch", {
        path: req.originalUrl,
        userId: decoded.sub,
      });
      return unauthorized(res, "Invalid or expired token. Please log in again.");
    }

    req.user = user;
    req.auth = { sessionId: decoded.sid };

    if (Sentry.isInitialized()) {
      Sentry.getIsolationScope().setUser({ id: String(user._id) });
    }

    next();
  } catch (error) {
    log.debug("Auth rejected: invalid token", {
      path: req.originalUrl,
      reason: error.message,
    });
    return unauthorized(res, "Invalid or expired token. Please log in again.");
  }
};

export default authenticate;
