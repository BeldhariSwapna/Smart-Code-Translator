import mongoose from "mongoose";

/**
 * A refresh-token session. Only the SHA-256 hash of the refresh token is
 * stored, so a database leak cannot be used to hijack sessions.
 *
 * Revoked sessions are kept until they expire so that refresh-token reuse
 * (a sign of token theft) can be detected.
 */
const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    refreshTokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userAgent: {
      type: String,
      default: "",
      maxlength: 255,
    },
    ip: {
      type: String,
      default: "",
      maxlength: 64,
    },
    expiresAt: {
      type: Date,
      required: true,
      // TTL index: MongoDB removes the document once it expires.
      index: { expires: 0 },
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedByHash: {
      type: String,
      default: null,
    },
    lastUsedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

sessionSchema.index({ userId: 1, revokedAt: 1 });

const Session = mongoose.model("Session", sessionSchema);
export default Session;
