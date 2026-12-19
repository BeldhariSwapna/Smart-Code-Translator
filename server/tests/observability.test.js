import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { requestContext, accessLogger } from "../src/middleware/observability.middleware.js";
import { createLimiter } from "../src/middleware/rateLimit.middleware.js";
import { errorHandler, notFoundHandler } from "../src/middleware/error.middleware.js";
import { getMetrics } from "../src/utils/metrics.js";
import { redactSensitive, serializeError } from "../src/utils/logger.js";
import systemRoutes from "../src/routes/system.routes.js";
import app from "../src/app.js";

const buildTestApp = () => {
  const testApp = express();
  testApp.use(requestContext);
  testApp.use(accessLogger);
  testApp.use(express.json());
  testApp.use("/api", systemRoutes);
  testApp.get("/ping", (req, res) => res.json({ ok: true, requestId: req.id }));
  testApp.get("/boom", (req, res, next) => {
    const err = new Error("kaboom");
    err.statusCode = 500;
    next(err);
  });
  testApp.get("/bad-request", (req, res, next) => {
    const err = new Error("invalid input");
    err.statusCode = 400;
    next(err);
  });
  testApp.use(notFoundHandler);
  testApp.use(errorHandler);
  return testApp;
};

afterEach(() => {
  delete process.env.METRICS_TOKEN;
});

describe("Request context & access logging", () => {
  it("assigns a request ID and echoes it in the response header", async () => {
    const res = await request(buildTestApp()).get("/ping");
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  });

  it("reuses a safe incoming X-Request-Id and rejects unsafe values", async () => {
    const testApp = buildTestApp();

    const safe = await request(testApp).get("/ping").set("X-Request-Id", "abc-123");
    expect(safe.headers["x-request-id"]).toBe("abc-123");

    const unsafe = await request(testApp).get("/ping").set("X-Request-Id", "<script>alert(1)</script>");
    expect(unsafe.headers["x-request-id"]).not.toContain("script");
    expect(unsafe.headers["x-request-id"]).toMatch(/^[A-Za-z0-9._:-]{1,64}$/);
  });

  it("records request and status metrics", async () => {
    const testApp = buildTestApp();
    const before = getMetrics().requests.total;

    await request(testApp).get("/ping");
    await request(testApp).get("/bad-request");
    await request(testApp).get("/boom");

    const metrics = getMetrics();
    expect(metrics.requests.total).toBeGreaterThanOrEqual(before + 3);
    expect(metrics.requests.byStatus["200"]).toBeGreaterThanOrEqual(1);
    expect(metrics.requests.byStatus["400"]).toBeGreaterThanOrEqual(1);
    expect(metrics.requests.byStatus["500"]).toBeGreaterThanOrEqual(1);
  });
});

