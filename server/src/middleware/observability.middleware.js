import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/node";
import logger from "../utils/logger.js";
import { recordRequestStart, recordRequestEnd } from "../utils/metrics.js";

const REQUEST_ID_HEADER = "x-request-id";
// Accept caller-supplied IDs (e.g. from a proxy) only if they are safe to log.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/;

const QUIET_PATHS = ["/api/health", "/api/metrics"];

/**
 * Gives every request a correlation ID and a child logger, so every log line
 * emitted while handling that request can be traced back to it.
 * The ID is echoed in the `X-Request-Id` response header and in error bodies.
 */
export const requestContext = (req, res, next) => {
  const incoming = req.get(REQUEST_ID_HEADER);
  req.id = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  req.startedAt = process.hrtime.bigint();
  req.log = logger.child({ requestId: req.id });

  res.setHeader("X-Request-Id", req.id);

  if (Sentry.isInitialized()) {
    const scope = Sentry.getIsolationScope();
    scope?.setTag("requestId", req.id);
  }

  next();
};

/**
 * Structured access log + request metrics.
 *
 * One line per request with method, path, status, duration and caller info.
 * Log level follows the outcome: 5xx -> error, 4xx -> warn, else http.
 * Health/metrics probes are logged at debug level to avoid log spam.
 */
export const accessLogger = (req, res, next) => {
  recordRequestStart();

  let logged = false;

  const writeLog = (aborted = false) => {
    if (logged) return;
    logged = true;

    const durationMs = Number(process.hrtime.bigint() - req.startedAt) / 1e6;
    const status = res.statusCode;
    const roundedDuration = Math.round(durationMs * 100) / 100;

    recordRequestEnd({ status, durationMs });

    const path = req.originalUrl || req.url;
    const isQuiet = QUIET_PATHS.some((quiet) => path === quiet || path.startsWith(`${quiet}?`));
    const userId = req.user?._id ? String(req.user._id) : undefined;

    const meta = {
      method: req.method,
      path,
      status,
      durationMs: roundedDuration,
      ip: req.ip,
      userId,
      userAgent: req.get("user-agent"),
      contentLength: res.getHeader("content-length"),
      requestId: req.id,
      ...(aborted ? { aborted: true } : {}),
    };

    const message = `${req.method} ${path} ${status} ${roundedDuration}ms`;

    if (isQuiet && status < 400) {
      req.log.debug(message, meta);
    } else if (status >= 500) {
      req.log.error(message, meta);
    } else if (status >= 400) {
      req.log.warn(message, meta);
    } else {
      req.log.info(message, meta);
    }
  };

  res.on("finish", () => writeLog(false));
  // Client disconnected before the response was fully sent.
  res.on("close", () => {
    if (!res.writableEnded) writeLog(true);
  });

  next();
};

/**
 * Logs unhandled errors that never reach Express's error middleware
 * (bad promises, thrown callbacks, crashed modules).
 */
export const registerProcessErrorHandlers = () => {
  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", {
      error: reason instanceof Error ? { name: reason.name, message: reason.message, stack: reason.stack } : String(reason),
    });
    if (Sentry.isInitialized()) Sentry.captureException(reason);
  });

  process.on("uncaughtException", (error) => {
    logger.error("Uncaught exception", {
      error: { name: error.name, message: error.message, stack: error.stack },
    });
    if (Sentry.isInitialized()) {
      Sentry.captureException(error);
      Sentry.flush(2000).catch(() => {});
    }
    process.exitCode = 1;
  });
};
