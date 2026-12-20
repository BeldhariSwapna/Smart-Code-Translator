import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { getMetrics, renderPrometheusMetrics } from "../utils/metrics.js";

const router = Router();

const MONGO_STATES = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

/**
 * GET /api/health
 * Liveness + readiness probe. Returns 200 when the process can serve
 * traffic and MongoDB is connected, 503 otherwise.
 */
router.get("/health", (req, res) => {
  const dbState = MONGO_STATES[mongoose.connection.readyState] || "unknown";
  const healthy = mongoose.connection.readyState === 1;

  res.status(healthy ? 200 : 503).json({
    success: healthy,
    data: {
      status: healthy ? "ok" : "degraded",
      db: dbState,
      uptimeSeconds: Math.round(process.uptime()),
      environment: process.env.NODE_ENV || "development",
      timestamp: new Date().toISOString(),
    },
  });
});

const safeCompare = (a, b) => {
  const bufferA = Buffer.from(String(a));
  const bufferB = Buffer.from(String(b));
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
};

/**
 * GET /api/metrics
 * In-process monitoring snapshot (request volume, status codes, latency,
 * 5xx count, rate-limit rejections, AI call stats, memory).
 *
 * Access control:
 *  - If METRICS_TOKEN is set, callers must send it as `Authorization: Bearer <token>`
 *    or `X-Metrics-Token: <token>`.
 *  - Without METRICS_TOKEN the endpoint is only exposed outside production.
 */
router.get("/metrics", (req, res) => {
  const token = process.env.METRICS_TOKEN;

  if (token) {
    const headerToken = req.get("x-metrics-token");
    const bearer = (req.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const provided = headerToken || bearer;
    if (!provided || !safeCompare(provided, token)) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: invalid or missing metrics token.",
        requestId: req.id,
      });
    }
  } else if (process.env.NODE_ENV === "production") {
    // Fail closed in production when no token is configured.
    return res.status(404).json({ success: false, message: "Not found." });
  }

  if (req.query.format === "prometheus") {
    return res
      .type("text/plain; version=0.0.4; charset=utf-8")
      .send(renderPrometheusMetrics());
  }

  return res.json({ success: true, data: getMetrics() });
});

export default router;
