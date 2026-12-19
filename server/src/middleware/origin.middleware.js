import logger from "../utils/logger.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const allowedOrigins = () =>
  (process.env.CLIENT_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

/**
 * CSRF defence for cookie-based auth.
 *
 * Cookies are sent cross-site (SameSite=None) because the frontend and API
 * live on different domains. Browsers always attach an Origin header to
 * cross-origin state-changing requests, so we reject unsafe methods whose
 * Origin is not the configured frontend (or the API itself).
 *
 * Requests without an Origin header (server-to-server API clients using
 * Bearer tokens) are allowed and cannot ride on browser cookies.
 */
export const verifyOrigin = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.get("origin");
  if (!origin) return next();

  const sameOrigin = `${req.protocol}://${req.get("host")}`;
  if (origin === sameOrigin || allowedOrigins().includes(origin)) return next();

  (req.log || logger).warn("Blocked cross-origin state-changing request", {
    origin,
    method: req.method,
    path: req.originalUrl,
    ip: req.ip,
  });

  return res.status(403).json({
    success: false,
    code: "ORIGIN_NOT_ALLOWED",
    message: "Request origin is not allowed.",
    requestId: req.id,
  });
};

export default verifyOrigin;
