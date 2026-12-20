import crypto from "node:crypto";
import jwt from "jsonwebtoken";

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";

const isProduction = () => process.env.NODE_ENV === "production";
const jwtSecret = () => process.env.JWT_SECRET;
const issuer = () => process.env.JWT_ISSUER || "smart-code-translator";
const refreshDays = () => {
  const parsed = Number.parseFloat(process.env.JWT_REFRESH_EXPIRES_DAYS || "7");
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
};

/**
 * Short-lived access token. Carries the session ID (`sid`) and the user's
 * token version (`ver`) so sessions can be revoked and "log out everywhere"
 * works immediately.
 */
export const signAccessToken = (user, sessionId) => {
  return jwt.sign(
    {
      sub: String(user._id),
      sid: String(sessionId),
      ver: user.tokenVersion || 0,
    },
    jwtSecret(),
    {
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
      issuer: issuer(),
      algorithm: "HS256",
    }
  );
};

export const verifyAccessToken = (token) => {
  return jwt.verify(token, jwtSecret(), {
    issuer: issuer(),
    algorithms: ["HS256"],
  });
};

/** Opaque refresh token: 48 random bytes, never stored in plain text. */
export const generateRefreshToken = () => crypto.randomBytes(48).toString("base64url");

export const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

export const generateOpaqueToken = () => crypto.randomBytes(32).toString("base64url");

export const refreshExpiryDate = () =>
  new Date(Date.now() + refreshDays() * 24 * 60 * 60 * 1000);

export const safeEqual = (a, b) => {
  const bufferA = Buffer.from(String(a));
  const bufferB = Buffer.from(String(b));
  return bufferA.length === bufferB.length && crypto.timingSafeEqual(bufferA, bufferB);
};

const baseCookieOptions = () => {
  const secure = process.env.COOKIE_SECURE
    ? process.env.COOKIE_SECURE === "true"
    : isProduction();

  return {
    httpOnly: true,
    secure,
    // Cross-site frontend (Vercel) -> API (Render) requires SameSite=None;
    // local development is same-site, where Lax is safer.
    sameSite: isProduction() ? "none" : "lax",
    ...(process.env.COOKIE_DOMAIN ? { domain: process.env.COOKIE_DOMAIN } : {}),
  };
};

export const setAuthCookies = (res, { accessToken, refreshToken }) => {
  const base = baseCookieOptions();
  const refreshMs = refreshDays() * 24 * 60 * 60 * 1000;

  // Align the cookie lifetime with the token's actual expiry (the access
  // token TTL is configurable via JWT_ACCESS_EXPIRES_IN).
  const decoded = jwt.decode(accessToken);
  const accessMs = decoded?.exp
    ? Math.max(1000, decoded.exp * 1000 - Date.now())
    : 15 * 60 * 1000;

  res.cookie(ACCESS_COOKIE, accessToken, {
    ...base,
    path: "/",
    maxAge: accessMs,
  });

  // The refresh token is only sent to auth endpoints, shrinking its exposure.
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...base,
    path: "/api/auth",
    maxAge: refreshMs,
  });
};

export const clearAuthCookies = (res) => {
  const base = baseCookieOptions();
  res.clearCookie(ACCESS_COOKIE, { ...base, path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: "/api/auth" });
};

export const getAccessTokenFromRequest = (req) => {
  const cookieToken = req.cookies?.[ACCESS_COOKIE];
  if (cookieToken) return cookieToken;

  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice(7);
  return null;
};

export const getRefreshTokenFromRequest = (req) => req.cookies?.[REFRESH_COOKIE] || null;
