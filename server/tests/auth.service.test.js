import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";

const userMock = {
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findById: vi.fn(),
  create: vi.fn(),
};
vi.mock("../src/models/User.model.js", () => ({ default: userMock }));
vi.mock("../src/models/Session.model.js", () => ({ default: {} }));
vi.mock("../src/config/google.config.js", () => ({ verifyGoogleToken: vi.fn() }));

const authService = await import("../src/services/auth.service.js");
const { verifyGoogleToken } = await import("../src/config/google.config.js");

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

describe("Google login", () => {
  const googleProfile = (overrides = {}) => ({
    googleId: "google-1",
    email: "ada@example.com",
    name: "Ada Google",
    picture: "https://example.com/ada.png",
    ...overrides,
  });

  it("creates a new account on first Google sign-in", async () => {
    verifyGoogleToken.mockResolvedValue(
      googleProfile({ email: "  Ada@Example.com " })
    );
    userMock.findOne.mockResolvedValue(null);
    const created = { _id: "user-new", email: "ada@example.com" };
    userMock.create.mockResolvedValue(created);

    const result = await authService.googleLogin("valid-credential");

    expect(result).toBe(created);
    expect(userMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        googleId: "google-1",
        email: "ada@example.com",
        name: "Ada Google",
        picture: "https://example.com/ada.png",
      })
    );
  });

  it("links an existing email/password account with the same email", async () => {
    const existing = {
      _id: "user-1",
      email: "ada@example.com",
      name: "Ada Lovelace",
      picture: "",
      googleId: undefined,
      save: vi.fn().mockResolvedValue(true),
    };
    verifyGoogleToken.mockResolvedValue(googleProfile());
    userMock.findOne.mockResolvedValue(existing);

    const result = await authService.googleLogin("valid-credential");

    expect(result).toBe(existing);
    expect(userMock.findOne).toHaveBeenCalledWith({
      $or: [{ googleId: "google-1" }, { email: "ada@example.com" }],
    });
    expect(existing.googleId).toBe("google-1");
    expect(existing.name).toBe("Ada Lovelace");
    expect(existing.picture).toBe("https://example.com/ada.png");
    expect(existing.lastLogin).toBeInstanceOf(Date);
    expect(existing.save).toHaveBeenCalled();
    expect(userMock.create).not.toHaveBeenCalled();
  });

  it("updates profile details for a returning Google user", async () => {
    const existing = {
      _id: "user-1",
      email: "ada@example.com",
      name: "Old Name",
      picture: "old.png",
      googleId: "google-1",
      save: vi.fn().mockResolvedValue(true),
    };
    verifyGoogleToken.mockResolvedValue(googleProfile());
    userMock.findOne.mockResolvedValue(existing);

    await authService.googleLogin("valid-credential");

    expect(existing.name).toBe("Ada Google");
    expect(existing.picture).toBe("https://example.com/ada.png");
    expect(existing.save).toHaveBeenCalled();
  });

  it("rejects an email linked to a different Google account", async () => {
    const existing = {
      _id: "user-1",
      email: "ada@example.com",
      googleId: "different-google-id",
      save: vi.fn(),
    };
    verifyGoogleToken.mockResolvedValue(googleProfile());
    userMock.findOne.mockResolvedValue(existing);

    await expect(authService.googleLogin("valid-credential")).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(existing.save).not.toHaveBeenCalled();
  });

  it("reuses a concurrently created account after a duplicate key race", async () => {
    const raced = {
      _id: "user-raced",
      email: "ada@example.com",
      googleId: "google-1",
      name: "Ada",
      picture: "",
      save: vi.fn().mockResolvedValue(true),
    };
    verifyGoogleToken.mockResolvedValue(googleProfile());
    userMock.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(raced);
    userMock.create.mockRejectedValue(Object.assign(new Error("dup"), { code: 11000 }));

    const result = await authService.googleLogin("valid-credential");

    expect(result).toBe(raced);
    expect(raced.save).toHaveBeenCalled();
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
