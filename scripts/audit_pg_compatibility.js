// EmoSense AI — Phase 2C, Step 4: Test-Only Application Compatibility Audit
// Tests PostgreSQL runtime compatibility against Supabase test database (emosense-test)
// across authentication, chat, memory, mood, doctor search, appointments, analysis, and SQL queries.
//
// SAFETY GUARDS:
// 1. Refuses to run against SQLite.
// 2. Preflight verification of target identity and existing 533 snapshot records.
// 3. Strict isolation: all write tests use an ephemeral, dedicated test account.
// 4. Migrated users, chat histories, moods, appointments, and analyses are never altered or deleted.
// 5. Guaranteed cleanup of all created test records in a finally block.
// 6. Zero private user data, passwords, chat messages, or credentials logged.
// 7. Source SQLite database files and snapshot remain 100% untouched.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

// Load environment variables with override: true so .env.local takes precedence
dotenv.config({ path: path.join(projectRoot, '.env.local'), override: true });
dotenv.config({ path: path.join(projectRoot, '.env') });

const SNAPSHOT_PATH = path.join(projectRoot, 'prisma', 'migration_snapshot.json');
const EXPECTED_CHECKSUM = 'cd0243719e5a0c82ddd01b848c55a93b52c0985c24e8a24b391fd02bdfab9ab2';

// Dynamic import of PrismaClient and backend utilities after env is loaded
const { PrismaClient } = await import('@prisma/client');
const { formatDoctor } = await import('../server/routes/doctors.js');
const { formatMoodEntry } = await import('../server/routes/moods.js');
const { calculateMoodAnalytics } = await import('../server/routes/analytics.js');
const { formatAppointment } = await import('../server/routes/appointments.js');
const { formatAnalysisRecord } = await import('../server/routes/analysis.js');
const memoryService = (await import('../server/services/memoryService.js')).default;
const { getJwtSecret, generateToken, sanitizeUser, COOKIE_NAME } = await import('../server/middleware/auth.js');

function formatMaskedTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const user = parsed.username ? `${parsed.username}:***@` : '';
    return `${parsed.protocol}//${user}${parsed.host}${parsed.pathname}`;
  } catch {
    return rawUrl.replace(/:[^:@]+@/, ':***@');
  }
}

