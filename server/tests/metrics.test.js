import { describe, it, expect, beforeEach } from "vitest";
import {
  recordRequestStart,
  recordRequestEnd,
  recordRateLimit,
  recordAiRequest,
  getMetrics,
  renderPrometheusMetrics,
} from "../src/utils/metrics.js";

beforeEach(() => {
  // Counters are process-wide; assertions below only rely on deltas or presence.
});

describe("Metrics registry", () => {
  it("tracks request volume, status codes, latency and 5xx errors", () => {
    const before = getMetrics();

    recordRequestStart();
    recordRequestEnd({ status: 200, durationMs: 12 });
    recordRequestStart();
    recordRequestEnd({ status: 500, durationMs: 40 });

    const after = getMetrics();
    expect(after.requests.total).toBe(before.requests.total + 2);
    expect(after.requests.errors5xx).toBe(before.requests.errors5xx + 1);
    expect(after.requests.byStatus["500"]).toBeGreaterThanOrEqual(1);
    expect(after.requests.durationCount).toBe(before.requests.durationCount + 2);
    expect(after.requests.inFlight).toBe(0);
  });

  it("tracks rate-limit rejections per limiter", () => {
    const before = getMetrics();
    recordRateLimit("ai");
    recordRateLimit("ai");

    const after = getMetrics();
    expect(after.rateLimiting.total).toBe(before.rateLimiting.total + 2);
    expect(after.rateLimiting.byLimiter.ai).toBe((before.rateLimiting.byLimiter.ai || 0) + 2);
  });

  it("aggregates AI requests, errors and average latency per operation", () => {
    recordAiRequest({ operation: "translate", durationMs: 100, success: true });
    recordAiRequest({ operation: "translate", durationMs: 300, success: false });

    const bucket = getMetrics().ai.translate;
    expect(bucket.count).toBeGreaterThanOrEqual(2);
    expect(bucket.errors).toBeGreaterThanOrEqual(1);
    expect(bucket.avgDurationMs).toBeGreaterThan(0);
  });
});

describe("Prometheus exposition", () => {
  it("renders valid text exposition with HELP/TYPE lines and labels", () => {
    recordRateLimit("auth");
    recordAiRequest({ operation: "explain", durationMs: 50, success: true });

    const output = renderPrometheusMetrics();

    expect(output.endsWith("\n")).toBe(true);
    expect(output).toContain("# HELP sc_requests_total Total HTTP requests received.");
    expect(output).toContain("# TYPE sc_requests_total counter");
    expect(output).toMatch(/sc_requests_total \d+/);
    expect(output).toMatch(/sc_requests_by_status_total\{status="200"\} \d+/);
    expect(output).toMatch(/sc_rate_limited_by_limiter_total\{limiter="auth"\} \d+/);
    expect(output).toMatch(/sc_ai_requests_total\{operation="explain"\} \d+/);
    expect(output).toMatch(/sc_process_memory_bytes\{type="rss"\} \d+/);
  });
});
