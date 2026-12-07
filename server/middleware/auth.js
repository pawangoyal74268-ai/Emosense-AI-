// Authentication Middleware for EmoSense AI
import jwt from "jsonwebtoken";
import prisma from "../db.js";

export const COOKIE_NAME = "emosense_token";
const DEV_FALLBACK_JWT_SECRET = "emosense_local_dev_jwt_secret_key_2026_do_not_use_in_prod";

/**
 * Validates and retrieves the JWT secret.
 * Enforces high-entropy secret in production (fails fast without logging secret value).
 */
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  const isProduction = process.env.NODE_ENV === "production";

  if (!secret) {
    if (isProduction) {
      throw new Error(
        "FATAL SECURITY CONFIGURATION: JWT_SECRET environment variable is missing in production mode. Refusing to start."
      );
    }
    return DEV_FALLBACK_JWT_SECRET;
  }

  if (isProduction && secret.length < 32) {
    throw new Error(
      "FATAL SECURITY CONFIGURATION: JWT_SECRET must be at least 32 characters long in production mode for cryptographic safety."
    );
  }

  if (
    isProduction &&
    (secret === DEV_FALLBACK_JWT_SECRET ||
      secret.includes("local_dev") ||
      secret === "emosense_local_dev_jwt_secret_key_2026")
  ) {
    throw new Error(
      "FATAL SECURITY CONFIGURATION: Insecure development JWT_SECRET detected in production mode. You must provide a unique, cryptographically random secret in your hosting environment."
    );
  }

  return secret;
}

/**
 * Validates authentication configuration on startup.
 */
export function validateAuthConfig() {
  getJwtSecret();
}

/**
 * Strips sensitive fields (like passwordHash) from user object
 */
export function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, ...safeUser } = user;
  return safeUser;
}

/**
 * Generates a signed JWT for a given user
 */
export function generateToken(user) {
  return jwt.sign(
    {
      userId: user.id,
      email: user.email,
    },
    getJwtSecret(),
    { expiresIn: "7d" }
  );
}

/**
 * Sets an HTTP-only secure cookie containing the authentication JWT
 */
export function setAuthCookie(res, token) {
  const isProduction = process.env.NODE_ENV === "production";
  const sameSiteSetting = process.env.COOKIE_SAME_SITE || "lax";

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? sameSiteSetting : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days in milliseconds
    path: "/",
  });
}

/**
 * Clears the authentication HTTP-only cookie
 */
export function clearAuthCookie(res) {
  const isProduction = process.env.NODE_ENV === "production";
  const sameSiteSetting = process.env.COOKIE_SAME_SITE || "lax";

  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? sameSiteSetting : "lax",
    path: "/",
  });
}

/**
 * Extracts JWT token from either HTTP-only cookie or Bearer Authorization header
 */
export function extractToken(req) {
  if (req.cookies && req.cookies[COOKIE_NAME]) {
    return req.cookies[COOKIE_NAME];
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7).trim();
  }
  return null;
}

/**
 * Middleware: Strictly requires valid authentication
 */
export async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required. Please log in.",
        },
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getJwtSecret());
    } catch (err) {
      // Clear invalid cookie if present
      clearAuthCookie(res);
      return res.status(401).json({
        success: false,
        error: {
          code: "INVALID_TOKEN",
          message: "Session expired or invalid. Please log in again.",
        },
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
    });

    if (!user) {
      clearAuthCookie(res);
      return res.status(401).json({
        success: false,
        error: {
          code: "USER_NOT_FOUND",
          message: "User account no longer exists.",
        },
      });
    }

    req.user = sanitizeUser(user);
    req.userId = user.id;
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Middleware: Attaches user if token is present, but allows guest access
 */
export async function optionalAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      req.user = null;
      req.userId = null;
      return next();
    }

    try {
      const decoded = jwt.verify(token, getJwtSecret());
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
      });
      if (user) {
        req.user = sanitizeUser(user);
        req.userId = user.id;
      } else {
        req.user = null;
        req.userId = null;
      }
    } catch {
      req.user = null;
      req.userId = null;
    }

    next();
  } catch (error) {
    next(error);
  }
}

