import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import generateContent, { resetGeminiState } from "../src/config/gemini.config.js";

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const okResponse = (text = "translated code") =>
  jsonResponse({
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3, totalTokenCount: 8 },
  });

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-key";
  process.env.GEMINI_MODEL = "model-a";
  process.env.GEMINI_FALLBACK_MODELS = "model-b";
  process.env.GEMINI_MAX_RETRIES = "0";
  process.env.GEMINI_RETRY_BASE_MS = "1";
  process.env.GEMINI_TIMEOUT_MS = "100";
  process.env.GEMINI_MAX_PROMPT_CHARS = "1000";
  resetGeminiState();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Gemini client resilience", () => {
  it("calls the primary model with the API key and returns the text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse("hello"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateContent("translate this", { operation: "translate" });

    expect(result).toBe("hello");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain("model-a:generateContent");
    expect(options.headers["x-goog-api-key"]).toBe("test-key");
    expect(JSON.parse(options.body).contents[0].parts[0].text).toBe("translate this");
  });

  it("retries transient 429 responses with backoff before succeeding", async () => {
    process.env.GEMINI_MAX_RETRIES = "2";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "quota" }, 429))
      .mockResolvedValueOnce(jsonResponse({ error: "quota" }, 429))
      .mockResolvedValueOnce(okResponse("after retry"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateContent("prompt");

    expect(result).toBe("after retry");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain("model-a");
  });

  it("does not retry client errors (400) and falls back to the next model", async () => {
    process.env.GEMINI_MAX_RETRIES = "2";
    const fetchMock = vi.fn().mockImplementation((url) => {
      if (url.includes("model-a")) return Promise.resolve(jsonResponse({ error: "bad" }, 400));
      return Promise.resolve(okResponse("from-fallback"));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateContent("prompt");

    expect(result).toBe("from-fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain("model-a");
    expect(fetchMock.mock.calls[1][0]).toContain("model-b");
  });

  it("falls back when the primary model is overloaded (503)", async () => {
    const fetchMock = vi.fn().mockImplementation((url) => {
      if (url.includes("model-a")) return Promise.resolve(jsonResponse({ error: "overloaded" }, 503));
      return Promise.resolve(okResponse("from-fallback"));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateContent("prompt");
    expect(result).toBe("from-fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts a slow primary model after the timeout and falls back", async () => {
    process.env.GEMINI_TIMEOUT_MS = "20";
    const fetchMock = vi.fn().mockImplementation((url, options) => {
      if (url.includes("model-a")) {
        return new Promise((resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            const error = new Error("The operation was aborted");
            error.name = "AbortError";
            reject(error);
          });
        });
      }
      return Promise.resolve(okResponse("fast-fallback"));
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await generateContent("prompt");
    expect(result).toBe("fast-fallback");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects oversized prompts with 413 without calling the API", async () => {
    process.env.GEMINI_MAX_PROMPT_CHARS = "10";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateContent("this prompt is definitely longer than ten chars")).rejects.toMatchObject({
      statusCode: 413,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a 503 when every model fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: "down" }, 503));
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateContent("prompt", { operation: "translate" })).rejects.toMatchObject({
      statusCode: 503,
      message: "AI service is temporarily unavailable. Please try again shortly.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2); // model-a, model-b
  });

  it("opens the circuit after repeated failures and skips the unhealthy model", async () => {
    const fetchMock = vi.fn().mockImplementation((url) => {
      if (url.includes("model-a")) return Promise.resolve(jsonResponse({ error: "down" }, 503));
      return Promise.resolve(okResponse("from-b"));
    });
    vi.stubGlobal("fetch", fetchMock);

    // Three failures against model-a open its circuit.
    for (let i = 0; i < 3; i += 1) {
      expect(await generateContent("prompt")).toBe("from-b");
    }
    expect(fetchMock).toHaveBeenCalledTimes(6);

    // Fourth request skips model-a entirely.
    fetchMock.mockClear();
    expect(await generateContent("prompt")).toBe("from-b");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("model-b");
  });
});
