import '../server/config/env.js';
import { PrismaClient } from '@prisma/client';

async function runCheck() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) {
    console.error('ERROR: DATABASE_URL is not set.');
    process.exit(1);
  }

  // Check if placeholder still present
  if (rawUrl.includes('REPLACE_WITH_PRODUCTION_PASSWORD')) {
    console.log('STATUS: PLACEHOLDER_DETECTED');
    console.log('The placeholder REPLACE_WITH_PRODUCTION_PASSWORD is still present in .env.local.');
    process.exit(0);
  }

  // Masked formatting helper
  function maskUrl(urlStr) {
    try {
      const parsed = new URL(urlStr);
      const user = parsed.username ? `${parsed.username}:***@` : '';
      return `${parsed.protocol}//${user}${parsed.host}${parsed.pathname}`;
    } catch {
      return urlStr.replace(/:[^:@]+@/, ':***@');
    }
  }

  const masked = maskUrl(rawUrl);
  const isTargetProd = masked.includes('fpabmsaleqxywzqfcltn');
  const isTargetTest = masked.includes('fpvdbqwhobzjcldupskz');

  console.log('=== TARGET VERIFICATION ===');
  console.log('Target Project Reference:   fpabmsaleqxywzqfcltn');
  console.log('Target Host / Pooler:      ', masked);
  console.log('Matches emosense-production:', isTargetProd ? 'YES' : 'NO');
  console.log('Isolated from emosense-test:', !isTargetTest ? 'YES' : 'NO');

  if (!isTargetProd || isTargetTest) {
    console.error('SAFETY ABORT: Target does not match expected production project fpabmsaleqxywzqfcltn.');
    process.exit(1);
  }

  console.log('\n=== RUNNING READ-ONLY PING ===');
  const startTime = Date.now();
  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: rawUrl,
      },
    },
    log: ['error'],
  });

  try {
    const result = await prisma.$queryRaw`SELECT 1 as result`;
    const latency = Date.now() - startTime;
    console.log('Read-only query: SELECT 1 as result');
    console.log('Query result:   ', JSON.stringify(result));
    console.log('Latency:        ', `${latency}ms`);
    console.log('Authentication:  SUCCESSFUL');
    console.log('Connectivity:    CONNECTED');
  } catch (err) {
    console.error('CONNECTION ERROR:', err.message);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

runCheck().catch((err) => {
  console.error('FATAL ERROR:', err.message);
  process.exit(1);
});
