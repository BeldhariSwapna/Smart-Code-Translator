import dotenv from "dotenv";
import dns from "node:dns";
import mongoose from "mongoose";
import path from "path";
import { fileURLToPath } from "url";
import * as Sentry from "@sentry/node";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, ".env") });

// Loaded dynamically AFTER dotenv so configuration validation and logger
// settings see the values from .env (static imports are evaluated first).
const { config, validateEnv } = await import("./src/config/env.config.js");
const { default: logger } = await import("./src/utils/logger.js");
const { registerProcessErrorHandlers } = await import(
  "./src/middleware/observability.middleware.js"
);

// Fail fast with a clear message if required configuration is missing.
validateEnv();

const env = config.NODE_ENV;

if (config.SENTRY_DSN) {
  const sampleRate = Number.parseFloat(config.SENTRY_TRACES_SAMPLE_RATE ?? "0");
  const tracesSampleRate = Number.isFinite(sampleRate)
    ? sampleRate
    : env === "production" ? 0.1 : 0;

  Sentry.init({
    dsn: config.SENTRY_DSN,
    environment: config.SENTRY_ENVIRONMENT || env,
    release: config.SENTRY_RELEASE || undefined,
    tracesSampleRate,
    // Don't send request bodies / cookies / auth headers to Sentry by default.
    sendDefaultPii: false,
  });
  logger.info("Sentry initialized", {
    environment: config.SENTRY_ENVIRONMENT || env,
    tracesSampleRate,
  });
} else {
  logger.info("Sentry disabled (SENTRY_DSN not set)");
}

registerProcessErrorHandlers();

// Use Google DNS as fallback for MongoDB Atlas SRV resolution
dns.setServers(["8.8.8.8", "1.1.1.1"]);

const { default: app } = await import("./src/app.js");
const { default: connectDB } = await import("./src/config/db.config.js");
const { closeRateLimitStore } = await import("./src/middleware/rateLimit.middleware.js");
const PORT = config.PORT;
let server;
let shuttingDown = false;

const startServer = async () => {
    try {
        await connectDB();
        server = app.listen(PORT, () => {
            logger.info(`Server started on port ${PORT}`, {
                env,
                port: PORT,
                pid: process.pid,
                node: process.version,
                sentryEnabled: Sentry.isInitialized(),
                logLevel: logger.level,
            });
        });

        server.on("error", (error) => {
            logger.error("HTTP server error", { error: error.message, code: error.code });
            process.exit(1);
        });
    }
    catch (error) {
        logger.error("Failed to start server", { error: error.message, stack: error.stack });
        process.exit(1);
    }
};

const gracefulShutdown = async (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received. Shutting down gracefully...`);

  const forceExit = setTimeout(() => {
    logger.warn("Shutdown timed out after 10s, forcing exit.");
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  if (server) {
    await new Promise((resolve) => server.close(resolve));
    logger.info("HTTP server closed.");
  }

  await mongoose.connection.close(false);
  logger.info("MongoDB connection closed.");

  await closeRateLimitStore();
  logger.info("Rate-limit store closed.");

  if (Sentry.isInitialized()) {
    await Sentry.flush(2000).catch(() => {});
  }
  logger.info("Shutdown complete.");
  process.exit(0);
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

startServer();
