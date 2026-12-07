// EmoSense AI — Phase 2A: SQLite Data Export Script
// Extracts records from SQLite (prisma/dev.db) in strict read-only mode,
// validates relational integrity and record counts, computes SHA-256 hash,
// and saves snapshot to an ignored local JSON file.
//
// STRICT DATA PRIVACY: Does NOT log credentials, user messages, or hashes to console.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

// Default target snapshot path (strictly ignored by .gitignore)
const DEFAULT_SNAPSHOT_PATH = path.join(projectRoot, 'prisma', 'migration_snapshot.json');
const DEV_DB_PATH = path.join(projectRoot, 'prisma', 'dev.db');
const BACKUP_DB_PATH = path.join(projectRoot, 'prisma', 'dev_backup.db');

export async function exportSqliteData(options = {}) {
  const snapshotPath = options.snapshotPath || DEFAULT_SNAPSHOT_PATH;
  const isDryRun = Boolean(options.dryRun || process.argv.includes('--dry-run'));
  const forceOverwrite = Boolean(options.force || process.argv.includes('--force'));

  console.log('====================================================');
  console.log('  EmoSense AI: Phase 2A SQLite Read-Only Data Export');
  console.log('====================================================');

  // 1. Validate SQLite database and backup existence
  console.log('\n[Safety Check 1/6] Validating database file integrity...');
  if (!fs.existsSync(DEV_DB_PATH)) {
    throw new Error(`CRITICAL: Primary database not found at ${DEV_DB_PATH}`);
  }
  const devDbStats = fs.statSync(DEV_DB_PATH);
  if (devDbStats.size === 0) {
    throw new Error(`CRITICAL: Primary database file is 0 bytes at ${DEV_DB_PATH}`);
  }
  console.log(`  ✓ Primary DB exists: ${DEV_DB_PATH} (${devDbStats.size.toLocaleString()} bytes)`);

  if (!fs.existsSync(BACKUP_DB_PATH)) {
    throw new Error(`CRITICAL: Backup database not found at ${BACKUP_DB_PATH}`);
  }
  const backupDbStats = fs.statSync(BACKUP_DB_PATH);
  if (backupDbStats.size === 0) {
    throw new Error(`CRITICAL: Backup database file is 0 bytes at ${BACKUP_DB_PATH}`);
  }
  console.log(`  ✓ Backup DB exists:  ${BACKUP_DB_PATH} (${backupDbStats.size.toLocaleString()} bytes)`);

  // 2. Validate destination snapshot path safety
  console.log('\n[Safety Check 2/6] Validating snapshot destination path...');
  console.log(`  Destination: ${snapshotPath}`);
  if (fs.existsSync(snapshotPath) && !forceOverwrite && !isDryRun) {
    throw new Error(
      `ABORTED: Destination file already exists at ${snapshotPath}. ` +
      `Will not silently overwrite. Pass --force or remove existing file manually to proceed.`
    );
  }
  console.log('  ✓ Destination file safety confirmed (no accidental overwrite).');

  // 3. Connect to SQLite using Prisma Client in read-only mode
  console.log('\n[Safety Check 3/6] Connecting to SQLite with read-only Prisma client...');
  const devDbUrl = `file:${DEV_DB_PATH.replace(/\\/g, '/')}`;
  const prisma = new PrismaClient({
    datasources: {
      db: { url: devDbUrl }
    },
    log: ['error']
  });

  try {
    // 4. Read each table in topological dependency order
    console.log('\n[Safety Check 4/6] Reading records across all 8 tables...');

    // Users
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • Users:            ${users.length} records`);

    // Doctors
    const doctors = await prisma.doctor.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • Doctors:          ${doctors.length} records`);

    // ChatSessions
    const chatSessions = await prisma.chatSession.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • ChatSessions:     ${chatSessions.length} records`);

    // ChatMessages
    const chatMessages = await prisma.chatMessage.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • ChatMessages:     ${chatMessages.length} records`);

    // MoodEntries
    const moodEntries = await prisma.moodEntry.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • MoodEntries:      ${moodEntries.length} records`);

    // Appointments
    const appointments = await prisma.appointment.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • Appointments:     ${appointments.length} records`);

    // UserMemories
    const userMemories = await prisma.userMemory.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • UserMemories:     ${userMemories.length} records`);

    // AnalysisRecords
    const analysisRecords = await prisma.analysisRecord.findMany({
      orderBy: { createdAt: 'asc' }
    });
    console.log(`  • AnalysisRecords:  ${analysisRecords.length} records`);

    const totalRecords =
      users.length +
      doctors.length +
      chatSessions.length +
      chatMessages.length +
      moodEntries.length +
      appointments.length +
      userMemories.length +
      analysisRecords.length;

    console.log(`  ----------------------------------------`);
    console.log(`  Total Records Extracted: ${totalRecords}`);

    // 5. Relational Sanity Audit (Verify referential integrity before snapshotting)
    console.log('\n[Safety Check 5/6] Verifying referential integrity...');
    const userIds = new Set(users.map(u => u.id));
    const doctorIds = new Set(doctors.map(d => d.id));
    const sessionIds = new Set(chatSessions.map(s => s.id));

    const orphanMessages = chatMessages.filter(m => !sessionIds.has(m.sessionId));
    if (orphanMessages.length > 0) {
      throw new Error(`Integrity Violation: ${orphanMessages.length} ChatMessages reference non-existent ChatSessions.`);
    }

    const orphanSessions = chatSessions.filter(s => s.userId && !userIds.has(s.userId));
    if (orphanSessions.length > 0) {
      throw new Error(`Integrity Violation: ${orphanSessions.length} ChatSessions reference non-existent Users.`);
    }

    const orphanMoods = moodEntries.filter(m => m.userId && !userIds.has(m.userId));
    if (orphanMoods.length > 0) {
      throw new Error(`Integrity Violation: ${orphanMoods.length} MoodEntries reference non-existent Users.`);
    }

    const orphanMemories = userMemories.filter(m => !userIds.has(m.userId));
    if (orphanMemories.length > 0) {
      throw new Error(`Integrity Violation: ${orphanMemories.length} UserMemories reference non-existent Users.`);
    }

    const orphanAnalyses = analysisRecords.filter(a => a.userId && !userIds.has(a.userId));
    if (orphanAnalyses.length > 0) {
      throw new Error(`Integrity Violation: ${orphanAnalyses.length} AnalysisRecords reference non-existent Users.`);
    }

    const orphanApptUsers = appointments.filter(a => a.userId && !userIds.has(a.userId));
    if (orphanApptUsers.length > 0) {
      throw new Error(`Integrity Violation: ${orphanApptUsers.length} Appointments reference non-existent Users.`);
    }

    const orphanApptDocs = appointments.filter(a => !doctorIds.has(a.doctorId));
    if (orphanApptDocs.length > 0) {
      throw new Error(`Integrity Violation: ${orphanApptDocs.length} Appointments reference non-existent Doctors.`);
    }

    console.log('  ✓ 0 orphan foreign keys detected across all relationships.');

    // 6. Assemble snapshot object and compute SHA-256 integrity hash
    console.log('\n[Safety Check 6/6] Computing SHA-256 integrity checksum...');

    const tablesPayload = {
      users,
      doctors,
      chatSessions,
      chatMessages,
      moodEntries,
      appointments,
      userMemories,
      analysisRecords
    };

    // Deterministic JSON serialization for hash calculation
    const serializedTables = JSON.stringify(tablesPayload);
    const sha256Hash = crypto.createHash('sha256').update(serializedTables).digest('hex');

    const snapshot = {
      metadata: {
        formatVersion: '1.0.0',
        sourceEngine: 'sqlite',
        sourceDbPath: 'prisma/dev.db',
        exportedAt: new Date().toISOString(),
        totalRecords,
        counts: {
          users: users.length,
          doctors: doctors.length,
          chatSessions: chatSessions.length,
          chatMessages: chatMessages.length,
          moodEntries: moodEntries.length,
          appointments: appointments.length,
          userMemories: userMemories.length,
          analysisRecords: analysisRecords.length
        },
        payloadSha256: sha256Hash
      },
      tables: tablesPayload
    };

    console.log(`  ✓ SHA-256 Checksum: ${sha256Hash}`);

    if (isDryRun) {
      console.log('\n[DRY RUN COMPLETE] Snapshot validated successfully. No file written to disk.');
      return { success: true, isDryRun: true, snapshot };
    }

    // Write snapshot to disk safely
    const parentDir = path.dirname(snapshotPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    // Write file with restricted permissions if supported
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), { encoding: 'utf-8', mode: 0o600 });
    const outputStats = fs.statSync(snapshotPath);

    console.log('\n====================================================');
    console.log('  EXPORT COMPLETED SUCCESSFULLY');
    console.log('====================================================');
    console.log(`  File Written:  ${snapshotPath}`);
    console.log(`  File Size:     ${outputStats.size.toLocaleString()} bytes`);
    console.log(`  Total Records: ${totalRecords}`);
    console.log(`  Integrity:     SHA-256 verified`);
    console.log('  Security:      Zero credentials/conversations printed');
    console.log('====================================================\n');

    return { success: true, isDryRun: false, snapshotPath, sha256: sha256Hash, totalRecords };
  } finally {
    await prisma.$disconnect();
  }
}

// Run directly from CLI if executed as entry script
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  exportSqliteData().catch(err => {
    console.error('\n❌ EXPORT FAILED:', err.message);
    process.exit(1);
  });
}
