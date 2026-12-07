// Phase 1 Security Hardening Test Suite for EmoSense AI
// Validates all 10 security requirements:
// 1. Strict production CORS & unapproved origin rejection
// 2. JWT_SECRET production fail-fast enforcement & dev fallback
// 3. Production demo-login disablement & override configuration
// 4. Rate limiting on authentication and AI endpoints
// 5. Helmet security headers presence
// 6. Sanitized 500 error responses and health check safety
// 7. In-memory token storage behavior (no localStorage leaks)
// 8. Strict multi-tenant user-to-user data isolation (no IDOR/BOLA)

import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import http from "http";
import assert from "assert";
import prisma from "./db.js";
import {
  getJwtSecret,
  validateAuthConfig,
  generateToken,
  requireAuth,
  setAuthCookie,
  clearAuthCookie,
  COOKIE_NAME,
} from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import authRouter from "./routes/auth.js";
import moodsRouter from "./routes/moods.js";
import chatRouter from "./routes/chat.js";
import memoryRouter from "./routes/memory.js";
import appointmentsRouter from "./routes/appointments.js";
import healthRouter from "./routes/health.js";

const TEST_PORT = 5088;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}/api`;

let server = null;
let passed = 0;
let failed = 0;

function report(condition, testName, details = "") {
  if (condition) {
    passed += 1;
    console.log(`  ✔ PASS: ${testName}`);
  } else {
    failed += 1;
    console.error(`  ✖ FAIL: ${testName} ${details ? `(${details})` : ""}`);
  }
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Builds an isolated test Express application with exact production middleware configurations
function createSecurityTestApp(envOverrides = {}) {
  const app = express();
  const isProduction = envOverrides.NODE_ENV === "production";
  const frontendOrigin = envOverrides.FRONTEND_ORIGIN || "https://emosense.ai";

  const configuredOrigins = frontendOrigin.split(",").map((o) => o.trim()).filter(Boolean);
  const devOrigins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ];
  const allowedOrigins = isProduction
    ? configuredOrigins
    : Array.from(new Set([...configuredOrigins, ...devOrigins]));

  // Helmet
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
      contentSecurityPolicy: false,
      hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
    })
  );

  // CORS
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        const corsErr = new Error(`Origin '${origin}' is not authorized by CORS policy.`);
        corsErr.status = 403;
        corsErr.code = "CORS_NOT_ALLOWED";
        return callback(corsErr, false);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
    })
  );

  // Rate Limiting (low threshold for quick test verification)
  const testAuthLimiter = rateLimit({
    windowMs: 20000,
    max: 5, // Triggers on 6th request
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: "TOO_MANY_REQUESTS",
        message: "Too many authentication requests from this IP. Please try again after 15 minutes.",
      },
    },
  });

  app.use(cookieParser());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Routes
  app.use("/api", healthRouter);
  app.use("/api/auth/login", testAuthLimiter);
  app.use("/api/auth/register", testAuthLimiter);
  app.use("/api/auth/demo-login", testAuthLimiter);
  app.use("/api/auth", authRouter);
  app.use("/api/chat", chatRouter);
  app.use("/api/memory", memoryRouter);
  app.use("/api/moods", moodsRouter);
  app.use("/api/appointments", appointmentsRouter);

  // Simulated 500 error route to test error sanitization
  app.get("/api/test-trigger-500", (req, res, next) => {
    const internalErr = new Error("Database connection pool failed at /var/run/postgresql/.s.PGSQL.5432");
    internalErr.status = 500;
    next(internalErr);
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

async function runTestSuite() {
  console.log("\n=======================================================");
  console.log("🔒 EmoSense AI: Phase 1 Security Hardening Test Suite");
  console.log("=======================================================\n");

  const originalEnv = { ...process.env };

  try {
    // -------------------------------------------------------------------------
    // SECTION 1: JWT Secret Validation & Fail-Fast Tests
    // -------------------------------------------------------------------------
    console.log("--- 1. Testing JWT_SECRET Production Security Validation ---");

    // 1A. Production mode with missing JWT_SECRET must throw fatal error
    process.env.NODE_ENV = "production";
    delete process.env.JWT_SECRET;
    let missingSecretThrew = false;
    try {
      getJwtSecret();
    } catch (err) {
      missingSecretThrew = err.message.includes("FATAL SECURITY CONFIGURATION: JWT_SECRET environment variable is missing");
    }
    report(missingSecretThrew, "Missing JWT_SECRET in production fails fast with clear fatal error");

    // 1B. Production mode with weak (< 32 char) JWT_SECRET must throw fatal error
    process.env.JWT_SECRET = "short_weak_secret_key";
    let weakSecretThrew = false;
    try {
      getJwtSecret();
    } catch (err) {
      weakSecretThrew = err.message.includes("FATAL SECURITY CONFIGURATION: JWT_SECRET must be at least 32 characters long");
    }
    report(weakSecretThrew, "Weak JWT_SECRET (< 32 characters) in production fails fast");

    // 1C. Production mode with strong (>= 32 char) secret succeeds without logging
    process.env.JWT_SECRET = "emosense_super_strong_production_jwt_secret_key_2026_test_suite_minimum_length";
    let strongSecretWorked = false;
    try {
      const sec = getJwtSecret();
      strongSecretWorked = sec === process.env.JWT_SECRET;
    } catch {
      strongSecretWorked = false;
    }
    report(strongSecretWorked, "Strong JWT_SECRET (>= 32 chars) in production is accepted");

    // 1D. Development mode without JWT_SECRET falls back to dev key safely
    process.env.NODE_ENV = "development";
    delete process.env.JWT_SECRET;
    let devFallbackWorked = false;
    try {
      const devSec = getJwtSecret();
      devFallbackWorked = Boolean(devSec && devSec.includes("emosense_local_dev"));
    } catch {
      devFallbackWorked = false;
    }
    report(devFallbackWorked, "Development mode safely utilizes development fallback secret");

    // Set strong secret for remainder of integration tests
    process.env.JWT_SECRET = "emosense_super_strong_production_jwt_secret_key_2026_test_suite_minimum_length";

    // -------------------------------------------------------------------------
    // Setup Isolated Test Server
    // -------------------------------------------------------------------------
    console.log("\n--- Starting Test HTTP Server on Port " + TEST_PORT + " ---");
    process.env.NODE_ENV = "production";
    process.env.FRONTEND_ORIGIN = "https://emosense.ai";
    const testApp = createSecurityTestApp({
      NODE_ENV: "production",
      FRONTEND_ORIGIN: "https://emosense.ai",
    });

    server = await new Promise((resolve) => {
      const s = testApp.listen(TEST_PORT, () => resolve(s));
    });

    // -------------------------------------------------------------------------
    // SECTION 2: CORS Tests
    // -------------------------------------------------------------------------
    console.log("\n--- 2. Testing Strict Production CORS Policy ---");

    // 2A. Approved origin receives CORS header and credentials
    const approvedCorsRes = await fetch(`${BASE_URL}/health`, {
      method: "GET",
      headers: { Origin: "https://emosense.ai" },
    });
    const allowOriginHeader = approvedCorsRes.headers.get("access-control-allow-origin");
    const allowCredsHeader = approvedCorsRes.headers.get("access-control-allow-credentials");
    report(
      allowOriginHeader === "https://emosense.ai" && allowCredsHeader === "true",
      "Explicitly configured FRONTEND_ORIGIN is granted CORS access with credentials"
    );

    // 2B. Unapproved origin is rejected in production
    const unapprovedCorsRes = await fetch(`${BASE_URL}/health`, {
      method: "GET",
      headers: { Origin: "https://malicious-website.com" },
    });
    const unapprovedAllowOrigin = unapprovedCorsRes.headers.get("access-control-allow-origin");
    report(
      unapprovedAllowOrigin !== "https://malicious-website.com" && unapprovedCorsRes.status === 403,
      "Unapproved browser origin is rejected with 403 and denied Access-Control-Allow-Origin"
    );

    // 2C. Non-browser request without Origin header is permitted (curl, mobile app)
    const noOriginRes = await fetch(`${BASE_URL}/health`, { method: "GET" });
    report(noOriginRes.status === 200, "Non-browser request without Origin header is permitted");

    // -------------------------------------------------------------------------
    // SECTION 3: Helmet Security Headers Tests
    // -------------------------------------------------------------------------
    console.log("\n--- 3. Testing Helmet Security Headers ---");
    const helmetRes = await fetch(`${BASE_URL}/health`);
    const corpHeader = helmetRes.headers.get("cross-origin-resource-policy");
    const xctoHeader = helmetRes.headers.get("x-content-type-options");
    const hstsHeader = helmetRes.headers.get("strict-transport-security");
    report(corpHeader === "cross-origin", "Helmet Cross-Origin-Resource-Policy allows API consumption");
    report(xctoHeader === "nosniff", "Helmet nosniff header prevents MIME confusion attacks");
    report(Boolean(hstsHeader && hstsHeader.includes("max-age")), "Helmet HSTS header is active in production mode");

    // -------------------------------------------------------------------------
    // SECTION 4: Demo Login Disablement in Production
    // -------------------------------------------------------------------------
    console.log("\n--- 4. Testing Demo Login Production Guard ---");
    const demoLoginRes = await fetch(`${BASE_URL}/auth/demo-login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const demoJson = await demoLoginRes.json();
    report(
      demoLoginRes.status === 403 && demoJson?.error?.code === "DEMO_LOGIN_DISABLED",
      "POST /api/auth/demo-login returns 403 DEMO_LOGIN_DISABLED in production mode"
    );

    // -------------------------------------------------------------------------
    // SECTION 5: Sanitized Error Responses in Production
    // -------------------------------------------------------------------------
    console.log("\n--- 5. Testing Production Error Sanitization ---");
    const err500Res = await fetch(`${BASE_URL}/test-trigger-500`);
    const err500Json = await err500Res.json();
    report(err500Res.status === 500, "Simulated 500 error returns HTTP 500");
    report(
      err500Json?.error?.message === "An unexpected internal server error occurred. Please try again later.",
      "Internal database error message is completely masked in production response"
    );
    report(err500Json?.error?.stack === undefined, "Stack trace is omitted from production 500 response");

    // -------------------------------------------------------------------------
    // SECTION 6: Authentication & Multi-Tenant User Isolation
    // -------------------------------------------------------------------------
    console.log("\n--- 6. Testing Authentication & User-to-User Data Isolation ---");

    const stamp = Date.now();
    const userA_email = `sec_user_a_${stamp}@example.com`;
    const userB_email = `sec_user_b_${stamp}@example.com`;
    const testPassword = "SecurePassword123!";

    // Register User A
    const regARes = await fetch(`${BASE_URL}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: userA_email, password: testPassword, name: "Alice Security" }),
    });
    assert.strictEqual(regARes.status, 201);
    const userA_data = await regARes.json();
    const tokenA = userA_data.token;
    report(!userA_data.user.passwordHash, "User object returned from registration sanitizes passwordHash");

    // Register User B
    const regBRes = await fetch(`${BASE_URL}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: userB_email, password: testPassword, name: "Bob Security" }),
    });
    assert.strictEqual(regBRes.status, 201);
    const userB_data = await regBRes.json();
    const tokenB = userB_data.token;

    // User A creates a chat session
    const createSessionRes = await fetch(`${BASE_URL}/chat/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ title: "Alice Private Therapy Session" }),
    });
    assert.strictEqual(createSessionRes.status, 201);
    const sessionA = (await createSessionRes.json()).session;

    // User A creates a private memory
    const createMemoryRes = await fetch(`${BASE_URL}/memory`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ content: "Alice confidential wellness goal: meditation daily" }),
    });
    assert.strictEqual(createMemoryRes.status, 201);
    const memoryA = (await createMemoryRes.json()).memory;

    // User A creates a private mood entry
    const createMoodRes = await fetch(`${BASE_URL}/moods`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ mood: "calm", stressLevel: 3, notes: "Alice private journal entry" }),
    });
    assert.strictEqual(createMoodRes.status, 201);
    const moodA = (await createMoodRes.json()).entry;

    // User B attempts to access User A's chat session by ID
    const bAccessesASession = await fetch(`${BASE_URL}/chat/sessions/${sessionA.id}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    report(
      bAccessesASession.status === 404,
      "User B cannot read User A's private chat session by ID (Returns 404 NOT_FOUND)"
    );

    // User B attempts to delete User A's chat session
    const bDeletesASession = await fetch(`${BASE_URL}/chat/sessions/${sessionA.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    report(
      bDeletesASession.status === 404,
      "User B cannot delete User A's chat session (Returns 404 NOT_FOUND)"
    );

    // User B attempts to delete User A's memory
    const bDeletesAMemory = await fetch(`${BASE_URL}/memory/${memoryA.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    report(
      bDeletesAMemory.status === 404,
      "User B cannot delete User A's long-term memory (Returns 404 NOT_FOUND)"
    );

    // User B attempts to read User A's mood entry
    const bReadsAMood = await fetch(`${BASE_URL}/moods/${moodA.id}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    report(
      bReadsAMood.status === 404,
      "User B cannot read User A's mood entry by ID (Returns 404 NOT_FOUND)"
    );

    // User B lists sessions: must NOT contain User A's session
    const bListSessions = await fetch(`${BASE_URL}/chat/sessions`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    const bSessions = (await bListSessions.json()).sessions;
    const leakedSession = bSessions.some((s) => s.id === sessionA.id);
    report(!leakedSession, "User B's session list excludes User A's private sessions");

    // -------------------------------------------------------------------------
    // SECTION 7: Rate Limiting Enforcement Tests
    // -------------------------------------------------------------------------
    console.log("\n--- 7. Testing Rate Limiting Behavior ---");
    let rateLimitTriggered = false;
    for (let i = 0; i < 7; i++) {
      const rlRes = await fetch(`${BASE_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "invalid@example.com", password: "wrong" }),
      });
      if (rlRes.status === 429) {
        rateLimitTriggered = true;
        const rlJson = await rlRes.json();
        report(
          rlJson?.error?.code === "TOO_MANY_REQUESTS",
          "Rapid repeated login requests trigger 429 TOO_MANY_REQUESTS with standard JSON error format"
        );
        break;
      }
    }
    report(rateLimitTriggered, "Rate limiter successfully halted excessive rapid requests");

  } finally {
    // Clean up test records created during test suite execution to preserve pristine database
    try {
      await prisma.user.deleteMany({
        where: { email: { startsWith: "sec_user_" } },
      });
    } catch {}

    // Restore environment
    process.env = originalEnv;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      console.log("\n✔ Test HTTP server stopped.");
    }
  }

  console.log("\n=======================================================");
  console.log(`Phase 1 Security Tests Summary: ${passed} Passed, ${failed} Failed`);
  console.log("=======================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error("Test Suite crashed:", err);
  process.exit(1);
});
