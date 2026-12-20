import bcrypt from "bcryptjs";
import User from "../models/User.model.js";
import { verifyGoogleToken } from "../config/google.config.js";
import { generateOpaqueToken, hashToken } from "../utils/authTokens.js";
import { revokeAllSessions } from "./session.service.js";
import { sendPasswordResetEmail } from "./email.service.js";
import logger from "../utils/logger.js";

const BCRYPT_ROUNDS = Number.parseInt(process.env.BCRYPT_ROUNDS || "12", 10) || 12;
const MAX_FAILED_LOGINS = Number.parseInt(process.env.MAX_FAILED_LOGINS || "5", 10) || 5;
const LOGIN_LOCK_MINUTES = Number.parseInt(process.env.LOGIN_LOCK_MINUTES || "15", 10) || 15;
const RESET_TOKEN_MINUTES = 30;

const httpError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

export const toPublicUser = (user) => ({
  id: user._id,
  email: user.email,
  name: user.name,
  picture: user.picture,
});

export const registerUser = async (name, email, password) => {
  const existing = await User.findOne({ email });
  if (existing) {
    throw httpError("Email already registered", 409);
  }

  const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await User.create({ name, email, password: hashedPassword });
  return user;
};

export const emailLogin = async (email, password) => {
  const user = await User.findOne({ email }).select("+password");

  // Same message whether the account exists or not (no user enumeration).
  if (!user || !user.password) {
    throw httpError("Invalid email or password", 401);
  }

  if (user.lockUntil && user.lockUntil > new Date()) {
    const minutes = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
    throw httpError(`Account temporarily locked. Try again in ${minutes} minute(s).`, 429);
  }

  const isMatch = await bcrypt.compare(password, user.password);

  if (!isMatch) {
    user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
    if (user.failedLoginAttempts >= MAX_FAILED_LOGINS) {
      user.lockUntil = new Date(Date.now() + LOGIN_LOCK_MINUTES * 60 * 1000);
      user.failedLoginAttempts = 0;
      logger.warn("Account locked after repeated failed logins", {
        userId: String(user._id),
        lockMinutes: LOGIN_LOCK_MINUTES,
      });
    }
    await user.save();
    throw httpError("Invalid email or password", 401);
  }

  user.failedLoginAttempts = 0;
  user.lockUntil = null;
  user.lastLogin = new Date();
  await user.save();

  return user;
};

const signInGoogleUser = async (user, googleUser) => {
  if (user.googleId && user.googleId !== googleUser.googleId) {
    throw httpError(
      "This email is already linked to a different Google account. Sign in with your email and password instead.",
      409
    );
  }

  if (user.googleId) {
    // Existing Google account: keep profile details in sync with Google.
    user.name = googleUser.name || user.name;
    user.picture = googleUser.picture || user.picture || "";
  } else {
    // Existing email/password account: link Google without overwriting the
    // name or password the user chose at signup.
    user.googleId = googleUser.googleId;
    if (!user.picture && googleUser.picture) {
      user.picture = googleUser.picture;
    }
  }

  user.lastLogin = new Date();
  await user.save();
  return user;
};

export const googleLogin = async (credential) => {
  const googleUser = await verifyGoogleToken(credential);
  const email = googleUser.email.trim().toLowerCase();
  const lookup = { $or: [{ googleId: googleUser.googleId }, { email }] };

  const existing = await User.findOne(lookup);
  if (existing) {
    return signInGoogleUser(existing, googleUser);
  }

  try {
    return await User.create({
      googleId: googleUser.googleId,
      email,
      name: googleUser.name || email.split("@")[0],
      picture: googleUser.picture || "",
      lastLogin: new Date(),
    });
  }
  catch (error) {
    // A concurrent signup/link may have created the account between our
    // lookup and insert. Reuse that account instead of failing.
    if (error?.code === 11000) {
      const raced = await User.findOne(lookup);
      if (raced) return signInGoogleUser(raced, googleUser);
    }
    throw error;
  }
};

export const getUserProfile = async (userId) => {
  const user = await User.findById(userId).select("-__v -googleId");

  if (!user) {
    throw httpError("User not found", 404);
  }
  return {
    id: user._id,
    email: user.email,
    name: user.name,
    picture: user.picture,
    createdAt: user.createdAt,
    lastLogin: user.lastLogin,
  };
};

/**
 * Starts a password reset. Always behaves the same whether or not the email
 * exists, so the endpoint cannot be used to discover registered accounts.
 */
export const requestPasswordReset = async (email) => {
  const user = await User.findOne({ email }).select("+passwordResetTokenHash +passwordResetExpiresAt");
  if (!user) return { sent: false };

  const token = generateOpaqueToken();
  user.passwordResetTokenHash = hashToken(token);
  user.passwordResetExpiresAt = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000);
  await user.save();

  const appUrl = (process.env.APP_URL || process.env.CLIENT_URL || "http://localhost:5173")
    .replace(/\/$/, "");
  const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;

  const delivered = await sendPasswordResetEmail({ to: user.email, resetUrl });
  return { sent: true, delivered };
};

export const resetPassword = async (token, newPassword) => {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpiresAt: { $gt: new Date() },
  }).select("+passwordResetTokenHash +passwordResetExpiresAt");

  if (!user) {
    throw httpError("Invalid or expired password reset token", 400);
  }

  user.password = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  user.failedLoginAttempts = 0;
  user.lockUntil = null;
  await user.save();

  // A password change invalidates every existing session.
  await revokeAllSessions(user._id);

  return user;
};
