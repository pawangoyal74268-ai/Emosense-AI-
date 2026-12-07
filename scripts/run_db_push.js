// EmoSense AI — Safe Database Push Runner for Phase 2C
// Loads .env.local and executes npx prisma db push against the confirmed Supabase test database.
// STRICT SAFETY: No --force-reset, no --accept-data-loss, no destructive options.

import dotenv from 'dotenv';
import { execSync } from 'child_process';

// 1. Load .env.local first, then .env
dotenv.config({ path: '.env.local' });
dotenv.config({ path: '.env' });

if (!process.env.DATABASE_URL || !process.env.DIRECT_URL) {
  console.error('CRITICAL: DATABASE_URL or DIRECT_URL is missing in environment.');
  process.exit(1);
}

if (!process.env.DATABASE_URL.startsWith('postgresql://') && !process.env.DATABASE_URL.startsWith('postgres://')) {
  console.error('SAFETY ABORT: DATABASE_URL must be a PostgreSQL connection string.');
  process.exit(1);
}

console.log('====================================================');
console.log('  EmoSense AI: Executing npx prisma db push');
console.log('  Target: Supabase Test Database (emosense-test)');
console.log('====================================================\n');

try {
  execSync('npx prisma db push', {
    stdio: 'inherit',
    env: process.env
  });
  console.log('\n====================================================');
  console.log('  PRISMA DB PUSH COMPLETED SUCCESSFULLY');
  console.log('====================================================\n');
} catch (err) {
  console.error('\n❌ PRISMA DB PUSH FAILED:', err.message);
  process.exit(1);
}
