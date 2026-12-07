// EmoSense AI — Independent Backend Server (Express + Prisma)
import "./config/env.js";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import healthRouter from "./routes/health.js";
import authRouter from "./routes/auth.js";
import moodsRouter from "./routes/moods.js";
import analyticsRouter from "./routes/analytics.js";
import doctorsRouter from "./routes/doctors.js";
import appointmentsRouter from "./routes/appointments.js";
import analysisRouter from "./routes/analysis.js";
import chatRouter from "./routes/chat.js";
import memoryRouter from "./routes/memory.js";
import { setupLiveCallServer } from "./services/liveCallService.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { validateAuthConfig } from "./middleware/auth.js";
import prisma, { formatMaskedDatabaseUrl } from "./db.js";
import { seedDatabase } from "./seed.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const app = express();
const isProduction = process.env.NODE_ENV === "production";
const PORT = process.env.PORT || 5000;
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

// 1. Reverse Proxy Trust Configuration
// When running behind reverse proxies (Render, Railway, Fly.io, Nginx, Cloudflare),
// trust the first proxy hop so client IP rate limiting works accurately.
if (process.env.TRUST_PROXY === "true" || isProduction) {
  app.set("trust proxy", 1);
}

// 2. Security Headers via Helmet
// Configured to support frontend media features, Unsplash avatars, and canvas emotion analyzers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    contentSecurityPolicy: false, // Prevents breaking client-side media, speech recognition, and CDN avatar loading
    hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true } : false,
  })
);

// 3. CORS Configuration
// In production, strictly allows only configured FRONTEND_ORIGIN(s) and rejects unapproved browser origins.
// Preserves localhost access only in development mode.
const configuredOrigins = FRONTEND_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean);
const devOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "http://localhost:3000",
];

const allowedOrigins = isProduction
  ? configuredOrigins
  : Array.from(new Set([...configuredOrigins, ...devOrigins]));

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
      if (!origin) {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      // Reject unapproved browser origins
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

// 4. Rate Limiting Configuration
// Reasonable limits: generous in development/testing, secure in production
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: isProduction ? 30 : 120, // 30 attempts per IP per 15 min in prod, relaxed in dev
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

const aiRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: isProduction ? 60 : 250, // 60 requests per IP per minute in prod, relaxed in dev
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many AI analysis requests. Please slow down and try again shortly.",
    },
  },
});

// 5. Request Body & Cookie Parsing
app.use(cookieParser());
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

// Identify all local Express responses
app.use((req, res, next) => {
  res.setHeader("X-Backend-Service", "EmoSense-Express-Local");
  next();
});

// 6. API Routes with Targeted Rate Limiting
app.use("/api", healthRouter);

// Rate-limited Auth endpoints
app.use("/api/auth/login", authRateLimiter);
app.use("/api/auth/register", authRateLimiter);
app.use("/api/auth/demo-login", authRateLimiter);
app.use("/api/auth", authRouter);

app.use("/api/moods", moodsRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/doctors", doctorsRouter);
app.use("/api/appointments", appointmentsRouter);

// Rate-limited expensive AI and analysis endpoints
app.use("/api/analysis", aiRateLimiter, analysisRouter);
app.use("/api/chat/message", aiRateLimiter);
app.use("/api/chat/assessment", aiRateLimiter);
app.use("/api/chat", chatRouter);
app.use("/api/memory", memoryRouter);

// 7. Serve Static Frontend in Production (Unified Fullstack Architecture)
const distPath = path.join(projectRoot, "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));

  // SPA Client-Side Routing: fallback to index.html for non-API GET requests
  app.use((req, res, next) => {
    if (req.method === "GET" && !req.path.startsWith("/api")) {
      return res.sendFile(path.join(distPath, "index.html"));
    }
    next();
  });
}

// 8. Fallback & Centralized Error Handlers
app.use(notFoundHandler);
app.use(errorHandler);

// 8. Server Initialization

async function startServer() {
  try {
    // Validate critical security environment variables before starting
    validateAuthConfig();

    // Verify database connection on startup
    await prisma.$connect();
    const isPg = Boolean(
      process.env.DATABASE_URL &&
        (process.env.DATABASE_URL.startsWith("postgresql://") ||
          process.env.DATABASE_URL.startsWith("postgres://"))
    );
    const dbType = isPg ? "PostgreSQL (Supabase)" : "SQLite";
    const maskedTarget = formatMaskedDatabaseUrl(process.env.DATABASE_URL);
    console.log(`✔ Connected to ${dbType} database via Prisma ORM (${maskedTarget}).`);

    // Auto-seed demonstration doctors if table is empty
    const count = await prisma.doctor.count();
    if (count === 0) {
      console.log("No doctors found in database. Initializing demonstration seed...");
      await seedDatabase();
    }

    const server = app.listen(PORT, () => {
      console.log(`\n==================================================`);
      console.log(`🚀 EmoSense AI Backend running at http://localhost:${PORT}`);
      console.log(`🩺 Health check URL: http://localhost:${PORT}/api/health`);
      console.log(`🔒 Environment: ${process.env.NODE_ENV || "development"}`);
      console.log(`==================================================\n`);
    });

    // Initialize Real-Time Live Companion Call WebSocket Server
    setupLiveCallServer(server);

    // Graceful shutdown
    const shutdown = async (signal) => {
      console.log(`\nReceived ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await prisma.$disconnect();
        console.log("Database disconnected. Server stopped.");
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    return server;
  } catch (err) {
    console.error("Failed to start EmoSense AI Backend:", err.message);
    process.exit(1);
  }
}

// Auto-start when executed directly via node server/index.js
const isDirectRun = !process.env.NO_AUTO_START;
if (isDirectRun) {
  startServer();
}

export { app, startServer };
export default app;