describe("Rate limiting", () => {
  it("returns 429 with Retry-After, standard headers and a machine-readable body", async () => {
    const testApp = express();
    testApp.use(requestContext);
    testApp.use(accessLogger);
    const strictLimiter = createLimiter({
      name: "test-strict",
      windowMs: 60_000,
      limit: 2,
      message: "Slow down",
    });
    testApp.get("/limited", strictLimiter, (req, res) => res.json({ ok: true }));
    testApp.use(errorHandler);

    const limitedBefore = getMetrics().rateLimiting.total;
    const first = await request(testApp).get("/limited");
    const second = await request(testApp).get("/limited");
    const third = await request(testApp).get("/limited");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);

    expect(third.body).toMatchObject({
      success: false,
      code: "RATE_LIMITED",
      message: "Slow down",
      limiter: "test-strict",
    });
    expect(third.body.requestId).toBeTruthy();
    expect(third.body.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(Number(third.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(third.headers["ratelimit-policy"]).toBe("2;w=60");
    expect(third.headers["ratelimit"]).toContain("limit=2");
    expect(third.headers["ratelimit"]).toContain("remaining=0");
    expect(third.headers["ratelimit"]).toContain("reset=");

    const metrics = getMetrics();
    expect(metrics.rateLimiting.total).toBe(limitedBefore + 1);
    expect(metrics.rateLimiting.byLimiter["test-strict"]).toBeGreaterThanOrEqual(1);
  });

  it("keys authenticated requests by user instead of IP", async () => {
    const testApp = express();
    testApp.use(requestContext);
    testApp.use(accessLogger);
    const userLimiter = createLimiter({
      name: "test-user",
      windowMs: 60_000,
      limit: 1,
      message: "Slow down",
    });
    // Simulate auth middleware setting req.user
    testApp.get("/user-limited", (req, res, next) => {
      req.user = { _id: req.get("x-user") || "anonymous" };
      next();
    }, userLimiter, (req, res) => res.json({ ok: true }));
    testApp.use(errorHandler);

    const userA1 = await request(testApp).get("/user-limited").set("x-user", "userA");
    const userA2 = await request(testApp).get("/user-limited").set("x-user", "userA");
    const userB1 = await request(testApp).get("/user-limited").set("x-user", "userB");

    expect(userA1.status).toBe(200);
    expect(userA2.status).toBe(429);
    expect(userB1.status).toBe(200);
  });
});

describe("Error handler", () => {
  it("includes requestId in 404 and error responses", async () => {
    const testApp = buildTestApp();

    const notFound = await request(testApp).get("/nope");
    expect(notFound.status).toBe(404);
    expect(notFound.body.requestId).toBe(notFound.headers["x-request-id"]);

    const bad = await request(testApp).get("/bad-request");
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("invalid input");
    expect(bad.body.requestId).toBe(bad.headers["x-request-id"]);

    const boom = await request(testApp).get("/boom");
    expect(boom.status).toBe(500);
    expect(boom.body.requestId).toBe(boom.headers["x-request-id"]);
  });
});

describe("Logger redaction", () => {
  it("redacts sensitive fields recursively", () => {
    const output = redactSensitive({
      email: "user@example.com",
      password: "hunter2",
      nested: { token: "abc", authorization: "Bearer xyz", safe: 42 },
      list: [{ apiKey: "secret" }],
    });

    expect(output.email).toBe("user@example.com");
    expect(output.password).toBe("[REDACTED]");
    expect(output.nested.token).toBe("[REDACTED]");
    expect(output.nested.authorization).toBe("[REDACTED]");
    expect(output.nested.safe).toBe(42);
    expect(output.list[0].apiKey).toBe("[REDACTED]");
  });

  it("handles circular references and serialises errors", () => {
    const circular = { name: "loop" };
    circular.self = circular;
    expect(() => redactSensitive(circular)).not.toThrow();
    expect(redactSensitive(circular).self).toBe("[Circular]");

    const serialized = serializeError(new Error("boom"));
    expect(serialized).toMatchObject({ name: "Error", message: "boom" });
    expect(serialized.stack).toContain("boom");
  });
});

describe("Health & metrics endpoints", () => {
  it("reports degraded (503) when MongoDB is not connected", async () => {
    const res = await request(buildTestApp()).get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.data.status).toBe("degraded");
    expect(res.body.data.db).toBe("disconnected");
  });

  it("serves metrics in non-production when no token is configured", async () => {
    const res = await request(buildTestApp()).get("/api/metrics");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveProperty("requests");
    expect(res.body.data).toHaveProperty("rateLimiting");
    expect(res.body.data).toHaveProperty("memory");
    expect(res.body.data).toHaveProperty("ai");
  });

  it("requires the configured METRICS_TOKEN", async () => {
    process.env.METRICS_TOKEN = "super-secret-token";

    const denied = await request(buildTestApp()).get("/api/metrics");
    expect(denied.status).toBe(401);

    const wrong = await request(buildTestApp()).get("/api/metrics").set("X-Metrics-Token", "nope");
    expect(wrong.status).toBe(401);

    const bearer = await request(buildTestApp())
      .get("/api/metrics")
      .set("Authorization", "Bearer super-secret-token");
    expect(bearer.status).toBe(200);

    const header = await request(buildTestApp())
      .get("/api/metrics")
      .set("X-Metrics-Token", "super-secret-token");
    expect(header.status).toBe(200);
  });
});

describe("Full app wiring", () => {
  it("adds request IDs on the real app and exempts health from the API limiter", async () => {
    const res = await request(app).get("/api/health");
    expect([200, 503]).toContain(res.status);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.headers["ratelimit-policy"]).toBeUndefined();
  });

  it("exposes RateLimit headers from the global API limiter", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.headers["ratelimit-policy"]).toMatch(/w=900/);
    expect(res.headers["ratelimit"]).toContain("limit=100");
  });

  it("returns 404 with requestId for unknown API routes", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.requestId).toBe(res.headers["x-request-id"]);
  });
});
