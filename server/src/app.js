import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import * as Sentry from "@sentry/node";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import routes from "./routes/index.js";
import systemRoutes from "./routes/system.routes.js";
import {
    errorHandler,
    notFoundHandler,
} from "./middleware/error.middleware.js";
import { apiLimiter } from "./middleware/rateLimit.middleware.js";
import { requestContext, accessLogger } from "./middleware/observability.middleware.js";
import { verifyOrigin } from "./middleware/origin.middleware.js";
import logger from "./utils/logger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const isProduction = process.env.NODE_ENV === "production";

// Behind Render/Vercel/other proxies, trust the forwarding headers so
// req.ip and rate limiting identify the real client (not the proxy).
// Set TRUST_PROXY=0 when running directly without a proxy.
const trustProxy = process.env.TRUST_PROXY ?? (isProduction ? "1" : "0");
const trustProxyValue = /^\d+$/.test(String(trustProxy)) ? Number(trustProxy) : trustProxy;
app.set("trust proxy", trustProxyValue);

// Security headers (allow Monaco Editor CDN for code editor)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "unpkg.com", "cdn.jsdelivr.net"],
      workerSrc: ["'self'", "blob:", "unpkg.com", "cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'", "unpkg.com", "cdn.jsdelivr.net"],
      imgSrc: ["'self'", "data:", "blob:", "*.googleusercontent.com", "*.gstatic.com"],
      connectSrc: ["'self'", "unpkg.com", "cdn.jsdelivr.net"],
      fontSrc: ["'self'", "data:", "unpkg.com"],
    },
  },
}));

// Correlation ID (req.id, req.log, X-Request-Id) for every request.
app.use(requestContext);

// Structured access log + request metrics for every request.
app.use(accessLogger);

// Compress responses
app.use(compression());

// Allow the React frontend (cookie-authenticated, so credentials enabled)
app.use(cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
    exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy", "Retry-After"],
}));

// Parse cookies (httpOnly access/refresh tokens)
app.use(cookieParser());

// Convert incoming JSON requests to JavaScript objects
app.use(express.json({ limit: "1mb" }));

// CSRF defence for cookie-authenticated state-changing requests
app.use("/api", verifyOrigin);

// Global rate limit (health/metrics probes are excluded inside apiLimiter)
app.use("/api", apiLimiter);

// Health check + monitoring metrics (public-safe: see system.routes.js)
app.use("/api", systemRoutes);

// Mount all API routes under /api
app.use("/api", routes);

// Serve frontend in production (only if client/dist exists — e.g., single-server deploy)
if (isProduction && fs.existsSync(path.resolve(__dirname, "../../client/dist"))) {
  const clientDist = path.resolve(__dirname, "../../client/dist");
  app.use(express.static(clientDist));
  app.get("/{*path}", (req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

// Capture 5xx errors in Sentry (must be after routes/controllers and before
// the app's own error handler; it re-throws via next(err) so the handler below
// still formats the response).
if (Sentry.isInitialized()) {
  Sentry.setupExpressErrorHandler(app);
}

// Handle errors
app.use(notFoundHandler);
app.use(errorHandler);

logger.debug("Express app configured", {
  trustProxy: trustProxyValue,
  sentry: Sentry.isInitialized(),
  environment: process.env.NODE_ENV || "development",
});

export default app;