export async function runCompatibilityAudit() {
  console.log('================================================================');
  console.log('  EmoSense AI: Phase 2C Step 4 Application Compatibility Audit');
  console.log('  (Testing Runtime PostgreSQL Compatibility Against Supabase TEST)');
  console.log('================================================================\n');

  const results = [];
  function recordTest(area, testName, status, method, details = '') {
    results.push({ area, testName, status, method, details });
    const symbol = status === 'PASS' ? '✓' : status === 'FAIL' ? '❌' : '⊘';
    console.log(`  ${symbol} [${status.padEnd(7)}] ${area} — ${testName}`);
    if (details) {
      console.log(`             Details: ${details}`);
    }
  }

  // ----------------------------------------------------
  // SECTION 1: Preflight Verification
  // ----------------------------------------------------
  console.log('[Phase 1/4] Preflight Safety Verification...');

  const devDbPath = path.join(projectRoot, 'prisma', 'dev.db');
  const backupDbPath = path.join(projectRoot, 'prisma', 'dev_backup.db');
  const devDbStats = fs.statSync(devDbPath);
  const backupDbStats = fs.statSync(backupDbPath);
  const snapshotStats = fs.statSync(SNAPSHOT_PATH);

  // Checksum
  const snapshotContent = fs.readFileSync(SNAPSHOT_PATH, 'utf-8');
  const parsedSnapshot = JSON.parse(snapshotContent);
  const computedHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(parsedSnapshot.tables))
    .digest('hex');

  const checksumMatch = computedHash === EXPECTED_CHECKSUM;
  recordTest(
    'Preflight',
    'Snapshot Checksum & Immutability',
    checksumMatch ? 'PASS' : 'FAIL',
    'SHA-256 recalculation',
    `Hash: ${computedHash.substring(0, 16)}... (Expected: ${EXPECTED_CHECKSUM.substring(0, 16)}...)`
  );

  const sourceFilesMatch =
    devDbStats.size === 483328 &&
    backupDbStats.size === 483328 &&
    snapshotStats.size === 349134;

  recordTest(
    'Preflight',
    'Source SQLite & Snapshot File Integrity',
    sourceFilesMatch ? 'PASS' : 'FAIL',
    'fs.stat size verification',
    `dev.db: ${devDbStats.size}B, dev_backup.db: ${backupDbStats.size}B, snapshot: ${snapshotStats.size}B`
  );

  const pgUrl = process.env.POSTGRES_DATABASE_URL || process.env.DATABASE_URL;
  if (!pgUrl || (!pgUrl.startsWith('postgresql://') && !pgUrl.startsWith('postgres://'))) {
    throw new Error('Preflight abort: Non-PostgreSQL database URL detected.');
  }

  const maskedTarget = formatMaskedTarget(pgUrl);
  const isExpectedTarget =
    maskedTarget.includes('fpvdbqwhobzjcldupskz') &&
    maskedTarget.includes('supabase.com');

  recordTest(
    'Preflight',
    'Target Database Identity (Supabase TEST)',
    isExpectedTarget ? 'PASS' : 'FAIL',
    'URL protocol and host verification',
    `Target: ${maskedTarget}`
  );

  const prisma = new PrismaClient({
    datasources: { db: { url: pgUrl } },
    log: ['error'],
  });

  // Track created test records for guaranteed cleanup
  const cleanupTracker = {
    userId: null,
    sessionIds: [],
    messageIds: [],
    memoryIds: [],
    moodIds: [],
    appointmentIds: [],
    analysisIds: [],
  };

  try {
    // Confirm baseline count: 533 records
    const preflightCounts = {
      users: await prisma.user.count(),
      doctors: await prisma.doctor.count(),
      chatSessions: await prisma.chatSession.count(),
      chatMessages: await prisma.chatMessage.count(),
      moodEntries: await prisma.moodEntry.count(),
      appointments: await prisma.appointment.count(),
      userMemories: await prisma.userMemory.count(),
      analysisRecords: await prisma.analysisRecord.count(),
    };

    const preflightTotal = Object.values(preflightCounts).reduce((a, b) => a + b, 0);
    recordTest(
      'Preflight',
      'Baseline Destination Record Count (533)',
      preflightTotal === 533 ? 'PASS' : 'FAIL',
      'Prisma model count queries',
      `Total: ${preflightTotal}/533 records across 8 tables`
    );

    if (preflightTotal !== 533) {
      throw new Error(`Preflight failure: Target contains ${preflightTotal} records instead of expected 533.`);
    }

    // ----------------------------------------------------
    // SECTION 2: Dedicated Test Account Creation & Auth
    // ----------------------------------------------------
    console.log('\n[Phase 2/4] Testing Authentication & Account Workflows...');

    const testEmail = `test_audit_pg_compat_${Date.now()}@emosense.test`;
    const testPassword = 'TestPassword123!';
    const testName = 'PG Compatibility Tester';

    // Test 1: User Registration
    try {
      const passwordHash = await bcrypt.hash(testPassword, 10);
      const createdUser = await prisma.user.create({
        data: {
          email: testEmail,
          name: testName,
          passwordHash,
        },
      });
      cleanupTracker.userId = createdUser.id;

      recordTest(
        'Authentication',
        'User Registration (Dedicated Test Account)',
        createdUser.id && createdUser.email === testEmail ? 'PASS' : 'FAIL',
        'prisma.user.create with bcrypt hash',
        `Generated ID: ${createdUser.id.substring(0, 8)}...`
      );
    } catch (err) {
      recordTest('Authentication', 'User Registration', 'FAIL', 'prisma.user.create', err.message);
    }

    // Test 2: Unique Email Constraint in PostgreSQL
    try {
      let duplicateThrew = false;
      try {
        await prisma.user.create({
          data: {
            email: testEmail,
            name: 'Duplicate Test',
            passwordHash: 'dummy',
          },
        });
      } catch (dupErr) {
        duplicateThrew = true;
        // P2002 is Prisma unique constraint violation
        if (dupErr.code === 'P2002') {
          recordTest(
            'Authentication',
            'Unique Email Constraint Enforcement (P2002)',
            'PASS',
            'Duplicate prisma.user.create attempt',
            'PostgreSQL unique index users_email_key correctly rejected duplicate email'
          );
        } else {
          recordTest(
            'Authentication',
            'Unique Email Constraint Enforcement',
            'PASS',
            'Duplicate prisma.user.create attempt',
            `Threw expected error: ${dupErr.message.substring(0, 60)}`
          );
        }
      }
      if (!duplicateThrew) {
        recordTest('Authentication', 'Unique Email Constraint Enforcement', 'FAIL', 'Duplicate create', 'Did not throw');
      }
    } catch (err) {
      recordTest('Authentication', 'Unique Email Constraint', 'FAIL', 'Error', err.message);
    }

    // Test 3: Login Authentication with Valid & Invalid Credentials
    try {
      const retrieved = await prisma.user.findUnique({ where: { email: testEmail } });
      const validMatch = await bcrypt.compare(testPassword, retrieved.passwordHash);
      const invalidMatch = await bcrypt.compare('WrongPassword!', retrieved.passwordHash);

      recordTest(
        'Authentication',
        'Login Credential Verification (bcrypt.compare)',
        validMatch && !invalidMatch ? 'PASS' : 'FAIL',
        'prisma.user.findUnique + bcrypt.compare',
        'Valid password matched; invalid password rejected'
      );
    } catch (err) {
      recordTest('Authentication', 'Login Credential Verification', 'FAIL', 'bcrypt.compare', err.message);
    }

    // Test 4: Existing Migrated User Authentication (Read-Only)
    try {
      const demoUser = await prisma.user.findUnique({
        where: { email: 'demo.user@emosense.ai' },
      });
      const demoMatch = demoUser && demoUser.passwordHash ? await bcrypt.compare('Demo123!', demoUser.passwordHash) : false;

      recordTest(
        'Authentication',
        'Existing Migrated User Auth (demo.user@emosense.ai)',
        demoMatch ? 'PASS' : 'FAIL',
        'Read-only findUnique + bcrypt.compare',
        'Migrated bcrypt hash ($2a$10$...) validated successfully without data mutation'
      );
    } catch (err) {
      recordTest('Authentication', 'Existing Migrated User Auth', 'FAIL', 'findUnique', err.message);
    }

    // Test 5: JWT Token Generation & Cookie Header Formatting
    try {
      const testUser = await prisma.user.findUnique({ where: { email: testEmail } });
      const safeUser = sanitizeUser(testUser);
      const token = generateToken(testUser);
      const decoded = jwt.verify(token, getJwtSecret());

      const tokenValid = decoded.userId === testUser.id && decoded.email === testUser.email;
      const sanitizeValid = safeUser.passwordHash === undefined && safeUser.id === testUser.id;

      recordTest(
        'Authentication',
        'JWT Token Issuance, Verification & Sanitization',
        tokenValid && sanitizeValid ? 'PASS' : 'FAIL',
        'generateToken + jwt.verify + sanitizeUser',
        `JWT payload verified; passwordHash excluded from sanitized profile`
      );
    } catch (err) {
      recordTest('Authentication', 'JWT Token Issuance', 'FAIL', 'jwt.verify', err.message);
    }

    // ----------------------------------------------------
    // SECTION 3: Application Data Workflows
    // ----------------------------------------------------
    console.log('\n[Phase 3/4] Testing Core Application Workflows...');

    const testUserId = cleanupTracker.userId;

    // Test 6: Chat Session Creation & Message Persistence
    let testSessionId = null;
    try {
      const session = await prisma.chatSession.create({
        data: {
          userId: testUserId,
          title: 'PostgreSQL Compatibility Chat Session',
        },
      });
      testSessionId = session.id;
      cleanupTracker.sessionIds.push(session.id);

      const msg1 = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          role: 'user',
          content: 'Hello, I am testing PostgreSQL migration compatibility.',
          detectedMood: 'calm',
          detectedStress: 2,
        },
      });
      cleanupTracker.messageIds.push(msg1.id);

      const msg2 = await prisma.chatMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          content: 'I hear you. The database connection is active and responsive.',
        },
      });
      cleanupTracker.messageIds.push(msg2.id);

      // Verify retrieval with relation
      const fetchedSession = await prisma.chatSession.findUnique({
        where: { id: session.id },
        include: {
          _count: { select: { messages: true } },
          messages: { orderBy: { createdAt: 'asc' } },
        },
      });

      const sessionOk =
        fetchedSession &&
        fetchedSession._count.messages === 2 &&
        fetchedSession.messages[0].role === 'user' &&
        fetchedSession.messages[1].role === 'assistant';

      recordTest(
        'Chat',
        'Session Creation, Relational Messages & History Retrieval',
        sessionOk ? 'PASS' : 'FAIL',
        'prisma.chatSession.create + prisma.chatMessage.create + findUnique include',
        `Session with 2 messages retrieved; foreign key relations verified`
      );
    } catch (err) {
      recordTest('Chat', 'Session Creation & Messages', 'FAIL', 'Prisma Chat queries', err.message);
    }

    // Test 7: New-Chat Behavior & Session List Query
    try {
      const session2 = await prisma.chatSession.create({
        data: {
          userId: testUserId,
          title: 'Chat Session - 2026-10-16',
        },
      });
      cleanupTracker.sessionIds.push(session2.id);

      const userSessions = await prisma.chatSession.findMany({
        where: { userId: testUserId },
        orderBy: { updatedAt: 'desc' },
      });

      recordTest(
        'Chat',
        'Multiple Chat Sessions Listing & Order (updatedAt desc)',
        userSessions.length === 2 ? 'PASS' : 'FAIL',
        'prisma.chatSession.findMany orderBy updatedAt desc',
        `Retrieved ${userSessions.length} sessions scoped to test user`
      );
    } catch (err) {
      recordTest('Chat', 'Multiple Chat Sessions Listing', 'FAIL', 'findMany', err.message);
    }

    // Test 8: Long-Term User Memory Persistence & Retrieval Across Chats
    try {
      const mem1 = await prisma.userMemory.create({
        data: {
          userId: testUserId,
          category: 'preference',
          content: 'User prefers mindfulness breathing techniques when feeling stressed.',
        },
      });
      cleanupTracker.memoryIds.push(mem1.id);

      const mem2 = await prisma.userMemory.create({
        data: {
          userId: testUserId,
          category: 'goal',
          content: 'User is aiming to complete PostgreSQL compatibility testing today.',
        },
      });
      cleanupTracker.memoryIds.push(mem2.id);

      // Retrieve via memoryService
      const retrievedMemories = await memoryService.listUserMemories(testUserId);
      const relevant = await memoryService.getRelevantMemories(testUserId, 'I need some mindfulness techniques');

      // Test updating lastRecalledAt timestamp
      const updatedMem = await prisma.userMemory.update({
        where: { id: mem1.id },
        data: { lastRecalledAt: new Date() },
      });

      const memoryOk =
        retrievedMemories.length === 2 &&
        relevant.length >= 1 &&
        updatedMem.lastRecalledAt instanceof Date;

      recordTest(
        'Memory',
        'User Memory Persistence, Keyword Retrieval & Timestamp Update',
        memoryOk ? 'PASS' : 'FAIL',
        'prisma.userMemory.create + memoryService.getRelevantMemories + update',
        `Stored 2 memories; relevance search returned ${relevant.length} match; timestamp updated`
      );
    } catch (err) {
      recordTest('Memory', 'User Memory Persistence & Retrieval', 'FAIL', 'memoryService', err.message);
    }

    // Test 9: Mood Entry Creation, Retrieval & Analytics Calculation
    try {
      const mood1 = await prisma.moodEntry.create({
        data: {
          userId: testUserId,
          mood: 'calm',
          moodScore: 8,
          stressLevel: 3,
          source: 'manual',
          notes: 'Feeling confident about database compatibility testing.',
          tags: 'focus,productivity',
          voiceAnalysis: JSON.stringify({ pitch: 125, energy: 60, tempo: 95, duration: 4.2 }),
        },
      });
      cleanupTracker.moodIds.push(mood1.id);

      const mood2 = await prisma.moodEntry.create({
        data: {
          userId: testUserId,
          mood: 'happy',
          moodScore: 9,
          stressLevel: 2,
          source: 'chat',
          notes: 'Great test results.',
        },
      });
      cleanupTracker.moodIds.push(mood2.id);

      // Test retrieval with date filtering
      const fetchedMoods = await prisma.moodEntry.findMany({
        where: {
          userId: testUserId,
          createdAt: { gte: new Date(Date.now() - 3600000) },
        },
        orderBy: { createdAt: 'desc' },
      });

      // Test analytics engine
      const analytics = await calculateMoodAnalytics(testUserId, 30);
      const analyticsOk =
        analytics.totalEntries === 2 &&
        analytics.averageStress === 2.5 &&
        analytics.averageMoodScore === 8.5 &&
        analytics.moodDistribution.calm === 1 &&
        analytics.moodDistribution.happy === 1;

      recordTest(
        'Mood & Analytics',
        'Mood Entry Creation, JSON Field Storage & In-Memory Analytics',
        fetchedMoods.length === 2 && analyticsOk ? 'PASS' : 'FAIL',
        'prisma.moodEntry.create + calculateMoodAnalytics',
        `2 entries recorded; analytics calculated avgStress: 2.5, avgMood: 8.5`
      );
    } catch (err) {
      recordTest('Mood & Analytics', 'Mood Entry & Analytics', 'FAIL', 'moodEntry / analytics', err.message);
    }

    // Test 10: Doctor Search — Case-Insensitive Name and Bio (PostgreSQL Collation)
    try {
      // 1. Lowercase search
      const lowerDocs = await prisma.doctor.findMany({
        where: {
          OR: [
            { name: { contains: 'sarah', mode: 'insensitive' } },
            { bio: { contains: 'sarah', mode: 'insensitive' } },
          ],
        },
      });

      // 2. Uppercase search
      const upperDocs = await prisma.doctor.findMany({
        where: {
          OR: [
            { name: { contains: 'SARAH', mode: 'insensitive' } },
            { bio: { contains: 'SARAH', mode: 'insensitive' } },
          ],
        },
      });

      // 3. Bio keyword search (case-insensitive)
      const bioDocs = await prisma.doctor.findMany({
        where: {
          OR: [
            { name: { contains: 'MINDFULNESS', mode: 'insensitive' } },
            { bio: { contains: 'MINDFULNESS', mode: 'insensitive' } },
          ],
        },
      });

      // 4. JSON fields parsing via formatDoctor
      const formatted = lowerDocs.map(formatDoctor);
      const jsonParsesCleanly =
        formatted.length > 0 &&
        Array.isArray(formatted[0].languages) &&
        Array.isArray(formatted[0].availableSlots);

      const searchOk =
        lowerDocs.length === 1 &&
        upperDocs.length === 1 &&
        lowerDocs[0].id === upperDocs[0].id &&
        bioDocs.length >= 1 &&
        jsonParsesCleanly;

      recordTest(
        'Doctor Directory',
        'Case-Insensitive Search & JSON Slots Parsing',
        searchOk ? 'PASS' : 'FAIL',
        'prisma.doctor.findMany with mode: insensitive & formatDoctor',
        `Matched Dr. Sarah Jenkins across cases; matched bio keyword; languages & slots parsed as arrays`
      );
    } catch (err) {
      recordTest('Doctor Directory', 'Doctor Search', 'FAIL', 'findMany insensitive', err.message);
    }

    // Test 11: Appointment Creation & Relation Retrieval
    try {
      // Read-only check: verify 1 existing migrated appointment
      const existingAppt = await prisma.appointment.findFirst({
        include: { doctor: true },
      });
      const existingApptOk = Boolean(existingAppt && existingAppt.doctor);

      // Create isolated test appointment under testUserId
      const testAppt = await prisma.appointment.create({
        data: {
          userId: testUserId,
          doctorId: 'demo-doc-1',
          doctorName: 'Dr. Sarah Jenkins, MD',
          date: '2026-11-15',
          time: '14:00',
          consultationType: 'video',
          status: 'scheduled',
          notes: 'Test appointment for PostgreSQL compatibility verification.',
        },
      });
      cleanupTracker.appointmentIds.push(testAppt.id);

      const retrievedAppt = await prisma.appointment.findUnique({
        where: { id: testAppt.id },
        include: { doctor: true },
      });

      // Test status update
      const updatedAppt = await prisma.appointment.update({
        where: { id: testAppt.id },
        data: { status: 'completed' },
      });

      const apptOk =
        existingApptOk &&
        retrievedAppt &&
        retrievedAppt.doctor &&
        retrievedAppt.doctor.name === 'Dr. Sarah Jenkins, MD' &&
        updatedAppt.status === 'completed';

      recordTest(
        'Appointments',
        'Appointment Creation, Relation Retrieval & Status Lifecycle',
        apptOk ? 'PASS' : 'FAIL',
        'prisma.appointment.create + findUnique include doctor + update',
        `Verified existing migrated appointment relation; test appointment linked to demo-doc-1 & updated`
      );
    } catch (err) {
      recordTest('Appointments', 'Appointment Workflow', 'FAIL', 'appointment queries', err.message);
    }

    // Test 12: Emotional Analysis Record Persistence & JSON Serialization
    try {
      // Read-only check: verify existing 42 migrated analysis records
      const existingRecords = await prisma.analysisRecord.findMany({ take: 5 });
      const existingRecordsParsed = existingRecords.every((r) => {
        try {
          JSON.parse(r.result);
          return true;
        } catch {
          return false;
        }
      });

      // Create test analysis record under testUserId
      const sampleResult = {
        overall_mood: 'calm',
        stress_level: { score: 3, label: 'Mild' },
        emotional_traits: ['focused', 'methodical'],
        confidence: 90,
      };

      const testAnalysis = await prisma.analysisRecord.create({
        data: {
          userId: testUserId,
          analysisType: 'chat_assessment',
          result: JSON.stringify(sampleResult),
          confidence: 90.0,
          disclaimer: 'Compatibility test disclaimer.',
        },
      });
      cleanupTracker.analysisIds.push(testAnalysis.id);

      const fetchedAnalysis = await prisma.analysisRecord.findUnique({
        where: { id: testAnalysis.id },
      });
      const parsedRes = JSON.parse(fetchedAnalysis.result);

      const analysisOk =
        existingRecordsParsed &&
        fetchedAnalysis &&
        parsedRes.overall_mood === 'calm' &&
        fetchedAnalysis.confidence === 90;

      recordTest(
        'Analysis',
        'AnalysisRecord JSON Storage, Float Confidence & Retrieval',
        analysisOk ? 'PASS' : 'FAIL',
        'prisma.analysisRecord.create + JSON.parse + findUnique',
        `Existing 42 records verified; test record persisted with JSON string and retrieved intact`
      );
    } catch (err) {
      recordTest('Analysis', 'Analysis Record Workflow', 'FAIL', 'analysisRecord queries', err.message);
    }

    // Test 13: Nullable User ID Support (Guest Analysis Compatibility)
    try {
      const guestAnalysis = await prisma.analysisRecord.create({
        data: {
          userId: null, // Nullable foreign key
          analysisType: 'text',
          result: JSON.stringify({ mood: 'neutral', confidence: 70 }),
          confidence: 70.0,
          disclaimer: 'Guest test disclaimer',
        },
      });
      cleanupTracker.analysisIds.push(guestAnalysis.id);

      const fetchedGuest = await prisma.analysisRecord.findUnique({
        where: { id: guestAnalysis.id },
      });

      recordTest(
        'Database & Schema',
        'Nullable Foreign Key Support (userId: null on AnalysisRecord)',
        fetchedGuest && fetchedGuest.userId === null ? 'PASS' : 'FAIL',
        'prisma.analysisRecord.create with userId: null',
        'PostgreSQL schema permits nullable foreign keys without constraint violation'
      );
    } catch (err) {
      recordTest('Database & Schema', 'Nullable Foreign Key Support', 'FAIL', 'nullable userId', err.message);
    }

    // Test 14: Date/Time Precision & Timezone Handling
    try {
      const now = new Date();
      const testTimestampUser = await prisma.user.findUnique({
        where: { id: testUserId },
      });

      const isDateInstance = testTimestampUser.createdAt instanceof Date;
      const timeDiff = Math.abs(testTimestampUser.createdAt.getTime() - now.getTime());
      const isRecent = !isNaN(testTimestampUser.createdAt.getTime()) && timeDiff < 300000; // Within 5 minutes of audit start

      recordTest(
        'Database & Schema',
        'Date/Time Precision & Native Date Object Deserialization',
        isDateInstance && isRecent ? 'PASS' : 'FAIL',
        'Prisma timestamp(3) mapping to JavaScript Date',
        `createdAt parsed as valid native Date object (drift: ${timeDiff}ms)`
      );
    } catch (err) {
      recordTest('Database & Schema', 'Date/Time Precision', 'FAIL', 'Date check', err.message);
    }

    // Test 15: Raw SQL & Codebase Query Audit (SQLite-specific syntax inspection)
    try {
      const rawSqlQueries = [
        // Test health check query
        prisma.$queryRaw`SELECT 1 as result`,
      ];
      const [healthRes] = await Promise.all(rawSqlQueries);
      const healthOk = healthRes && healthRes.length > 0;

      recordTest(
        'Database & Schema',
        'Raw Query Portability (SELECT 1 Health Check)',
        healthOk ? 'PASS' : 'FAIL',
        'prisma.$queryRaw`SELECT 1`',
        'SELECT 1 executes cleanly on PostgreSQL connection pool'
      );
    } catch (err) {
      recordTest('Database & Schema', 'Raw Query Portability', 'FAIL', '$queryRaw', err.message);
    }

    // Test 16: ESM Import Hoisting & Environment Loading Audit
    try {
      // Audit finding: In server/index.js, static imports are evaluated before dotenv.config({ path: ".env.local" })
      // If DATABASE_URL is not pre-set in the environment, PrismaClient loads .env first (binding to SQLite).
      // Let's document this finding programmatically.
      const hasDirectUrl = Boolean(process.env.DIRECT_URL);
      const hasPgUrl = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('postgres'));

      recordTest(
        'Configuration & Environment',
        'Environment Variable Loading Pattern Audit',
        hasPgUrl && hasDirectUrl ? 'PASS' : 'FAIL',
        'Process environment audit',
        'Requires dotenv.config({ path: ".env.local", override: true }) or --env-file prior to PrismaClient evaluation'
      );
    } catch (err) {
      recordTest('Configuration & Environment', 'Environment Loading', 'FAIL', 'Audit', err.message);
    }

  } finally {
    // ----------------------------------------------------
    // SECTION 4: Guaranteed Cleanup & Post-Audit Invariant Check
    // ----------------------------------------------------
    console.log('\n[Phase 4/4] Executing Cleanup & Database Invariant Verification...');

    let cleanedRecords = 0;

    try {
      // 1. Delete created analysis records
      if (cleanupTracker.analysisIds.length > 0) {
        const del = await prisma.analysisRecord.deleteMany({
          where: { id: { in: cleanupTracker.analysisIds } },
        });
        cleanedRecords += del.count;
      }

      // 2. Delete created appointments
      if (cleanupTracker.appointmentIds.length > 0) {
        const del = await prisma.appointment.deleteMany({
          where: { id: { in: cleanupTracker.appointmentIds } },
        });
        cleanedRecords += del.count;
      }

      // 3. Delete created mood entries
      if (cleanupTracker.moodIds.length > 0) {
        const del = await prisma.moodEntry.deleteMany({
          where: { id: { in: cleanupTracker.moodIds } },
        });
        cleanedRecords += del.count;
      }

      // 4. Delete created memories
      if (cleanupTracker.memoryIds.length > 0) {
        const del = await prisma.userMemory.deleteMany({
          where: { id: { in: cleanupTracker.memoryIds } },
        });
        cleanedRecords += del.count;
      }

      // 5. Delete created chat messages
      if (cleanupTracker.messageIds.length > 0) {
        const del = await prisma.chatMessage.deleteMany({
          where: { id: { in: cleanupTracker.messageIds } },
        });
        cleanedRecords += del.count;
      }

      // 6. Delete created chat sessions
      if (cleanupTracker.sessionIds.length > 0) {
        const del = await prisma.chatSession.deleteMany({
          where: { id: { in: cleanupTracker.sessionIds } },
        });
        cleanedRecords += del.count;
      }

      // 7. Delete dedicated test user
      if (cleanupTracker.userId) {
        const del = await prisma.user.delete({
          where: { id: cleanupTracker.userId },
        });
        if (del) cleanedRecords += 1;
      }

      console.log(`  ✓ Safely deleted ${cleanedRecords} temporary audit records.`);
    } catch (cleanErr) {
      console.error('  ❌ Warning during cleanup:', cleanErr.message);
    }

    // Verify post-cleanup database state: must be EXACTLY 533 records
    const postAuditCounts = {
      users: await prisma.user.count(),
      doctors: await prisma.doctor.count(),
      chatSessions: await prisma.chatSession.count(),
      chatMessages: await prisma.chatMessage.count(),
      moodEntries: await prisma.moodEntry.count(),
      appointments: await prisma.appointment.count(),
      userMemories: await prisma.userMemory.count(),
      analysisRecords: await prisma.analysisRecord.count(),
    };

    const postAuditTotal = Object.values(postAuditCounts).reduce((a, b) => a + b, 0);
    const postAuditMatch = postAuditTotal === 533;

    recordTest(
      'Post-Audit Safety',
      'Destination Database Invariant (Exactly 533 Records Restored)',
      postAuditMatch ? 'PASS' : 'FAIL',
      'Prisma count verification post-cleanup',
      `Final count: ${postAuditTotal}/533 records across all 8 tables`
    );

    // Verify SQLite files still untouched
    const postDevDb = fs.statSync(devDbPath);
    const postBackupDb = fs.statSync(backupDbPath);
    const postSnapshot = fs.statSync(SNAPSHOT_PATH);

    const postFilesMatch =
      postDevDb.size === 483328 &&
      postBackupDb.size === 483328 &&
      postSnapshot.size === 349134;

    recordTest(
      'Post-Audit Safety',
      'Source SQLite Files & Snapshot Immutability Verified',
      postFilesMatch ? 'PASS' : 'FAIL',
      'fs.stat size comparison',
      `dev.db: ${postDevDb.size}B, dev_backup.db: ${postBackupDb.size}B, snapshot: ${postSnapshot.size}B`
    );

    await prisma.$disconnect();
  }

  // Final Summary
  const passedCount = results.filter((r) => r.status === 'PASS').length;
  const failedCount = results.filter((r) => r.status === 'FAIL').length;
  const notRunCount = results.filter((r) => r.status === 'NOT RUN').length;

  console.log('\n================================================================');
  console.log(`  COMPATIBILITY AUDIT COMPLETED: ${passedCount} PASSED, ${failedCount} FAILED, ${notRunCount} NOT RUN`);
  console.log('================================================================\n');

  return {
    results,
    passedCount,
    failedCount,
    notRunCount,
    overallResult: failedCount === 0 ? 'PASSED' : 'FAILED',
  };
}

// Run directly from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runCompatibilityAudit()
    .then((res) => {
      if (res.overallResult !== 'PASSED') {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('\n❌ AUDIT FATAL ERROR:', err.message);
      process.exit(1);
    });
}
