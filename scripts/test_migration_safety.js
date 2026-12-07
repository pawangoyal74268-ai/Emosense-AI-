// EmoSense AI — Phase 2B Remediation Safety & Guardrail Unit Tests
// Tests failure paths, input validation, checksum verification, email conflict detection,
// and field normalization in complete isolation WITHOUT connecting to or modifying any database.

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { getPostgresUrl, formatMaskedTarget, loadAndValidateSnapshot, detectEmailConflicts, importPostgresData } from './import_pg_data.js';
import { compareFieldValues } from './verify_migration.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;

function assert(condition, testName) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ PASS: ${testName}`);
  } else {
    failedTests++;
    console.error(`  ❌ FAIL: ${testName}`);
  }
}

function assertThrows(fn, expectedSubstr, testName) {
  totalTests++;
  try {
    fn();
    failedTests++;
    console.error(`  ❌ FAIL: ${testName} (Did not throw)`);
  } catch (err) {
    if (expectedSubstr && !err.message.includes(expectedSubstr)) {
      failedTests++;
      console.error(`  ❌ FAIL: ${testName} (Error message mismatch: "${err.message}")`);
    } else {
      passedTests++;
      console.log(`  ✓ PASS: ${testName}`);
    }
  }
}

async function runTests() {
  console.log('====================================================');
  console.log('  EmoSense AI: Migration Guardrails & Safety Test Suite');
  console.log('  (Isolated, Offline — Zero Database Connections)');
  console.log('====================================================\n');

  // ----------------------------------------------------
  // TEST SUITE 1: Connection Protocol Safety
  // ----------------------------------------------------
  console.log('[Suite 1/5] Testing URL and protocol validation...');

  assertThrows(
    () => getPostgresUrl('file:./prisma/dev.db'),
    'SAFETY ABORT: DATABASE_URL must start with',
    'Rejects SQLite file: protocol'
  );

  assertThrows(
    () => getPostgresUrl('mysql://root:pass@localhost:3306/db'),
    'SAFETY ABORT: DATABASE_URL must start with',
    'Rejects non-PostgreSQL (mysql:) protocol'
  );

  assertThrows(
    () => getPostgresUrl(''),
    'Missing PostgreSQL database URL',
    'Rejects empty URL'
  );

  assert(
    getPostgresUrl('postgresql://user:pass@host:5432/db') === 'postgresql://user:pass@host:5432/db',
    'Accepts valid postgresql:// URL'
  );

  assert(
    getPostgresUrl('postgres://user:pass@host:5432/db') === 'postgres://user:pass@host:5432/db',
    'Accepts valid postgres:// URL'
  );

  // Masking test (special characters in password)
  const masked1 = formatMaskedTarget('postgresql://admin:Secret@123!@db.host.com:5432/mydb');
  assert(!masked1.includes('Secret@123!'), 'formatMaskedTarget completely obscures complex password');
  assert(masked1.includes('admin:***@db.host.com:5432/mydb'), 'formatMaskedTarget preserves user, host, port, and dbname');

  // ----------------------------------------------------
  // TEST SUITE 2: Snapshot Integrity & Tamper Rejection
  // ----------------------------------------------------
  console.log('\n[Suite 2/5] Testing snapshot integrity and tamper resistance...');

  assertThrows(
    () => loadAndValidateSnapshot('c:/path/to/nonexistent_snapshot.json'),
    'Snapshot file not found',
    'Rejects non-existent snapshot path'
  );

  // Create temporary mock corrupted snapshot in memory / temp file
  const tempDir = path.join(projectRoot, 'prisma');
  const tempTamperedPath = path.join(tempDir, 'temp_tampered_test_snapshot.json');

  const validSnapshot = JSON.parse(fs.readFileSync(path.join(tempDir, 'migration_snapshot.json'), 'utf-8'));
  const tamperedSnapshot = {
    metadata: { ...validSnapshot.metadata },
    tables: {
      ...validSnapshot.tables,
      users: [...validSnapshot.tables.users, { id: 'fake-id', email: 'tampered@example.com' }]
    }
  };

  fs.writeFileSync(tempTamperedPath, JSON.stringify(tamperedSnapshot));

  try {
    assertThrows(
      () => loadAndValidateSnapshot(tempTamperedPath),
      'INTEGRITY FAILURE: Snapshot SHA-256 mismatch',
      'Detects tampered payload and rejects with INTEGRITY FAILURE'
    );
  } finally {
    if (fs.existsSync(tempTamperedPath)) fs.unlinkSync(tempTamperedPath);
  }

  // ----------------------------------------------------
  // TEST SUITE 3: Unique Constraint Conflict Detection
  // ----------------------------------------------------
  console.log('\n[Suite 3/5] Testing email unique conflict detection...');

  const snapshotUsers = [
    { id: 'user-uuid-1', email: 'alice@example.com' },
    { id: 'user-uuid-2', email: 'bob@example.com' }
  ];

  // Case A: Matching email but DIFFERENT ID (Conflict!)
  const conflictingTarget = [
    { id: 'different-uuid-999', email: 'alice@example.com' }
  ];
  const conflictsA = detectEmailConflicts(snapshotUsers, conflictingTarget);
  assert(
    conflictsA.length === 1 && conflictsA[0].email === 'alice@example.com',
    'Correctly catches conflicting email with differing primary key ID'
  );

  // Case B: Matching email with IDENTICAL ID (Safe idempotent re-run)
  const safeTarget = [
    { id: 'user-uuid-1', email: 'alice@example.com' }
  ];
  const conflictsB = detectEmailConflicts(snapshotUsers, safeTarget);
  assert(
    conflictsB.length === 0,
    'Allows existing user if primary key ID matches snapshot (idempotent)'
  );

  // Case C: Completely distinct emails (Safe)
  const distinctTarget = [
    { id: 'other-id', email: 'charlie@example.com' }
  ];
  const conflictsC = detectEmailConflicts(snapshotUsers, distinctTarget);
  assert(
    conflictsC.length === 0,
    'Allows non-overlapping emails'
  );

  // ----------------------------------------------------
  // TEST SUITE 4: Deep Field Normalization & Comparison
  // ----------------------------------------------------
  console.log('\n[Suite 4/5] Testing deep field normalization logic...');

  // Dates
  const isoStr = '2026-10-14T04:23:31.270Z';
  const dateObj = new Date(isoStr);
  assert(compareFieldValues(isoStr, dateObj, 'createdAt'), 'Normalizes ISO string vs Date object');
  assert(!compareFieldValues(isoStr, new Date('2026-10-15T00:00:00.000Z'), 'createdAt'), 'Detects date mismatch');

  // Floats
  assert(compareFieldValues(0.9, 0.90000001, 'confidence'), 'Normalizes floating-point epsilon differences');
  assert(!compareFieldValues(0.9, 0.7, 'confidence'), 'Detects float score mismatch');

  // Nulls
  assert(compareFieldValues(null, null, 'notes'), 'Normalizes null === null');
  assert(compareFieldValues(null, undefined, 'notes'), 'Normalizes null === undefined');
  assert(!compareFieldValues('some notes', null, 'notes'), 'Detects null vs string mismatch');

  // Booleans
  assert(compareFieldValues(true, true, 'isDemoRecord'), 'Matches boolean true === true');
  assert(!compareFieldValues(true, false, 'isDemoRecord'), 'Detects boolean mismatch');

  // Strings / JSON
  assert(compareFieldValues('  {"pitch": 120}  ', '{"pitch": 120}', 'voiceAnalysis'), 'Normalizes string whitespace trimming');
  assert(!compareFieldValues('user', 'assistant', 'role'), 'Detects role string mismatch');
  assert(compareFieldValues('project', 'project', 'category'), 'Accurately compares category without false date parsing');

  // Target confirmation requirement test (async)
  let threwConfirmError = false;
  try {
    await importPostgresData({
      execute: true,
      confirmTarget: false,
      pgUrl: 'postgresql://test:test@localhost:5432/testdb'
    });
  } catch (err) {
    if (err.message.includes('PREFLIGHT SAFETY ABORT: Live execution requires explicit destination confirmation')) {
      threwConfirmError = true;
    }
  }
  assert(threwConfirmError, 'importPostgresData refuses to execute without --confirm-target');

  // ----------------------------------------------------
  // TEST SUITE 5: Source Database & Snapshot Immutability
  // ----------------------------------------------------
  console.log('\n[Suite 5/5] Checking source database and snapshot immutability...');

  const devDbPath = path.join(projectRoot, 'prisma', 'dev.db');
  const backupDbPath = path.join(projectRoot, 'prisma', 'dev_backup.db');
  const snapshotPath = path.join(projectRoot, 'prisma', 'migration_snapshot.json');

  const devDbStats = fs.statSync(devDbPath);
  const backupDbStats = fs.statSync(backupDbPath);
  const snapshotStats = fs.statSync(snapshotPath);

  assert(devDbStats.size === 483328, 'Primary SQLite database size remains 483,328 bytes');
  assert(backupDbStats.size === 483328, 'Backup SQLite database size remains 483,328 bytes');
  assert(snapshotStats.size === 349134, 'Migration snapshot size remains 349,134 bytes');

  const snapshotContent = fs.readFileSync(snapshotPath, 'utf-8');
  const parsed = JSON.parse(snapshotContent);
  const rehashed = crypto.createHash('sha256').update(JSON.stringify(parsed.tables)).digest('hex');
  assert(
    rehashed === 'cd0243719e5a0c82ddd01b848c55a93b52c0985c24e8a24b391fd02bdfab9ab2',
    'Snapshot SHA-256 payload checksum matches cd0243... exactly'
  );

  console.log('\n====================================================');
  console.log(`  TEST RESULTS: ${passedTests} PASSED, ${failedTests} FAILED (Total: ${totalTests})`);
  console.log('====================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test runner fatal error:', err);
  process.exit(1);
});
