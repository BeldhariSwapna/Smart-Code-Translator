import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import winston from "winston";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const env = process.env.NODE_ENV || "development";
const isProduction = env === "production";
const isTest = env === "test";

// Never log secrets. Anything matching these keys is replaced before it
// reaches the console or a log file.
const SENSITIVE_KEY = /(password|passwd|pwd|secret|token|authorization|cookie|api[-_]?key|credential|dsn|jwt)/i;
const REDACTED = "[REDACTED]";
const MAX_DEPTH = 6;

const redact = (value, depth = 0, seen = new WeakSet()) => {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (depth >= MAX_DEPTH) return "[Truncated]";
  if (seen.has(value)) return "[Circular]";
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));

  const output = {};
  for (const [key, val] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(val, depth + 1, seen);
  }
  return output;
};

export const redactSensitive = redact;

// Winston format that scrubs every meta field attached to a log record.
const redactFormat = winston.format((info) => {
  for (const key of Object.keys(info)) {
    if (key === "level" || key === "message" || key === "timestamp" || key === "stack") continue;
    info[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(info[key]);
  }
  return info;
});

const level =
  process.env.LOG_LEVEL ||
  (isTest ? "silent" : isProduction ? "info" : "debug");

const fileFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  redactFormat(),
  winston.format.json()
);

const consoleFormat = winston.format.combine(
  winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
  winston.format.errors({ stack: true }),
  redactFormat(),
  winston.format.printf(({ timestamp, level: lvl, message, stack, ...meta }) => {
    const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : "";
    return `${timestamp} [${lvl.toUpperCase()}] ${message}${metaStr}${stack ? `\n${stack}` : ""}`;
  })
);

const transports = [new winston.transports.Console({ format: consoleFormat })];

// File logs are only written in production, and a read-only filesystem
// (e.g. some PaaS containers) must never crash the app on startup.
if (isProduction && process.env.LOG_TO_FILE !== "false") {
  try {
    const logDir = path.resolve(__dirname, "../../logs");
    fs.mkdirSync(logDir, { recursive: true });
    transports.push(
      new winston.transports.File({
        filename: path.join(logDir, "error.log"),
        level: "error",
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
        tailable: true,
        format: fileFormat,
      }),
      new winston.transports.File({
        filename: path.join(logDir, "combined.log"),
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
        tailable: true,
        format: fileFormat,
      })
    );
  } catch (error) {
    console.warn(`[logger] File logging disabled: ${error.message}`);
  }
}

const logger = winston.createLogger({
  level,
  defaultMeta: {
    service: "smart-code-translator-api",
    env,
  },
  transports,
  exitOnError: false,
});

/**
 * Turn an unknown thrown value into a serialisable object that keeps the
 * message and stack (and is safe to pass to winston as metadata).
 */
export const serializeError = (error) => {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      ...(error.statusCode ? { statusCode: error.statusCode } : {}),
    };
  }
  return { message: String(error) };
};

export default logger;
