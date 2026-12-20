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
      durationCount: state.latency.count,
      durationSumMs: round(state.latency.totalMs),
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

const promEscape = (value) =>
  String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

/**
 * Prometheus text exposition format (version 0.0.4) for scraping by
 * Prometheus / Grafana Agent / Render metrics integrations.
 */
export const renderPrometheusMetrics = () => {
  const metrics = getMetrics();
  const memory = process.memoryUsage();
  const lines = [];

  const add = (name, type, help, samples) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
    for (const [labels, value] of samples) {
      const labelStr = labels
        ? `{${Object.entries(labels)
            .map(([key, val]) => `${key}="${promEscape(val)}"`)
            .join(",")}}`
        : "";
      lines.push(`${name}${labelStr} ${value}`);
    }
  };

  add("sc_uptime_seconds", "gauge", "Process uptime in seconds.", [[null, metrics.processUptimeSeconds]]);
  add("sc_requests_total", "counter", "Total HTTP requests received.", [[null, metrics.requests.total]]);
  add("sc_requests_in_flight", "gauge", "HTTP requests currently being served.", [[null, metrics.requests.inFlight]]);
  add(
    "sc_requests_by_status_total",
    "counter",
    "HTTP responses by status code.",
    Object.entries(metrics.requests.byStatus).map(([status, count]) => [{ status }, count])
  );
  add("sc_request_duration_ms_sum", "counter", "Sum of request durations in milliseconds.", [
    [null, metrics.requests.durationSumMs],
  ]);
  add("sc_request_duration_ms_count", "counter", "Number of timed requests.", [
    [null, metrics.requests.durationCount],
  ]);
  add("sc_errors_5xx_total", "counter", "Responses with status >= 500.", [[null, metrics.requests.errors5xx]]);
  add("sc_rate_limited_total", "counter", "Rate-limited (429) responses.", [
    [null, metrics.rateLimiting.total],
  ]);
  add(
    "sc_rate_limited_by_limiter_total",
    "counter",
    "Rate-limited responses by limiter name.",
    Object.entries(metrics.rateLimiting.byLimiter).map(([limiter, count]) => [{ limiter }, count])
  );
  add(
    "sc_ai_requests_total",
    "counter",
    "AI requests by operation.",
    Object.entries(metrics.ai).map(([operation, bucket]) => [{ operation }, bucket.count])
  );
  add(
    "sc_ai_request_errors_total",
    "counter",
    "Failed AI requests by operation.",
    Object.entries(metrics.ai).map(([operation, bucket]) => [{ operation }, bucket.errors])
  );
  add(
    "sc_ai_request_avg_duration_ms",
    "gauge",
    "Average AI request duration in milliseconds by operation.",
    Object.entries(metrics.ai).map(([operation, bucket]) => [{ operation }, bucket.avgDurationMs])
  );
  add("sc_process_memory_bytes", "gauge", "Process memory usage in bytes.", [
    [{ type: "rss" }, memory.rss],
    [{ type: "heapTotal" }, memory.heapTotal],
    [{ type: "heapUsed" }, memory.heapUsed],
  ]);

  return `${lines.join("\n")}\n`;
};

export default {
  recordRequestStart,
  recordRequestEnd,
  recordRateLimit,
  recordAiRequest,
  getMetrics,
  renderPrometheusMetrics,
};
