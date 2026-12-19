import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";

const userMock = { findOne: vi.fn(), findOneAndUpdate: vi.fn(), findById: vi.fn() };
vi.mock("../src/models/User.model.js", () => ({ default: userMock }));
vi.mock("../src/models/Session.model.js", () => ({ default: {} }));
vi.mock("../src/config/google.config.js", () => ({ verifyGoogleToken: vi.fn() }));

const authService = await import("../src/services/auth.service.js");

const queryReturning = (doc) => ({ select: vi.fn().mockResolvedValue(doc) });

const makeUser = async (password) => ({
  _id: "user-1",
  email: "ada@example.com",
  name: "Ada",
  picture: "",
  password: await bcrypt.hash(password, 4),
  tokenVersion: 0,
  failedLoginAttempts: 0,
  lockUntil: null,
  save: vi.fn().mockResolvedValue(true),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Login lockout", () => {
  it("returns the same 401 for unknown email and wrong password", async () => {
    userMock.findOne.mockReturnValue(queryReturning(null));
    await expect(authService.emailLogin("nobody@example.com", "password123")).rejects.toMatchObject({
      message: "Invalid email or password",
      statusCode: 401,
    });

    const user = await makeUser("correct-password");
    userMock.findOne.mockReturnValue(queryReturning(user));
    await expect(authService.emailLogin("ada@example.com", "wrong-password")).rejects.toMatchObject({
      statusCode: 401,
      message: "Invalid email or password",
    });
    expect(user.failedLoginAttempts).toBe(1);
    expect(user.save).toHaveBeenCalled();
  });

  it("locks the account after MAX_FAILED_LOGINS consecutive failures", async () => {
    const user = await makeUser("correct-password");
    user.failedLoginAttempts = 4;
    userMock.findOne.mockReturnValue(queryReturning(user));

    await expect(authService.emailLogin("ada@example.com", "wrong-password")).rejects.toMatchObject({
      statusCode: 401,
    });

    expect(user.lockUntil).toBeInstanceOf(Date);
    expect(user.lockUntil.getTime()).toBeGreaterThan(Date.now());
    expect(user.failedLoginAttempts).toBe(0);
  });

  it("rejects logins while the account is locked, without checking the password", async () => {
    const user = await makeUser("correct-password");
    user.lockUntil = new Date(Date.now() + 10 * 60 * 1000);
    userMock.findOne.mockReturnValue(queryReturning(user));

    await expect(authService.emailLogin("ada@example.com", "correct-password")).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(user.save).not.toHaveBeenCalled();
  });

  it("resets failure counters on a successful login", async () => {
    const user = await makeUser("correct-password");
    user.failedLoginAttempts = 2;
    userMock.findOne.mockReturnValue(queryReturning(user));

    const result = await authService.emailLogin("ada@example.com", "correct-password");

    expect(result).toBe(user);
    expect(user.failedLoginAttempts).toBe(0);
    expect(user.lockUntil).toBeNull();
    expect(user.lastLogin).toBeInstanceOf(Date);
    expect(result.password).toBeDefined(); // service returns doc; controller strips it via toPublicUser
  });
});

describe("Public user projection", () => {
  it("never exposes the password hash or reset fields", async () => {
    const user = await makeUser("correct-password");
    user.passwordResetTokenHash = "hash";

    const publicUser = authService.toPublicUser(user);
    expect(publicUser).toEqual({
      id: "user-1",
      email: "ada@example.com",
      name: "Ada",
      picture: "",
    });
  });
});

describe("Password reset request", () => {
  it("does not reveal whether an email exists and stores only a token hash", async () => {
    userMock.findOne.mockReturnValue(queryReturning(null));
    expect(await authService.requestPasswordReset("nobody@example.com")).toEqual({ sent: false });

    const user = await makeUser("correct-password");
    userMock.findOne.mockReturnValue(queryReturning(user));
    const result = await authService.requestPasswordReset("ada@example.com");

    expect(result.sent).toBe(true);
    expect(user.passwordResetTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(user.passwordResetExpiresAt).toBeInstanceOf(Date);
    expect(user.save).toHaveBeenCalled();
  });
});
