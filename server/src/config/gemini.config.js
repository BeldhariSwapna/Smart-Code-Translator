import logger from "../utils/logger.js";
import { recordAiRequest } from "../utils/metrics.js";

const API_ROOT = "https://generativelanguage.googleapis.com/v1/models";

// Read configuration lazily so tests can adjust it between runs.
const getModelConfig = () => {
  const primary = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-2.5-flash-lite,gemini-2.0-flash")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);

  return [primary, ...fallbacks].filter((model, index, list) => list.indexOf(model) === index);
};

const getNumber = (name, fallback) => {
  const parsed = Number.parseInt(process.env[name], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 60_000;

// Per-model circuit breaker state: { failures, circuitOpenedAt }
const breakerState = new Map();

export const resetGeminiState = () => breakerState.clear();

const isCircuitOpen = (model) => {
  const state = breakerState.get(model);
  if (!state?.circuitOpenedAt) return false;
  return Date.now() - state.circuitOpenedAt < CIRCUIT_COOLDOWN_MS;
};

const recordFailure = (model) => {
  const state = breakerState.get(model) || { failures: 0, circuitOpenedAt: null };
  state.failures += 1;
  if (state.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    state.circuitOpenedAt = Date.now();
    logger.warn("Gemini circuit opened", { model, failures: state.failures });
  }
  breakerState.set(model, state);
};

const recordSuccess = (model) => {
  if (breakerState.has(model)) {
    logger.info("Gemini circuit closed after success", { model });
    breakerState.delete(model);
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryableStatus = (status) => status === 429 || status === 408 || status >= 500;

const callModel = async (model, prompt, signal) => {
  const response = await fetch(`${API_ROOT}/${model}:generateContent`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    const error = new Error(`Gemini API error (${response.status})`);
    error.status = response.status;
    error.retryable = isRetryableStatus(response.status);
    error.detail = detail.slice(0, 300);
    throw error;
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    const error = new Error("Gemini returned an empty response");
    error.finishReason = data?.candidates?.[0]?.finishReason;
    error.retryable = false;
    throw error;
  }

  return { text, usage: data?.usageMetadata };
};

/**
 * Attempts one model with timeout + bounded exponential backoff retries on
 * transient failures (429/5xx/network/timeout).
 */
const tryModel = async (model, prompt, operation) => {
  const timeoutMs = getNumber("GEMINI_TIMEOUT_MS", 30_000);
  const maxRetries = Math.min(getNumber("GEMINI_MAX_RETRIES", 2), 5);
  const baseBackoffMs = getNumber("GEMINI_RETRY_BASE_MS", 300);
  const attempts = maxRetries + 1;

  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    try {
      const { text, usage } = await callModel(model, prompt, controller.signal);
      clearTimeout(timeout);
      const durationMs = Date.now() - startedAt;

      logger.info("Gemini request completed", {
        operation,
        model,
        attempt,
        durationMs,
        promptChars: prompt.length,
        responseChars: text.length,
        promptTokens: usage?.promptTokenCount,
        responseTokens: usage?.candidatesTokenCount,
        totalTokens: usage?.totalTokenCount,
      });
      recordSuccess(model);
      return text;
    } catch (error) {
      clearTimeout(timeout);
      const durationMs = Date.now() - startedAt;
      const aborted = error.name === "AbortError";
      const networkError = error.name === "TypeError"; // fetch failed (DNS, reset, ...)
      const retryable = aborted || networkError || error.retryable === true;
      lastError = error;

      logger.warn("Gemini attempt failed", {
        operation,
        model,
        attempt,
        maxAttempts: attempts,
        durationMs,
        status: error.status,
        aborted,
        retryable,
        error: error.message,
        ...(error.detail ? { detail: error.detail } : {}),
      });

      if (!retryable || attempt === attempts) break;

      const backoffMs =
        Math.min(4000, baseBackoffMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * 100);
      await sleep(backoffMs);
    }
  }

  recordFailure(model);
  throw lastError;
};

/**
 * Calls Gemini with:
 *  - input size guard (protects cost and request limits),
 *  - per-request timeout,
 *  - retries with exponential backoff on transient failures,
 *  - automatic fallback across configured models,
 *  - a per-model circuit breaker that skips a model for 60s after
 *    repeated failures.
 *
 * Prompt and response bodies are never logged (they contain user code);
 * only sizes and token counts are recorded.
 */
const generateContent = async (prompt, { operation = "generate" } = {}) => {
  const maxPromptChars = getNumber("GEMINI_MAX_PROMPT_CHARS", 150_000);
  if (prompt.length > maxPromptChars) {
    const error = new Error("Input is too large for the AI service.");
    error.statusCode = 413;
    throw error;
  }

  const models = getModelConfig();
  const startedAt = Date.now();
  let lastError;

  logger.debug("Gemini request started", {
    operation,
    models,
    promptChars: prompt.length,
  });

  for (const model of models) {
    if (isCircuitOpen(model)) {
      logger.warn("Skipping Gemini model: circuit open", { operation, model });
      continue;
    }

    try {
      const text = await tryModel(model, prompt, operation);
      recordAiRequest({ operation, durationMs: Date.now() - startedAt, success: true });
      return text;
    } catch (error) {
      lastError = error;
    }
  }

  const durationMs = Date.now() - startedAt;
  recordAiRequest({ operation, durationMs, success: false });
  logger.error("All Gemini models failed", {
    operation,
    models,
    durationMs,
    error: lastError?.message || "all models have an open circuit",
  });

  const error = new Error("AI service is temporarily unavailable. Please try again shortly.");
  error.statusCode = 503;
  error.cause = lastError;
  throw error;
};

export default generateContent;
