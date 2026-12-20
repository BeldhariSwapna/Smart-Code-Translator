import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/models/Session.model.js", () => ({
  default: {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    exists: vi.fn(),
    countDocuments: vi.fn(),
  },
}));

const Session = (await import("../src/models/Session.model.js")).default;
const sessionService = await import("../src/services/session.service.js");
const { hashToken, generateRefreshToken } = await import("../src/utils/authTokens.js");

const fakeReq = { get: vi.fn(() => "vitest-agent"), ip: "127.0.0.1" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Session rotation", () => {
  it("rotates an active refresh token: issues a new token and revokes the old session", async () => {
    const oldSession = {
      _id: "session-old",
      userId: "user-1",
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      save: vi.fn().mockResolvedValue(true),
    };
    Session.findOne.mockResolvedValue(oldSession);
    Session.create.mockResolvedValue({ _id: "session-new", userId: "user-1" });

    const presented = generateRefreshToken();
    const result = await sessionService.rotateSession(presented, fakeReq);

    expect(result.status).toBe("ok");
    expect(result.userId).toBe("user-1");
    expect(result.refreshToken).not.toBe(presented);
    expect(result.session._id).toBe("session-new");

    expect(oldSession.revokedAt).toBeInstanceOf(Date);
    expect(oldSession.replacedByHash).toBe(hashToken(result.refreshToken));
    expect(oldSession.save).toHaveBeenCalled();
  });

  it("treats an unknown token as invalid", async () => {
    Session.findOne.mockResolvedValue(null);
    const result = await sessionService.rotateSession("unknown-token", fakeReq);
    expect(result.status).toBe("invalid");
  });

  it("treats an expired token as expired", async () => {
    Session.findOne.mockResolvedValue({
      _id: "s1",
      userId: "user-1",
      revokedAt: null,
      expiresAt: new Date(Date.now() - 1000),
    });
    const result = await sessionService.rotateSession("expired-token", fakeReq);
    expect(result.status).toBe("expired");
  });

  it("detects refresh-token reuse and revokes every session for that user", async () => {
    Session.findOne.mockResolvedValue({
      _id: "session-old",
      userId: "user-1",
      revokedAt: new Date(Date.now() - 5000),
      expiresAt: new Date(Date.now() + 60_000),
    });
    Session.updateMany.mockResolvedValue({ modifiedCount: 3 });

    const result = await sessionService.rotateSession("replayed-token", fakeReq);

    expect(result).toEqual({ status: "reuse", userId: "user-1" });
    expect(Session.updateMany).toHaveBeenCalledWith(
      { userId: "user-1", revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } }
    );
  });
});

describe("Session revocation", () => {
  it("revokes a session by its refresh token", async () => {
    Session.findOneAndUpdate.mockResolvedValue({ userId: "user-1" });
    const revoked = await sessionService.revokeByRefreshToken("token");
    expect(revoked).toEqual({ userId: "user-1" });
    expect(Session.findOneAndUpdate).toHaveBeenCalledWith(
      { refreshTokenHash: hashToken("token"), revokedAt: null },
      { $set: { revokedAt: expect.any(Date) } },
      { new: true }
    );
  });

  it("returns null for missing refresh tokens", async () => {
    expect(await sessionService.revokeByRefreshToken(null)).toBeNull();
  });

  it("checks session activity with user binding", async () => {
    Session.exists.mockResolvedValue({ _id: "s1" });
    expect(await sessionService.isSessionActive("s1", "u1")).toBe(true);
    expect(Session.exists).toHaveBeenCalledWith({
      _id: "s1",
      userId: "u1",
      revokedAt: null,
      expiresAt: { $gt: expect.any(Date) },
    });

    Session.exists.mockResolvedValue(null);
    expect(await sessionService.isSessionActive("s1", "u1")).toBe(false);
    expect(await sessionService.isSessionActive(null, "u1")).toBe(false);
  });
});
