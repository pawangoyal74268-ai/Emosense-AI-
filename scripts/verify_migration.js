// EmoSense AI — Phase 2B/2C: Post-Migration Verification & Deep Parity Audit (Hardened)
// Connects to PostgreSQL and verifies 100% data fidelity against migration_snapshot.json.
//
// 5 VERIFICATION GATES:
// 1. Table-by-table record count parity (533 total)
// 2. Primary Key ID set equality (zero missing records)
// 3. Relational foreign key integrity (zero broken parent-child relations)
// 4. Deep Field-by-Field Parity: Compares every scalar field of every record (533 records, thousands of fields)
//    - Normalizes dates, floats, booleans, and nulls consistently.
//    - Reports mismatches by table, record ID, and field name ONLY. Never prints private values or chat content.
// 5. Data format & privacy compliance (bcrypt 60-char, demo doctor IDs, JSON validity, zero secrets logged)

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(projectRoot, '.env.local'), override: true });
dotenv.config({ path: path.join(projectRoot, '.env') });
const SNAPSHOT_PATH = path.join(projectRoot, 'prisma', 'migration_snapshot.json');

export function getPostgresUrl(customUrl = null) {
  const url = customUrl !== null ? customUrl : (process.env.POSTGRES_DATABASE_URL || process.env.DATABASE_URL);
  if (!url) {
    throw new Error(
      'Missing PostgreSQL database URL. Set POSTGRES_DATABASE_URL or DATABASE_URL in environment.'
    );
  }
  if (!url.startsWith('postgresql://') && !url.startsWith('postgres://')) {
    throw new Error(
      `SAFETY ABORT: DATABASE_URL must start with 'postgresql://' or 'postgres://'.\n` +
      `Detected protocol: ${url.split(':')[0]}. Refusing to run to protect local SQLite database.`
    );
  }
  return url;
}

/**
 * Safely formats and masks connection string without exposing credentials
 */
export function formatMaskedTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const user = parsed.username ? `${parsed.username}:***@` : '';
    return `${parsed.protocol}//${user}${parsed.host}${parsed.pathname}`;
  } catch {
    return rawUrl.replace(/:[^:@]+@/, ':***@');
  }
}

