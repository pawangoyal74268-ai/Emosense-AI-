// Prisma Client Database Singleton
import "./config/env.js";
import { PrismaClient } from "@prisma/client";

export function getValidatedDatabaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "[Database Config Error] Missing DATABASE_URL environment variable.\n" +
      "Set DATABASE_URL in .env.local, .env, or your hosting environment."
    );
  }

  const isPostgres = url.startsWith("postgresql://") || url.startsWith("postgres://");
  const isSqlite = url.startsWith("file:");
  if (!isPostgres && !isSqlite) {
    throw new Error(
      `[Database Config Error] Invalid DATABASE_URL protocol: '${url.split(":")[0]}'. Expected 'postgresql://', 'postgres://', or 'file:'.`
    );
  }

  return url;
}

export function formatMaskedDatabaseUrl(rawUrl) {
  if (!rawUrl) return "[NOT SET]";
  try {
    const parsed = new URL(rawUrl);
    const user = parsed.username ? `${parsed.username}:***@` : "";
    return `${parsed.protocol}//${user}${parsed.host}${parsed.pathname}`;
  } catch {
    return rawUrl.replace(/:[^:@]+@/, ":***@");
  }
}

const isProduction = process.env.NODE_ENV === "production";

const prisma = new PrismaClient({
  datasources: {
    db: {
      url: getValidatedDatabaseUrl(),
    },
  },
  log: isProduction ? ["error"] : ["warn", "error"],
});

export default prisma;
