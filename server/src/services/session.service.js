import Session from "../models/Session.model.js";
import {
  generateRefreshToken,
  hashToken,
  refreshExpiryDate,
} from "../utils/authTokens.js";
import logger from "../utils/logger.js";

const sessionMetadata = (req) => ({
  userAgent: (req.get("user-agent") || "").slice(0, 255),
  ip: req.ip || "",
});

/** Creates a new refresh-token session and returns the plaintext token once. */
export const createSession = async (userId, req) => {
  const refreshToken = generateRefreshToken();
  const session = await Session.create({
    userId,
    refreshTokenHash: hashToken(refreshToken),
    ...sessionMetadata(req),
    expiresAt: refreshExpiryDate(),
  });
  return { session, refreshToken };
};

/**
 * Rotates a refresh token.
 *
 * Returns:
 *  - { status: "ok", userId, session, refreshToken }
 *  - { status: "invalid" }  unknown token
 *  - { status: "expired" }  expired token
 *  - { status: "reuse", userId }  a revoked token was replayed (possible theft);
 *    all of that user's sessions are revoked.
 */
export const rotateSession = async (refreshToken, req) => {
  if (!refreshToken) return { status: "invalid" };

  const session = await Session.findOne({ refreshTokenHash: hashToken(refreshToken) });
  if (!session) return { status: "invalid" };

  if (session.revokedAt) {
    const revoked = await Session.updateMany(
      { userId: session.userId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    logger.warn("Refresh token reuse detected - revoking all sessions", {
      userId: String(session.userId),
      sessionId: String(session._id),
      revokedSessions: revoked.modifiedCount,
      ip: req.ip,
    });
    return { status: "reuse", userId: session.userId };
  }

  if (session.expiresAt <= new Date()) return { status: "expired" };

  const newRefreshToken = generateRefreshToken();
  const newSession = await Session.create({
    userId: session.userId,
    refreshTokenHash: hashToken(newRefreshToken),
    ...sessionMetadata(req),
    expiresAt: refreshExpiryDate(),
  });

  session.revokedAt = new Date();
  session.replacedByHash = hashToken(newRefreshToken);
  session.lastUsedAt = new Date();
  await session.save();

  return {
    status: "ok",
    userId: session.userId,
    session: newSession,
    refreshToken: newRefreshToken,
  };
};

/** Revokes the session matching the refresh token, if any. */
export const revokeByRefreshToken = async (refreshToken) => {
  if (!refreshToken) return null;
  const session = await Session.findOneAndUpdate(
    { refreshTokenHash: hashToken(refreshToken), revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
  return session;
};

/** Revokes a single session by ID (used when logging out with an access token). */
export const revokeBySessionId = async (sessionId, userId) => {
  if (!sessionId) return null;
  return Session.findOneAndUpdate(
    { _id: sessionId, userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
    { new: true }
  );
};

/** "Log out everywhere": revokes every active session for the user. */
export const revokeAllSessions = async (userId) => {
  return Session.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
};

/** Checks that a session is still active (used on every authenticated request). */
export const isSessionActive = async (sessionId, userId) => {
  if (!sessionId) return false;
  const exists = await Session.exists({
    _id: sessionId,
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });
  return Boolean(exists);
};

export const countActiveSessions = (userId) =>
  Session.countDocuments({ userId, revokedAt: null, expiresAt: { $gt: new Date() } });
