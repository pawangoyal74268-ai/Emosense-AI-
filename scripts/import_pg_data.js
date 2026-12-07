// EmoSense AI — Phase 2B/2C: PostgreSQL Data Import Script (Hardened Draft)
// Loads records from the validated migration snapshot into PostgreSQL in strict foreign-key order.
//
// SAFETY GUARDS:
// 1. Refuses to run against SQLite (requires postgresql:// or postgres:// connection string).
// 2. Requires explicit --execute flag; defaults to dry-run validation.
// 3. Requires explicit --confirm-target flag to prevent accidental execution against wrong database.
// 4. Preflight health check: detects conflicts on unique fields (User.email) before writing.
// 5. Never automatically truncates, resets, or deletes destination data.
// 6. Uses chunked transactions (50 records) for safe rollback on network failure.
// 7. Retries are safe & idempotent via upsert (does NOT require prisma db push --force-reset).
// 8. Verifies snapshot payload SHA-256 checksum before processing.
// 9. Preserves original primary keys, bcrypt hashes, timestamps, and JSON strings.
// 10. Zero private credentials, messages, or hashes logged to console.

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

const CHUNK_SIZE = 50;

/**
 * Validates connection string safety
 */
export function getPostgresUrl(customUrl = null) {
  const url = customUrl !== null ? customUrl : (process.env.POSTGRES_DATABASE_URL || process.env.DATABASE_URL);
  if (!url) {
    throw new Error(
      'Missing PostgreSQL database URL. Set POSTGRES_DATABASE_URL or DATABASE_URL in environment.\n' +
      'Example: postgresql://postgres:password@host:5432/dbname?sslmode=require'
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

/**
 * Validates snapshot integrity before processing
 */
export function loadAndValidateSnapshot(customPath = null) {
  const filePath = customPath || SNAPSHOT_PATH;
  if (!fs.existsSync(filePath)) {
    throw new Error(`Snapshot file not found at ${filePath}. Run export_sqlite_data.js first.`);
  }

  const raw = fs.readFileSync(filePath, 'utf-8');
  const snapshot = JSON.parse(raw);

  if (!snapshot.metadata || !snapshot.tables) {
    throw new Error('Snapshot format invalid: missing metadata or tables object.');
  }

  // Recalculate checksum on tables payload
  const serializedTables = JSON.stringify(snapshot.tables);
  const computedHash = crypto.createHash('sha256').update(serializedTables).digest('hex');

  if (computedHash !== snapshot.metadata.payloadSha256) {
    throw new Error(
      `INTEGRITY FAILURE: Snapshot SHA-256 mismatch!\n` +
      `Expected: ${snapshot.metadata.payloadSha256}\n` +
      `Computed: ${computedHash}\n` +
      `Snapshot may be corrupted or tampered with. Aborting.`
    );
  }

  return snapshot;
}

/**
 * Detects unique constraint conflicts prior to inserting
 * Pure logic testable with mock data
 */
export function detectEmailConflicts(snapshotUsers, existingUsers) {
  const snapshotMap = new Map(snapshotUsers.map(u => [u.email.toLowerCase(), u.id]));
  const conflicts = [];

  for (const existing of existingUsers) {
    const snapshotId = snapshotMap.get(existing.email.toLowerCase());
    if (snapshotId && snapshotId !== existing.id) {
      conflicts.push({
        email: existing.email,
        existingId: existing.id,
        snapshotId: snapshotId
      });
    }
  }

  return conflicts;
}

/**
 * Chunks array into smaller batches
 */
function chunkArray(array, size) {
  const chunks = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

/**
 * Main import runner
 */
export async function importPostgresData(options = {}) {
  const isExecute = Boolean(options.execute || process.argv.includes('--execute'));
  const isTargetConfirmed = Boolean(
    options.confirmTarget ||
    process.argv.includes('--confirm-target') ||
    process.argv.some(arg => arg.startsWith('--confirm-target='))
  );

  console.log('====================================================');
  console.log('  EmoSense AI: PostgreSQL Data Import Script');
  console.log('====================================================');

  // Step 1: Validate snapshot
  console.log('\n[Safety Gate 1/5] Validating migration snapshot integrity...');
  const snapshot = loadAndValidateSnapshot(options.snapshotPath);
  const { counts, totalRecords, payloadSha256 } = snapshot.metadata;
  console.log(`  ✓ Snapshot verified: ${totalRecords} records across 8 tables`);
  console.log(`  ✓ SHA-256 Checksum:  ${payloadSha256}`);

  // Step 2: Validate target connection
  console.log('\n[Safety Gate 2/5] Validating PostgreSQL connection string...');
  const pgUrl = getPostgresUrl(options.pgUrl);
  const maskedHost = formatMaskedTarget(pgUrl);
  console.log(`  ✓ Target Connection: ${maskedHost}`);

  // Step 3: Target Confirmation Guard
  if (isExecute && !isTargetConfirmed) {
    throw new Error(
      'PREFLIGHT SAFETY ABORT: Live execution requires explicit destination confirmation.\n' +
      'Pass --confirm-target to confirm that you intend to import into the configured PostgreSQL database.\n' +
      'Example: node scripts/import_pg_data.js --execute --confirm-target'
    );
  }

  if (!isExecute) {
    console.log('\n====================================================');
    console.log('  [DRY-RUN / VALIDATION MODE]');
    console.log('  Snapshot integrity verified. Connection string validated.');
    console.log('  To execute live import into PostgreSQL, pass:');
    console.log('    node scripts/import_pg_data.js --execute --confirm-target');
    console.log('====================================================\n');
    return { success: true, dryRun: true, totalRecords };
  }

  // Step 4: Connect to PostgreSQL and perform preflight checks
  console.log('\n[Safety Gate 3/5] Performing destination preflight audit...');
  const prisma = new PrismaClient({
    datasources: { db: { url: pgUrl } },
    log: ['error']
  });

  const importStats = {
    users: 0,
    doctors: 0,
    chatSessions: 0,
    chatMessages: 0,
    moodEntries: 0,
    appointments: 0,
    userMemories: 0,
    analysisRecords: 0
  };

  try {
    const existingUserCount = await prisma.user.count();
    if (existingUserCount > 0) {
      console.log(`  ⚠️ Notice: Destination contains ${existingUserCount} existing user record(s). Checking for unique email conflicts...`);
      const snapshotEmails = snapshot.tables.users.map(u => u.email);
      const existingUsers = await prisma.user.findMany({
        where: { email: { in: snapshotEmails } },
        select: { id: true, email: true }
      });

      const conflicts = detectEmailConflicts(snapshot.tables.users, existingUsers);
      if (conflicts.length > 0) {
        throw new Error(
          `UNIQUE CONSTRAINT PREFLIGHT ABORT: Detected ${conflicts.length} conflicting email(s) ` +
          `in destination database with different primary key IDs!\n` +
          `Import cannot proceed because upsert by ID would violate unique email constraint.\n` +
          `Safety rule: Data was NOT truncated, deleted, or modified.\n` +
          `Please provide a clean, empty PostgreSQL database for migration.`
        );
      }
      console.log('  ✓ No unique email ID collisions detected among existing records.');
    } else {
      console.log('  ✓ Destination database is clean (0 existing users).');
    }

    console.log('\n[Safety Gate 4/5] Destination preflight complete. Safe to import.');
    console.log('\n[Safety Gate 5/5] Importing records in foreign-key dependency order...\n');

    // 1. Users (Root table)
    const userChunks = chunkArray(snapshot.tables.users, CHUNK_SIZE);
    for (let i = 0; i < userChunks.length; i++) {
      const chunk = userChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.user.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                email: row.email,
                name: row.name ?? null,
                passwordHash: row.passwordHash ?? null,
                createdAt: new Date(row.createdAt),
                updatedAt: new Date(row.updatedAt)
              },
              update: {
                email: row.email,
                name: row.name ?? null,
                passwordHash: row.passwordHash ?? null,
                updatedAt: new Date(row.updatedAt)
              }
            })
          )
        );
        importStats.users += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in Users chunk ${i + 1}/${userChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ Users:           ${importStats.users} / ${counts.users} records`);

    // 2. Doctors (Root table)
    const doctorChunks = chunkArray(snapshot.tables.doctors, CHUNK_SIZE);
    for (let i = 0; i < doctorChunks.length; i++) {
      const chunk = doctorChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.doctor.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                name: row.name,
                specialization: row.specialization,
                photoUrl: row.photoUrl ?? null,
                bio: row.bio ?? null,
                experienceYears: row.experienceYears ?? null,
                rating: row.rating !== null ? Number(row.rating) : null,
                consultationFee: row.consultationFee !== null ? Number(row.consultationFee) : null,
                languages: row.languages ?? null,
                availableSlots: row.availableSlots ?? null,
                phone: row.phone ?? null,
                email: row.email ?? null,
                isDemoRecord: Boolean(row.isDemoRecord),
                createdAt: new Date(row.createdAt),
                updatedAt: new Date(row.updatedAt)
              },
              update: {
                name: row.name,
                specialization: row.specialization,
                photoUrl: row.photoUrl ?? null,
                bio: row.bio ?? null,
                experienceYears: row.experienceYears ?? null,
                rating: row.rating !== null ? Number(row.rating) : null,
                consultationFee: row.consultationFee !== null ? Number(row.consultationFee) : null,
                languages: row.languages ?? null,
                availableSlots: row.availableSlots ?? null,
                phone: row.phone ?? null,
                email: row.email ?? null,
                isDemoRecord: Boolean(row.isDemoRecord),
                updatedAt: new Date(row.updatedAt)
              }
            })
          )
        );
        importStats.doctors += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in Doctors chunk ${i + 1}/${doctorChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ Doctors:         ${importStats.doctors} / ${counts.doctors} records`);

    // 3. ChatSessions (depends on User)
    const sessionChunks = chunkArray(snapshot.tables.chatSessions, CHUNK_SIZE);
    for (let i = 0; i < sessionChunks.length; i++) {
      const chunk = sessionChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.chatSession.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                userId: row.userId ?? null,
                title: row.title,
                overallMood: row.overallMood ?? null,
                sessionSummary: row.sessionSummary ?? null,
                createdAt: new Date(row.createdAt),
                updatedAt: new Date(row.updatedAt)
              },
              update: {
                userId: row.userId ?? null,
                title: row.title,
                overallMood: row.overallMood ?? null,
                sessionSummary: row.sessionSummary ?? null,
                updatedAt: new Date(row.updatedAt)
              }
            })
          )
        );
        importStats.chatSessions += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in ChatSessions chunk ${i + 1}/${sessionChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ ChatSessions:    ${importStats.chatSessions} / ${counts.chatSessions} records`);

    // 4. ChatMessages (depends on ChatSession)
    const messageChunks = chunkArray(snapshot.tables.chatMessages, CHUNK_SIZE);
    for (let i = 0; i < messageChunks.length; i++) {
      const chunk = messageChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.chatMessage.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                sessionId: row.sessionId,
                role: row.role,
                content: row.content,
                detectedMood: row.detectedMood ?? null,
                detectedStress: row.detectedStress !== null ? Number(row.detectedStress) : null,
                createdAt: new Date(row.createdAt)
              },
              update: {
                sessionId: row.sessionId,
                role: row.role,
                content: row.content,
                detectedMood: row.detectedMood ?? null,
                detectedStress: row.detectedStress !== null ? Number(row.detectedStress) : null
              }
            })
          )
        );
        importStats.chatMessages += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in ChatMessages chunk ${i + 1}/${messageChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ ChatMessages:    ${importStats.chatMessages} / ${counts.chatMessages} records`);

    // 5. MoodEntries (depends on User)
    const moodChunks = chunkArray(snapshot.tables.moodEntries, CHUNK_SIZE);
    for (let i = 0; i < moodChunks.length; i++) {
      const chunk = moodChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.moodEntry.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                userId: row.userId ?? null,
                mood: row.mood,
                moodScore: row.moodScore !== null ? Number(row.moodScore) : null,
                stressLevel: row.stressLevel !== null ? Number(row.stressLevel) : null,
                source: row.source,
                notes: row.notes ?? null,
                tags: row.tags ?? null,
                voiceAnalysis: row.voiceAnalysis ?? null,
                faceAnalysis: row.faceAnalysis ?? null,
                createdAt: new Date(row.createdAt)
              },
              update: {
                userId: row.userId ?? null,
                mood: row.mood,
                moodScore: row.moodScore !== null ? Number(row.moodScore) : null,
                stressLevel: row.stressLevel !== null ? Number(row.stressLevel) : null,
                source: row.source,
                notes: row.notes ?? null,
                tags: row.tags ?? null,
                voiceAnalysis: row.voiceAnalysis ?? null,
                faceAnalysis: row.faceAnalysis ?? null
              }
            })
          )
        );
        importStats.moodEntries += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in MoodEntries chunk ${i + 1}/${moodChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ MoodEntries:     ${importStats.moodEntries} / ${counts.moodEntries} records`);

    // 6. Appointments (depends on User and Doctor)
    const apptChunks = chunkArray(snapshot.tables.appointments, CHUNK_SIZE);
    for (let i = 0; i < apptChunks.length; i++) {
      const chunk = apptChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.appointment.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                userId: row.userId ?? null,
                doctorId: row.doctorId,
                doctorName: row.doctorName,
                date: row.date,
                time: row.time,
                status: row.status,
                consultationType: row.consultationType,
                notes: row.notes ?? null,
                createdAt: new Date(row.createdAt),
                updatedAt: new Date(row.updatedAt)
              },
              update: {
                userId: row.userId ?? null,
                doctorId: row.doctorId,
                doctorName: row.doctorName,
                date: row.date,
                time: row.time,
                status: row.status,
                consultationType: row.consultationType,
                notes: row.notes ?? null,
                updatedAt: new Date(row.updatedAt)
              }
            })
          )
        );
        importStats.appointments += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in Appointments chunk ${i + 1}/${apptChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ Appointments:    ${importStats.appointments} / ${counts.appointments} records`);

    // 7. UserMemories (depends on User)
    const memoryChunks = chunkArray(snapshot.tables.userMemories, CHUNK_SIZE);
    for (let i = 0; i < memoryChunks.length; i++) {
      const chunk = memoryChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.userMemory.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                userId: row.userId,
                category: row.category,
                content: row.content,
                confidence: row.confidence !== null ? Number(row.confidence) : 0.9,
                sourceSessionId: row.sourceSessionId ?? null,
                lastRecalledAt: row.lastRecalledAt ? new Date(row.lastRecalledAt) : null,
                createdAt: new Date(row.createdAt),
                updatedAt: new Date(row.updatedAt)
              },
              update: {
                userId: row.userId,
                category: row.category,
                content: row.content,
                confidence: row.confidence !== null ? Number(row.confidence) : 0.9,
                sourceSessionId: row.sourceSessionId ?? null,
                lastRecalledAt: row.lastRecalledAt ? new Date(row.lastRecalledAt) : null,
                updatedAt: new Date(row.updatedAt)
              }
            })
          )
        );
        importStats.userMemories += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in UserMemories chunk ${i + 1}/${memoryChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ UserMemories:    ${importStats.userMemories} / ${counts.userMemories} records`);

    // 8. AnalysisRecords (depends on User)
    const analysisChunks = chunkArray(snapshot.tables.analysisRecords, CHUNK_SIZE);
    for (let i = 0; i < analysisChunks.length; i++) {
      const chunk = analysisChunks[i];
      try {
        await prisma.$transaction(
          chunk.map(row =>
            prisma.analysisRecord.upsert({
              where: { id: row.id },
              create: {
                id: row.id,
                userId: row.userId ?? null,
                analysisType: row.analysisType,
                result: row.result,
                confidence: row.confidence !== null ? Number(row.confidence) : null,
                disclaimer: row.disclaimer ?? null,
                createdAt: new Date(row.createdAt)
              },
              update: {
                userId: row.userId ?? null,
                analysisType: row.analysisType,
                result: row.result,
                confidence: row.confidence !== null ? Number(row.confidence) : null,
                disclaimer: row.disclaimer ?? null
              }
            })
          )
        );
        importStats.analysisRecords += chunk.length;
      } catch (err) {
        throw new Error(`Batch failure in AnalysisRecords chunk ${i + 1}/${analysisChunks.length}: ${err.message}`);
      }
    }
    console.log(`  ✓ AnalysisRecords: ${importStats.analysisRecords} / ${counts.analysisRecords} records`);

    const grandTotal = Object.values(importStats).reduce((a, b) => a + b, 0);

    console.log('\n====================================================');
    console.log('  POSTGRESQL IMPORT COMPLETED SUCCESSFULLY');
    console.log('====================================================');
    console.log(`  Total Records Imported: ${grandTotal} / ${totalRecords}`);
    console.log('  Integrity: All foreign key relationships preserved');
    console.log('  Security: Zero credentials/messages printed');
    console.log('====================================================\n');

    return { success: true, grandTotal, totalRecords, importStats };
  } finally {
    await prisma.$disconnect();
  }
}

// Run directly from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  importPostgresData().catch(err => {
    console.error('\n❌ IMPORT FAILED:', err.message);
    process.exit(1);
  });
}
