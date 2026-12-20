import logger, { serializeError } from "../utils/logger.js";

const isProduction = process.env.NODE_ENV === "production";

export const notFoundHandler = (req, res) => {
  const log = req.log || logger;
  log.warn("Route not found", {
    requestId: req.id,
    method: req.method,
    path: req.originalUrl,
    ip: req.ip,
  });
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    requestId: req.id,
  });
};

const getStatusCode = (err) => {
  if (Number.isInteger(err.statusCode)) return err.statusCode;
  if (Number.isInteger(err.status)) return err.status;
  if (err.name === "ValidationError" || err.name === "CastError") return 400;
  if (err.code === 11000) return 409; // MongoDB duplicate key
  return 500;
};

const getClientMessage = (err, statusCode) => {
  if (statusCode === 409) return "Resource already exists.";
  if (statusCode >= 500 && isProduction && !err.expose) {
    return "Something went wrong on the server.";
  }
  return err.message || "Something went wrong on the server.";
};

/**
 * Central error handler.
 *
 * - Logs with correlation ID and severity based on status code.
 * - 5xx errors are also captured by Sentry via `setupExpressErrorHandler`
 *   (registered in app.js); its event ID is returned as `eventId`.
 * - Never leaks internal error details to clients in production.
 */
export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const statusCode = getStatusCode(err);
  const log = req.log || logger;
  const meta = {
    requestId: req.id,
    method: req.method,
    path: req.originalUrl,
    status: statusCode,
    userId: req.user?._id ? String(req.user._id) : undefined,
    ip: req.ip,
    error: serializeError(err),
  };

  if (statusCode >= 500) {
    log.error(`Unhandled error: ${err.message}`, meta);
  } else {
    log.warn(`Request error: ${err.message}`, meta);
  }

  const payload = {
    success: false,
    message: getClientMessage(err, statusCode),
    requestId: req.id,
  };

  // Event ID set by Sentry's Express error handler when it captured the error.
  if (res.sentry) payload.eventId = res.sentry;

  res.status(statusCode).json(payload);
};
