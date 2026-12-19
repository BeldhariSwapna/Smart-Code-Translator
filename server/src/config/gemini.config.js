import logger from "../utils/logger.js";
import { recordAiRequest } from "../utils/metrics.js";

const API_KEY = process.env.GEMINI_API_KEY;
const MODEL_NAME = "gemini-2.5-flash";
const API_URL = `https://generativelanguage.googleapis.com/v1/models/${MODEL_NAME}:generateContent`;

/**
 * Calls Gemini and records timing/success metrics + structured logs.
 * Prompt and response bodies are never logged (they contain user code);
 * only sizes and token counts are recorded.
 */
const generateContent = async (prompt, { operation = "generate" } = {}) => {
  const startedAt = Date.now();

  logger.debug("Gemini request started", {
    operation,
    model: MODEL_NAME,
    promptChars: prompt.length,
  });

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });

    const durationMs = Date.now() - startedAt;

    if (!response.ok) {
      const err = await response.text();
      logger.error("Gemini API error", {
        operation,
        model: MODEL_NAME,
        status: response.status,
        durationMs,
        detail: err.slice(0, 500),
      });
      recordAiRequest({ operation, durationMs, success: false });
      throw new Error(`Gemini API error (${response.status})`);
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      logger.warn("Gemini returned empty response", {
        operation,
        model: MODEL_NAME,
        durationMs,
        finishReason,
      });
      recordAiRequest({ operation, durationMs, success: false });
      throw new Error("Gemini returned an empty response");
    }

    const usage = data?.usageMetadata;
    logger.info("Gemini request completed", {
      operation,
      model: MODEL_NAME,
      status: response.status,
      durationMs,
      promptChars: prompt.length,
      responseChars: text.length,
      promptTokens: usage?.promptTokenCount,
      responseTokens: usage?.candidatesTokenCount,
      totalTokens: usage?.totalTokenCount,
    });
    recordAiRequest({ operation, durationMs, success: true });
    return text;
  } catch (error) {
    // Errors raised above were already logged and counted.
    if (error.message.startsWith("Gemini")) throw error;

    const durationMs = Date.now() - startedAt;
    logger.error("Gemini request failed", {
      operation,
      model: MODEL_NAME,
      durationMs,
      error: error.message,
    });
    recordAiRequest({ operation, durationMs, success: false });
    throw new Error(`Gemini API error: ${error.message}`);
  }
};

export default generateContent;
