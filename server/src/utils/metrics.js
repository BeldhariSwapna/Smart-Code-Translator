/**
 * Tiny in-process metrics registry.
 *
 * Keeps the process dependency-free (no Prometheus client needed) while
 * exposing the numbers that matter for monitoring: request volume, status
 * classes, error counts, rate-limit rejections and AI call latency.
 *
 * Note: counters live in memory, so with multiple server instances each
 * instance reports its own numbers. Scrape every instance, or swap in a
 * shared store later.
 */

const startedAt = Date.now();

const state = {
  requestsTotal: 0,
  requestsInFlight: 0,
  responsesByStatus: {}, // { "200": 12, "429": 3, ... }
  errorsTotal: 0, // 5xx responses
  rateLimitedTotal: 0,
  rateLimitedByLimiter: {}, // { ai: 4, auth: 1, ... }
  latency: { count: 0, totalMs: 0, maxMs: 0 },
  ai: {}, // { translate: { count, errors, durationMs: { total, max } } }
};

const increment = (map, key, amount = 1) => {
  map[key] = (map[key] || 0) + amount;
};

export const recordRequestStart = () => {
  state.requestsTotal += 1;
  state.requestsInFlight += 1;
};

export const recordRequestEnd = ({ status, durationMs }) => {
  state.requestsInFlight = Math.max(0, state.requestsInFlight - 1);
  increment(state.responsesByStatus, String(status));
  if (status >= 500) state.errorsTotal += 1;
  state.latency.count += 1;
  state.latency.totalMs += durationMs;
  state.latency.maxMs = Math.max(state.latency.maxMs, durationMs);
};

export const recordRateLimit = (limiter) => {
  state.rateLimitedTotal += 1;
  increment(state.rateLimitedByLimiter, limiter);
};

export const recordAiRequest = ({ operation = "unknown", durationMs = 0, success = true }) => {
  if (!state.ai[operation]) {
    state.ai[operation] = { count: 0, errors: 0, durationMs: { total: 0, max: 0 } };
  }
  const bucket = state.ai[operation];
  bucket.count += 1;
  if (!success) bucket.errors += 1;
  bucket.durationMs.total += durationMs;
  bucket.durationMs.max = Math.max(bucket.durationMs.max, durationMs);
};

const round = (value) => Math.round(value * 100) / 100;

export const getMetrics = () => {
  const memory = process.memoryUsage();

  const ai = Object.fromEntries(
    Object.entries(state.ai).map(([operation, bucket]) => [
      operation,
      {
        count: bucket.count,
        errors: bucket.errors,
        avgDurationMs: bucket.count ? round(bucket.durationMs.total / bucket.count) : 0,
        maxDurationMs: round(bucket.durationMs.max),
      },
    ])
  );

  return {
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    processUptimeSeconds: Math.round(process.uptime()),
    requests: {
      total: state.requestsTotal,
      inFlight: state.requestsInFlight,
      byStatus: { ...state.responsesByStatus },
      errors5xx: state.errorsTotal,
      avgDurationMs: state.latency.count ? round(state.latency.totalMs / state.latency.count) : 0,
      maxDurationMs: round(state.latency.maxMs),
    },
    rateLimiting: {
      total: state.rateLimitedTotal,
      byLimiter: { ...state.rateLimitedByLimiter },
    },
    ai,
    memory: {
      rssMb: round(memory.rss / 1024 / 1024),
      heapUsedMb: round(memory.heapUsed / 1024 / 1024),
      heapTotalMb: round(memory.heapTotal / 1024 / 1024),
    },
    timestamp: new Date().toISOString(),
  };
};

export default { recordRequestStart, recordRequestEnd, recordRateLimit, recordAiRequest, getMetrics };
