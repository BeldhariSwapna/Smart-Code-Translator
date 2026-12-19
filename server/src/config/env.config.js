import { z } from "zod";

const booleanString = z.enum(["true", "false"]);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().max(65535).default(5000),
  CLIENT_URL: z.string().url().default("http://localhost:5173"),
  TRUST_PROXY: z.string().optional(),

  MONGODB_URI: z.string().min(1).optional(),
  JWT_SECRET: z.string().min(1).optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().positive().max(365).default(7),
  JWT_ISSUER: z.string().default("smart-code-translator"),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: booleanString.optional(),
  MAX_FAILED_LOGINS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),

  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  GEMINI_FALLBACK_MODELS: z.string().default("gemini-2.5-flash-lite,gemini-2.0-flash"),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  GEMINI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  GEMINI_MAX_PROMPT_CHARS: z.coerce.number().int().positive().default(150000),

  REDIS_URL: z.string().url().optional(),
  RATE_LIMIT_STORE: z.enum(["memory", "redis"]).optional(),

  LOG_LEVEL: z.string().optional(),
  METRICS_TOKEN: z.string().optional(),
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  SENTRY_RELEASE: z.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Smart Code Translator <no-reply@example.com>"),
  APP_URL: z.string().url().optional(),

  BACKUP_DIR: z.string().default("backups"),
  BACKUP_RETAIN_DAYS: z.coerce.number().int().positive().default(30),
});

export const config = envSchema.parse(process.env);

/**
 * Fail fast on invalid or missing configuration instead of crashing later
 * with confusing runtime errors. Called once at server startup, before the
 * app (and anything reading process.env at import time) is loaded.
 */
export const validateEnv = () => {
  const errors = [];
  const warnings = [];
  const isProduction = config.NODE_ENV === "production";
  const isTest = config.NODE_ENV === "test";

  if (!isTest) {
    if (!config.MONGODB_URI) errors.push("MONGODB_URI is required");
    if (!config.JWT_SECRET) errors.push("JWT_SECRET is required");
    if (!config.GEMINI_API_KEY) errors.push("GEMINI_API_KEY is required");
  }

  if (config.JWT_SECRET && isProduction && config.JWT_SECRET.length < 32) {
    errors.push("JWT_SECRET must be at least 32 characters in production");
  }

  if (isProduction && !config.CLIENT_URL.startsWith("https://")) {
    errors.push("CLIENT_URL must be an https:// URL in production");
  }

  if (isProduction && config.COOKIE_SECURE === "false") {
    warnings.push("COOKIE_SECURE=false in production weakens session security");
  }

  if (isProduction && !config.RESEND_API_KEY) {
    warnings.push("RESEND_API_KEY not set - password reset emails will not be delivered");
  }

  if (config.RATE_LIMIT_STORE === "redis" && !config.REDIS_URL) {
    errors.push("RATE_LIMIT_STORE=redis requires REDIS_URL");
  }

  if (isProduction && !config.SENTRY_DSN) {
    warnings.push("SENTRY_DSN not set - error tracking disabled");
  }

  if (errors.length) {
    // eslint-disable-next-line no-console
    console.error(`Invalid configuration:\n- ${errors.join("\n- ")}`);
    process.exit(1);
  }

  if (warnings.length) {
    // eslint-disable-next-line no-console
    console.warn(`Configuration warnings:\n- ${warnings.join("\n- ")}`);
  }

  return config;
};

export default config;
