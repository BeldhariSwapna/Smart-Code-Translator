import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { createClient } from "redis";
import logger from "../utils/logger.js";
import { recordRateLimit } from "../utils/metrics.js";

const positiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/**
 * Optional shared store. On a single instance the default in-memory store is
 * correct; when REDIS_URL is set (or RATE_LIMIT_STORE=redis) counters are
 * shared across instances so limits hold when scaling horizontally.
 */
const redisEnabled = () =>
  process.env.RATE_LIMIT_STORE !== "memory" &&
  (process.env.RATE_LIMIT_STORE === "redis" || Boolean(process.env.REDIS_URL));

let redisClient = null;

const getRedisClient = () => {
  if (!redisEnabled()) return null;
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL });
    redisClient.on("error", (error) => {
      logger.error("Redis client error", { error: error.message });
    });
    redisClient
      .connect()
      .then(() => logger.info("Redis connected - using shared rate-limit store"))
      .catch((error) => {
        logger.error("Redis connection failed - falling back to in-memory limits", {
          error: error.message,
        });
      });
  }
  return redisClient;
};

const createStore = (name) => {
  const client = getRedisClient();
  if (!client) return undefined;

  return new RedisStore({
    prefix: `ratelimit:${name}:`,
    sendCommand: (...args) => client.sendCommand(args),
  });
};

export const closeRateLimitStore = async () => {
  if (redisClient?.isOpen) {
    await redisClient.quit().catch(() => {});
  }
};

/**
 * Key requests by authenticated user when available, otherwise by IP.
 * Uses express-rate-limit's IPv6-safe helper so one IPv6 client can't
 * rotate addresses to bypass the limit.
 */
const userOrIpKey = (req) => {
  if (req.user?._id) return `user:${req.user._id}`;
  return `ip:${ipKeyGenerator(req.ip || "0.0.0.0")}`;
};

/**
 * Builds a rate limiter that:
 *  - sends standard `RateLimit-*` headers (IETF draft-7) so clients can
 *    back off proactively,
 *  - returns a machine-readable 429 body with `code`, `requestId` and
 *    `retryAfterSeconds`,
 *  - sets the `Retry-After` header,
 *  - logs every rejection (warn) and increments the monitoring counter,
 *  - keeps serving traffic if the shared store (e.g. Redis) fails.
 */
export const createLimiter = ({
  name,
  windowMs,
  limit,
  message,
  skipSuccessfulRequests = false,
  skip = () => false,
  keyGenerator = userOrIpKey,
}) => {
  return rateLimit({
    windowMs,
    limit,
    store: createStore(name),
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests,
    skip,
    keyGenerator,
    passOnStoreError: true,
    handler: (req, res, next, options) => {
      const resetTime = req.rateLimit?.resetTime;
      const windowSeconds = Math.max(1, Math.ceil(options.windowMs / 1000));
      const retryAfterSeconds = resetTime
        ? Math.max(1, Math.ceil((new Date(resetTime).getTime() - Date.now()) / 1000))
        : windowSeconds;

      // The library only sets Retry-After when the limit is exceeded, so add
      // the draft-7 RateLimit headers here too (remaining is always 0).
      if (req.rateLimit) {
        res.setHeader("RateLimit-Policy", `${req.rateLimit.limit};w=${windowSeconds}`);
        res.setHeader("RateLimit", `limit=${req.rateLimit.limit}, remaining=0, reset=${retryAfterSeconds}`);
      }

      recordRateLimit(name);
      (req.log || logger).warn("Rate limit exceeded", {
        limiter: name,
        method: req.method,
        path: req.originalUrl,
        ip: req.ip,
        userId: req.user?._id ? String(req.user._id) : undefined,
        limit: options.limit,
        windowMs: options.windowMs,
        retryAfterSeconds,
      });

      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(options.statusCode || 429).json({
        success: false,
        code: "RATE_LIMITED",
        message,
        limiter: name,
        retryAfterSeconds,
        requestId: req.id,
      });
    },
  });
};

const MINUTE = 60 * 1000;
const FIFTEEN_MINUTES = 15 * MINUTE;

// Broad safety net for the whole API (per IP). Health and metrics probes
// are skipped so uptime monitors don't consume the budget.
export const apiLimiter = createLimiter({
  name: "api",
  windowMs: positiveInt(process.env.RATE_LIMIT_WINDOW_MS, FIFTEEN_MINUTES),
  limit: positiveInt(process.env.RATE_LIMIT_MAX, 100),
  message: "Too many requests, please try again later.",
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip || "0.0.0.0")}`,
  skip: (req) => req.path === "/health" || req.path === "/metrics",
});

// Expensive Gemini calls: per-user (or per-IP when unauthenticated).
export const aiLimiter = createLimiter({
  name: "ai",
  windowMs: positiveInt(process.env.AI_RATE_LIMIT_WINDOW_MS, MINUTE),
  limit: positiveInt(process.env.AI_RATE_LIMIT_MAX, 10),
  message: "Too many AI requests. Please slow down.",
});

// Login/register brute-force protection: per IP, successful attempts
// don't count against the budget.
export const authLimiter = createLimiter({
  name: "auth",
  windowMs: positiveInt(process.env.AUTH_RATE_LIMIT_WINDOW_MS, FIFTEEN_MINUTES),
  limit: positiveInt(process.env.AUTH_RATE_LIMIT_MAX, 20),
  message: "Too many attempts. Try again later.",
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip || "0.0.0.0")}`,
});

// Refresh-token rotation: generous for normal page loads, tight enough to
// stop token guessing.
export const refreshLimiter = createLimiter({
  name: "refresh",
  windowMs: FIFTEEN_MINUTES,
  limit: positiveInt(process.env.REFRESH_RATE_LIMIT_MAX, 60),
  message: "Too many session refreshes. Please log in again.",
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip || "0.0.0.0")}`,
});
