// Health Check Route for EmoSense AI Backend
import express from "express";
import prisma, { formatMaskedDatabaseUrl } from "../db.js";
import aiService from "../services/aiService.js";

const router = express.Router();

router.get("/health", async (req, res, next) => {
  try {
    const startTime = Date.now();
    // Test database connectivity
    await prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - startTime;

    const doctorCount = await prisma.doctor.count();
    const activeAi = aiService.getActiveAiProvider();

    const isPostgres = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith("postgres"));

    res.json({
      status: "ok",
      service: "EmoSense AI Backend",
      version: "1.0.0",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      database: {
        status: "connected",
        provider: isPostgres ? "postgresql" : "sqlite",
        target: formatMaskedDatabaseUrl(process.env.DATABASE_URL),
        latencyMs: dbLatencyMs,
        demoDoctorsLoaded: doctorCount,
      },
      ai: {
        provider: activeAi.provider,
        model: activeAi.model,
        mode: activeAi.mode,
        configured: activeAi.configured,
      },
    });
  } catch (error) {
    console.error("[Health Check Error] Database connectivity failure:", error.message);
    const isDev = process.env.NODE_ENV === "development";
    res.status(503).json({
      status: "degraded",
      service: "EmoSense AI Backend",
      timestamp: new Date().toISOString(),
      database: {
        status: "disconnected",
        error: isDev ? error.message : "Database connection unavailable",
      },
    });
  }
});

export default router;