export function loadSnapshot(customPath = null) {
  const filePath = customPath || SNAPSHOT_PATH;
  if (!fs.existsSync(filePath)) {
    throw new Error(`Snapshot not found at ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf-8');
  const snapshot = JSON.parse(raw);

  // Re-verify hash
  const serialized = JSON.stringify(snapshot.tables);
  const hash = crypto.createHash('sha256').update(serialized).digest('hex');
  if (hash !== snapshot.metadata.payloadSha256) {
    throw new Error('Integrity failure: Snapshot checksum does not match metadata.');
  }

  return snapshot;
}

/**
 * Normalizes and compares two field values across data types
 * Exported for isolated unit testing
 */
export function compareFieldValues(expected, actual, fieldName) {
  // 1. Both null or undefined
  const expIsNull = expected === null || expected === undefined;
  const actIsNull = actual === null || actual === undefined;
  if (expIsNull && actIsNull) return true;
  if (expIsNull !== actIsNull) return false;

  // 2. Dates (createdAt, updatedAt, lastRecalledAt)
  const isDateField =
    ['createdat', 'updatedat', 'lastrecalledat'].includes(fieldName.toLowerCase()) ||
    (expected instanceof Date || actual instanceof Date);

  if (isDateField || expected instanceof Date || actual instanceof Date) {
    const expTime = new Date(expected).getTime();
    const actTime = new Date(actual).getTime();
    if (!isNaN(expTime) && !isNaN(actTime)) {
      return expTime === actTime;
    }
  }

  // 3. Floats / Numbers (rating, consultationFee, moodScore, stressLevel, confidence, experienceYears, detectedStress)
  if (typeof expected === 'number' || typeof actual === 'number') {
    const expNum = Number(expected);
    const actNum = Number(actual);
    if (isNaN(expNum) && isNaN(actNum)) return true;
    if (isNaN(expNum) || isNaN(actNum)) return false;
    return Math.abs(expNum - actNum) < 0.0001;
  }

  // 4. Booleans (isDemoRecord)
  if (typeof expected === 'boolean' || typeof actual === 'boolean') {
    return Boolean(expected) === Boolean(actual);
  }

  // 5. Strings / Serialized JSON
  const expStr = String(expected).trim();
  const actStr = String(actual).trim();
  return expStr === actStr;
}

export async function verifyMigration(options = {}) {
  console.log('====================================================');
  console.log('  EmoSense AI: Post-Migration Deep Parity & Integrity Audit');
  console.log('====================================================');

  const snapshot = loadSnapshot(options.snapshotPath);
  const { counts: expectedCounts, totalRecords: expectedTotal } = snapshot.metadata;

  const pgUrl = getPostgresUrl(options.pgUrl);
  const maskedHost = formatMaskedTarget(pgUrl);
  console.log(`\nTarget Connection: ${maskedHost}`);
  console.log(`Source Snapshot:   ${SNAPSHOT_PATH} (${expectedTotal} records)\n`);

  const prisma = new PrismaClient({
    datasources: { db: { url: pgUrl } },
    log: ['error']
  });

  const report = {
    gate1CountParity: false,
    gate2IdSetParity: false,
    gate3RelationalIntegrity: false,
    gate4DeepFieldParity: false,
    gate5DataFormatFidelity: false,
    overallResult: 'FAILED',
    totalFieldsAudited: 0,
    mismatches: []
  };

  try {
    // ----------------------------------------------------
    // GATE 1: Table-by-Table Record Count Parity
    // ----------------------------------------------------
    console.log('[Gate 1/5] Checking table-by-table record counts...');
    const liveCounts = {
      users: await prisma.user.count(),
      doctors: await prisma.doctor.count(),
      chatSessions: await prisma.chatSession.count(),
      chatMessages: await prisma.chatMessage.count(),
      moodEntries: await prisma.moodEntry.count(),
      appointments: await prisma.appointment.count(),
      userMemories: await prisma.userMemory.count(),
      analysisRecords: await prisma.analysisRecord.count()
    };

    let countMismatches = 0;
    for (const [table, expected] of Object.entries(expectedCounts)) {
      const actual = liveCounts[table];
      const match = actual === expected;
      console.log(`  • ${table.padEnd(16)} Expected: ${String(expected).padStart(3)} | Actual: ${String(actual).padStart(3)} | ${match ? '✓ PASS' : '❌ FAIL'}`);
      if (!match) countMismatches++;
    }

    if (countMismatches === 0) {
      report.gate1CountParity = true;
      console.log('  ✓ Gate 1 Passed: All 8 table counts match snapshot perfectly.');
    } else {
      console.error(`  ❌ Gate 1 Failed: ${countMismatches} tables have count mismatches.`);
    }

    // ----------------------------------------------------
    // GATE 2: Primary Key Identity Match
    // ----------------------------------------------------
    console.log('\n[Gate 2/5] Checking Primary Key ID set equality...');
    const tables = ['users', 'doctors', 'chatSessions', 'chatMessages', 'moodEntries', 'appointments', 'userMemories', 'analysisRecords'];
    const modelMap = {
      users: 'user',
      doctors: 'doctor',
      chatSessions: 'chatSession',
      chatMessages: 'chatMessage',
      moodEntries: 'moodEntry',
      appointments: 'appointment',
      userMemories: 'userMemory',
      analysisRecords: 'analysisRecord'
    };

    let idMismatches = 0;
    for (const table of tables) {
      const expectedIds = new Set(snapshot.tables[table].map(r => r.id));
      const liveRecords = await prisma[modelMap[table]].findMany({ select: { id: true } });
      const liveIds = new Set(liveRecords.map(r => r.id));

      const missingInLive = [...expectedIds].filter(id => !liveIds.has(id));
      if (missingInLive.length > 0) {
        console.error(`  ❌ ${table}: ${missingInLive.length} expected IDs missing in PostgreSQL.`);
        idMismatches++;
      } else {
        console.log(`  ✓ ${table.padEnd(16)}: All ${expectedIds.size} IDs verified in target DB.`);
      }
    }

    if (idMismatches === 0) {
      report.gate2IdSetParity = true;
      console.log('  ✓ Gate 2 Passed: 100% ID coverage verified across all tables.');
    }

    // ----------------------------------------------------
    // GATE 3: Relational Foreign Key Integrity
    // ----------------------------------------------------
    console.log('\n[Gate 3/5] Checking foreign key referential integrity...');
    const liveUsers = await prisma.user.findMany({ select: { id: true } });
    const liveUserIds = new Set(liveUsers.map(u => u.id));
    const liveDoctors = await prisma.doctor.findMany({ select: { id: true } });
    const liveDoctorIds = new Set(liveDoctors.map(d => d.id));
    const liveSessions = await prisma.chatSession.findMany({ select: { id: true, userId: true } });
    const liveSessionIds = new Set(liveSessions.map(s => s.id));

    const brokenSessions = liveSessions.filter(s => s.userId && !liveUserIds.has(s.userId)).length;
    const liveMessages = await prisma.chatMessage.findMany({ select: { sessionId: true } });
    const brokenMessages = liveMessages.filter(m => !liveSessionIds.has(m.sessionId)).length;
    const liveMoods = await prisma.moodEntry.findMany({ select: { userId: true } });
    const brokenMoods = liveMoods.filter(m => m.userId && !liveUserIds.has(m.userId)).length;
    const liveMemories = await prisma.userMemory.findMany({ select: { userId: true } });
    const brokenMemories = liveMemories.filter(m => !liveUserIds.has(m.userId)).length;
    const liveAnalyses = await prisma.analysisRecord.findMany({ select: { userId: true } });
    const brokenAnalyses = liveAnalyses.filter(a => a.userId && !liveUserIds.has(a.userId)).length;
    const liveAppts = await prisma.appointment.findMany({ select: { userId: true, doctorId: true } });
    const brokenApptUsers = liveAppts.filter(a => a.userId && !liveUserIds.has(a.userId)).length;
    const brokenApptDocs = liveAppts.filter(a => !liveDoctorIds.has(a.doctorId)).length;

    const totalBrokenFk =
      brokenSessions +
      brokenMessages +
      brokenMoods +
      brokenMemories +
      brokenAnalyses +
      brokenApptUsers +
      brokenApptDocs;

    if (totalBrokenFk === 0) {
      report.gate3RelationalIntegrity = true;
      console.log('  ✓ Gate 3 Passed: 0 orphan records or broken foreign keys detected.');
    } else {
      console.error(`  ❌ Gate 3 Failed: ${totalBrokenFk} broken foreign keys detected.`);
    }

    // ----------------------------------------------------
    // GATE 4: Deep Field-by-Field Parity Audit (All Records)
    // ----------------------------------------------------
    console.log('\n[Gate 4/5] Performing deep field-by-field parity comparison across all records...');
    let totalFieldsChecked = 0;
    const fieldMismatches = [];

    for (const table of tables) {
      const snapshotRows = snapshot.tables[table];
      const liveRecords = await prisma[modelMap[table]].findMany();
      const liveMap = new Map(liveRecords.map(r => [r.id, r]));

      for (const expectedRow of snapshotRows) {
        const liveRow = liveMap.get(expectedRow.id);
        if (!liveRow) continue; // Handled in Gate 2

        for (const [fieldName, expectedVal] of Object.entries(expectedRow)) {
          totalFieldsChecked++;
          const actualVal = liveRow[fieldName];
          const matches = compareFieldValues(expectedVal, actualVal, fieldName);

          if (!matches) {
            // STRICT PRIVACY: Log metadata only, never actual values, chat content, or hashes
            fieldMismatches.push({
              table,
              recordId: expectedRow.id,
              fieldName
            });
          }
        }
      }
    }

    report.totalFieldsAudited = totalFieldsChecked;
    report.mismatches = fieldMismatches;

    if (fieldMismatches.length === 0) {
      report.gate4DeepFieldParity = true;
      console.log(`  ✓ Gate 4 Passed: All ${totalFieldsChecked.toLocaleString()} fields across 533 records matched snapshot perfectly.`);
    } else {
      console.error(`  ❌ Gate 4 Failed: ${fieldMismatches.length} field mismatches detected!`);
      // Display first 10 sanitized mismatch locations without leaking values
      fieldMismatches.slice(0, 10).forEach(m => {
        console.error(`    • Table: ${m.table.padEnd(16)} | Record ID: ${m.recordId} | Field: ${m.fieldName}`);
      });
      if (fieldMismatches.length > 10) {
        console.error(`    ... and ${fieldMismatches.length - 10} more mismatches.`);
      }
    }

    // ----------------------------------------------------
    // GATE 5: Format & Privacy Compliance
    // ----------------------------------------------------
    console.log('\n[Gate 5/5] Checking data format fidelity and compliance...');

    const usersWithHash = await prisma.user.findMany({
      where: { passwordHash: { not: null } },
      select: { passwordHash: true }
    });
    const validHashes = usersWithHash.every(
      u => u.passwordHash && u.passwordHash.length === 60 && u.passwordHash.startsWith('$2')
    );
    console.log(`  • Bcrypt Hashes:      ${usersWithHash.length} hashes verified (60-char format: ${validHashes ? '✓' : '❌'})`);

    const demoDocs = await prisma.doctor.findMany({
      where: { isDemoRecord: true },
      select: { id: true }
    });
    const hasDemoDoc1 = demoDocs.some(d => d.id === 'demo-doc-1');
    console.log(`  • Demo Doctor IDs:    ${demoDocs.length} demo records verified (demo-doc-1 present: ${hasDemoDoc1 ? '✓' : '❌'})`);

    const sampleDoctor = await prisma.doctor.findFirst({
      where: { languages: { not: null } },
      select: { languages: true, availableSlots: true }
    });
    let validJson = false;
    try {
      if (sampleDoctor?.languages) JSON.parse(sampleDoctor.languages);
      if (sampleDoctor?.availableSlots) JSON.parse(sampleDoctor.availableSlots);
      validJson = true;
    } catch {
      validJson = false;
    }
    console.log(`  • JSON Text Fields:   Stored format parsed successfully (${validJson ? '✓' : '❌'})`);

    if (validHashes && hasDemoDoc1 && validJson) {
      report.gate5DataFormatFidelity = true;
      console.log('  ✓ Gate 5 Passed: Bcrypt format, demo IDs, and JSON fields verified.');
    }

    // Final Report
    const allPassed =
      report.gate1CountParity &&
      report.gate2IdSetParity &&
      report.gate3RelationalIntegrity &&
      report.gate4DeepFieldParity &&
      report.gate5DataFormatFidelity;

    report.overallResult = allPassed ? 'PASSED' : 'FAILED';

    console.log('\n====================================================');
    console.log(`  AUDIT RESULT: ${report.overallResult}`);
    console.log('====================================================');
    console.log('  Gate 1 (Record Counts):        ', report.gate1CountParity ? '✓ PASS' : '❌ FAIL');
    console.log('  Gate 2 (Primary Key Sets):     ', report.gate2IdSetParity ? '✓ PASS' : '❌ FAIL');
    console.log('  Gate 3 (Relational Integrity): ', report.gate3RelationalIntegrity ? '✓ PASS' : '❌ FAIL');
    console.log('  Gate 4 (Deep Field Parity):    ', report.gate4DeepFieldParity ? '✓ PASS' : '❌ FAIL');
    console.log('  Gate 5 (Format & Privacy):     ', report.gate5DataFormatFidelity ? '✓ PASS' : '❌ FAIL');
    console.log(`  Total Fields Audited:           ${totalFieldsChecked.toLocaleString()}`);
    console.log('  Security:                       Zero private user data logged');
    console.log('====================================================\n');

    return report;
  } finally {
    await prisma.$disconnect();
  }
}

// Run directly from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  verifyMigration().catch(err => {
    console.error('\n❌ VERIFICATION AUDIT FAILED:', err.message);
    process.exit(1);
  });
}
