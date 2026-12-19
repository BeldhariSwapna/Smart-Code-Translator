import * as Sentry from "@sentry/node";
import { verifyToken } from "../utils/jwt.utils.js";
import User from "../models/User.model.js";
import logger from "../utils/logger.js";

const authenticate = async (req, res, next) => {
    const log = req.log || logger;
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            log.debug("Auth rejected: missing bearer token", { path: req.originalUrl });
            return res.status(401).json({
                success: false,
                message: "Please log in to access this route.",
            });
        }

        const token = authHeader.split(" ")[1];
        const decoded = verifyToken(token);
        const user = await User.findById(decoded.id);

        if (!user) {
            log.warn("Auth rejected: user not found for token", { path: req.originalUrl });
            return res.status(401).json({
                success: false,
                message: "User not found. Please log in again.",
            });
        }
        req.user = user;

        // Attach user to Sentry's scope so captured errors (scoped per request
        // by Sentry's request isolation) carry the user ID.
        if (Sentry.isInitialized()) {
            Sentry.getIsolationScope().setUser({ id: String(user._id) });
        }

        next();
    }
    catch (error) {
        log.debug("Auth rejected: invalid or expired token", {
            path: req.originalUrl,
            reason: error.message,
        });
        return res.status(401).json({
            success: false,
            message: "Invalid or expired token. Please log in again.",
        });
    }
};
export default authenticate;
