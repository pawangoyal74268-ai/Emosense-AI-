import '../server/config/env.js';
import { PrismaClient } from '@prisma/client';

async function runPreflight() {
  const dbUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;

  function mask(urlStr) {
    if (!urlStr) return '[NOT SET]';
    try {
      const p = new URL(urlStr);
      const user = p.username ? `${p.username}:***@` : '';
      return `${p.protocol}//${user}${p.host}${p.pathname}${p.search}`;
    } catch {
      return urlStr.replace(/:[^:@]+@/, ':***@');
    }
  }

  const maskedDbUrl = mask(dbUrl);
  const maskedDirectUrl = mask(directUrl);

  const dbMatchesProd = maskedDbUrl.includes('fpabmsaleqxywzqfcltn');
  const directMatchesProd = maskedDirectUrl.includes('fpabmsaleqxywzqfcltn');
  const dbIsolatedFromTest = !maskedDbUrl.includes('fpvdbqwhobzjcldupskz');
  const directIsolatedFromTest = !maskedDirectUrl.includes('fpvdbqwhobzjcldupskz');

  console.log('=== TARGET VERIFICATION ===');
  console.log('DATABASE_URL Target: ', maskedDbUrl);
  console.log('DIRECT_URL Target:   ', maskedDirectUrl);
  console.log('DATABASE_URL points to fpabmsaleqxywzqfcltn:', dbMatchesProd ? 'YES' : 'NO');
  console.log('DIRECT_URL points to fpabmsaleqxywzqfcltn:  ', directMatchesProd ? 'YES' : 'NO');
  console.log('Strictly isolated from emosense-test:      ', (dbIsolatedFromTest && directIsolatedFromTest) ? 'YES' : 'NO');

  if (!dbMatchesProd || !directMatchesProd || !dbIsolatedFromTest || !directIsolatedFromTest) {
    console.error('SAFETY ABORT: Target does not strictly match production project fpabmsaleqxywzqfcltn.');
    process.exit(1);
  }

  console.log('\n=== CHECKING EXISTING TABLES IN PRODUCTION DATABASE ===');
  const prisma = new PrismaClient({
    datasources: { db: { url: dbUrl } },
    log: ['error'],
  });

  try {
    const tables = await prisma.$queryRaw`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_type = 'BASE TABLE'
      ORDER BY table_name;
    `;
    console.log('Existing public tables count:', tables.length);
    console.log('Existing public tables list: ', JSON.stringify(tables.map(t => t.table_name)));

    const appTableNames = [
      'users', 'doctors', 'chat_sessions', 'chat_messages',
      'mood_entries', 'appointments', 'user_memories', 'analysis_records'
    ];

    const foundAppTables = tables
      .map(t => t.table_name)
      .filter(name => appTableNames.includes(name));

    console.log('Application tables already present:', foundAppTables.length > 0 ? foundAppTables : 'NONE (Database is completely clean)');
  } finally {
    await prisma.$disconnect();
  }
}

runPreflight().catch(err => {
  console.error('PREFLIGHT ERROR:', err.message);
  process.exit(1);
});
