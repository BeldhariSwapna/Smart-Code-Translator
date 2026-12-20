import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import {
  signAccessToken,
  verifyAccessToken,
  setAuthCookies,
  clearAuthCookies,
  ACCESS_COOKIE,
  REFRESH_COOKIE,
} from "../src/utils/authTokens.js";
import { verifyOrigin } from "../src/middleware/origin.middleware.js";
import { validate } from "../src/middleware/validate.middleware.js";
import {
  registerSchema,
  translateSchema,
  chatSchema,
  historyQuerySchema,
  idParamSchema,
} from "../src/validation/schemas.js";

// Mock models so auth middleware/service logic can be tested without MongoDB.
vi.mock("../src/models/Session.model.js", () => ({
  default: { exists: vi.fn(), findOne: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("../src/models/User.model.js", () => ({
  default: { findById: vi.fn(), findOne: vi.fn() },
}));

const Session = (await import("../src/models/Session.model.js")).default;
const User = (await import("../src/models/User.model.js")).default;
const { default: authenticate } = await import("../src/middleware/auth.middleware.js");

beforeEach(() => {
  process.env.JWT_SECRET = "test-secret-that-is-long-enough-for-hs256";
  process.env.JWT_ISSUER = "smart-code-translator";
  process.env.CLIENT_URL = "http://localhost:5173";
  vi.clearAllMocks();
});

describe("Access tokens", () => {
  it("signs and verifies tokens carrying session id and token version", () => {
    const token = signAccessToken(
      { _id: "64b000000000000000000001", tokenVersion: 3 },
      "64c000000000000000000002"
    );
    const decoded = verifyAccessToken(token);
    expect(decoded.sub).toBe("64b000000000000000000001");
    expect(decoded.sid).toBe("64c000000000000000000002");
    expect(decoded.ver).toBe(3);
    expect(decoded.iss).toBe("smart-code-translator");
  });

  it("rejects a token signed with a different secret", () => {
    const token = signAccessToken({ _id: "u1", tokenVersion: 0 }, "s1");
    process.env.JWT_SECRET = "a-completely-different-secret-value-123";
    expect(() => verifyAccessToken(token)).toThrow();
  });

  it("sets httpOnly cookies and clears them on logout", async () => {
    const app = express();
    app.post("/login", (req, res) => {
      setAuthCookies(res, { accessToken: "access-123", refreshToken: "refresh-456" });
      res.json({ ok: true });
    });
    app.post("/logout", (req, res) => {
      clearAuthCookies(res);
      res.json({ ok: true });
    });

    const login = await request(app).post("/login");
    const cookies = login.headers["set-cookie"];
    expect(cookies.some((c) => c.startsWith(`${ACCESS_COOKIE}=access-123`) && c.includes("HttpOnly"))).toBe(true);
    expect(cookies.some((c) => c.startsWith(`${REFRESH_COOKIE}=refresh-456`) && c.includes("HttpOnly"))).toBe(true);
    expect(cookies.some((c) => c.includes("Path=/api/auth"))).toBe(true);

    const logout = await request(app).post("/logout");
    const cleared = logout.headers["set-cookie"];
    expect(cleared.every((c) => c.includes("Expires=Thu, 01 Jan 1970"))).toBe(true);
  });
});

describe("Authentication middleware", () => {
  const buildApp = () => {
    const app = express();
    app.use(cookieParser());
    app.get("/protected", authenticate, (req, res) => res.json({ userId: String(req.user._id) }));
    return app;
  };

  it("rejects requests without a token", async () => {
    const res = await request(buildApp()).get("/protected");
    expect(res.status).toBe(401);
  });

  it("accepts a valid cookie token with an active session", async () => {
    const token = signAccessToken({ _id: "user-1", tokenVersion: 0 }, "session-1");
    Session.exists.mockResolvedValue({ _id: "session-1" });
    User.findById.mockResolvedValue({ _id: "user-1", tokenVersion: 0 });

    const res = await request(buildApp()).get("/protected").set("Cookie", `${ACCESS_COOKIE}=${token}`);
    expect(res.status).toBe(200);
    expect(res.body.userId).toBe("user-1");
  });

  it("accepts a valid Bearer token", async () => {
    const token = signAccessToken({ _id: "user-1", tokenVersion: 0 }, "session-1");
    Session.exists.mockResolvedValue({ _id: "session-1" });
    User.findById.mockResolvedValue({ _id: "user-1", tokenVersion: 0 });

    const res = await request(buildApp())
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it("rejects tokens whose session was revoked (logout takes effect immediately)", async () => {
    const token = signAccessToken({ _id: "user-1", tokenVersion: 0 }, "session-1");
    Session.exists.mockResolvedValue(null);

    const res = await request(buildApp()).get("/protected").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("UNAUTHORIZED");
  });

  it("rejects tokens after logout-everywhere (token version bump)", async () => {
    const token = signAccessToken({ _id: "user-1", tokenVersion: 0 }, "session-1");
    Session.exists.mockResolvedValue({ _id: "session-1" });
    User.findById.mockResolvedValue({ _id: "user-1", tokenVersion: 1 });

    const res = await request(buildApp()).get("/protected").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it("rejects legacy tokens without a session id", async () => {
    const jwt = (await import("jsonwebtoken")).default;
    const legacy = jwt.sign({ id: "user-1" }, process.env.JWT_SECRET, {
      expiresIn: "1h",
      issuer: process.env.JWT_ISSUER,
    });
    const res = await request(buildApp()).get("/protected").set("Authorization", `Bearer ${legacy}`);
    expect(res.status).toBe(401);
  });
});

describe("Origin check (CSRF protection)", () => {
  const buildApp = () => {
    const app = express();
    app.use(express.json());
    app.use("/api", verifyOrigin);
    app.post("/api/do", (req, res) => res.json({ ok: true }));
    app.get("/api/do", (req, res) => res.json({ ok: true }));
    return app;
  };

  it("allows the configured frontend origin", async () => {
    const res = await request(buildApp())
      .post("/api/do")
      .set("Origin", "http://localhost:5173");
    expect(res.status).toBe(200);
  });

  it("blocks unknown origins on state-changing methods", async () => {
    const res = await request(buildApp())
      .post("/api/do")
      .set("Origin", "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("allows requests without an Origin header (API clients)", async () => {
    const res = await request(buildApp()).post("/api/do");
    expect(res.status).toBe(200);
  });

  it("never blocks safe methods", async () => {
    const res = await request(buildApp())
      .get("/api/do")
      .set("Origin", "https://evil.example");
    expect(res.status).toBe(200);
  });
});

describe("Input validation", () => {
  const buildApp = () => {
    const app = express();
    app.use(express.json());
    app.post("/register", validate({ body: registerSchema }), (req, res) => res.json(req.body));
    app.post("/translate", validate({ body: translateSchema }), (req, res) => res.json(req.body));
    app.post("/chat", validate({ body: chatSchema }), (req, res) => res.json(req.body));
    app.get("/history", validate({ query: historyQuerySchema }), (req, res) => res.json(req.validatedQuery));
    app.get("/history/:id", validate({ params: idParamSchema }), (req, res) => res.json(req.validatedParams));
    return app;
  };

  it("rejects weak passwords with field-level details", async () => {
    const res = await request(buildApp())
      .post("/register")
      .send({ name: "Ada", email: "bad-email", password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
    const fields = res.body.details.map((d) => d.field);
    expect(fields).toContain("email");
    expect(fields).toContain("password");
  });

  it("normalizes email (trim + lowercase)", async () => {
    const res = await request(buildApp())
      .post("/register")
      .send({ name: " Ada ", email: "  ADA@Example.com ", password: "longpassword" });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe("ada@example.com");
    expect(res.body.name).toBe("Ada");
  });

  it("rejects invalid languages and oversized payloads", async () => {
    const badLang = await request(buildApp()).post("/translate").send({
      code: "x=1",
      sourceLanguage: "python",
      targetLanguage: "brainfuck",
    });
    expect(badLang.status).toBe(400);

    const tooBig = await request(buildApp()).post("/translate").send({
      code: "x".repeat(100_001),
      sourceLanguage: "python",
      targetLanguage: "javascript",
    });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.details[0].field).toBe("code");
  });

  it("accepts the chat 'text' pseudo-language and validates message shape", async () => {
    const ok = await request(buildApp()).post("/chat").send({
      code: "",
      language: "text",
      messages: [{ role: "user", content: "hello" }],
    });
    expect(ok.status).toBe(200);

    const bad = await request(buildApp()).post("/chat").send({
      code: "",
      language: "text",
      messages: [{ role: "system", content: "x" }],
    });
    expect(bad.status).toBe(400);
  });

  it("coerces and bounds history query parameters", async () => {
    const ok = await request(buildApp()).get("/history?page=2&limit=25&favorite=true&type=translate");
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ page: 2, limit: 25, favorite: true, type: "translate" });

    const tooMany = await request(buildApp()).get("/history?limit=500");
    expect(tooMany.status).toBe(400);
  });

  it("rejects malformed MongoDB object ids", async () => {
    const res = await request(buildApp()).get("/history/not-an-id");
    expect(res.status).toBe(400);
    expect(res.body.details[0].field).toBe("id");
  });
});
