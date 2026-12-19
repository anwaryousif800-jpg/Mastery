import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWarningHistory,
  computeStaggeredEntryDelay,
  evaluateProctorPolicy,
  isUpdateAvailable,
} from '../src/lib/proctoring.ts';
import { buildStudentLoginEmail } from '../src/lib/firebase-email.ts';
import {
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  isTimestampWrapper,
  pickAllowedKeys,
  validateBackupPayload,
} from '../src/lib/backupValidation.ts';

test('incoming brief phone call on native mobile grants grace on first interruption', () => {
  const decision = evaluateProctorPolicy({
    eventType: 'app_background',
    warningsUsed: 0,
    maxWarnings: 3,
    durationAwayMs: 6500,
    isNativeMobile: true,
  });
  assert.equal(decision.action, 'allow_call_grace');
  assert.equal(decision.nextWarningsCount, 0);
});

test('tab switching increments warnings until configured maxWarnings then disqualifies', () => {
  const first = evaluateProctorPolicy({
    eventType: 'visibility_hidden',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 15000,
    isNativeMobile: false,
  });
  assert.equal(first.action, 'warn');
  assert.equal(first.nextWarningsCount, 1);

  const second = evaluateProctorPolicy({
    eventType: 'visibility_hidden',
    warningsUsed: 1,
    maxWarnings: 2,
    durationAwayMs: 15000,
    isNativeMobile: false,
  });
  assert.equal(second.action, 'disqualify');
  assert.equal(second.nextWarningsCount, 2);
});

test('staggered entry delay is deterministic and bounded by batch window', () => {
  const a = computeStaggeredEntryDelay('ST-101', 10);
  const b = computeStaggeredEntryDelay('ST-101', 10);
  assert.equal(a, b);
  assert.ok(a >= 2 && a <= 10);
  assert.equal(computeStaggeredEntryDelay('ST-101', 0), 0);
});

test('APK update check detects higher remote versionCode only', () => {
  assert.equal(isUpdateAvailable(1, 2), true);
  assert.equal(isUpdateAvailable(2, 2), false);
  assert.equal(isUpdateAvailable(3, 2), false);
  assert.equal(isUpdateAvailable(1, 0), false);
});

test('warning history stays bounded under Firestore maxLength', () => {
  let history = '';
  for (let i = 0; i < 60; i++) {
    history = appendWarningHistory(history, {
      reason: `مغادرة مؤقتة رقم ${i} لاختبار حدود الطول المسموح`,
      action: i === 0 ? 'allow_call_grace' : 'warn',
      atIso: '2026-12-01T10:20:30.000Z',
    });
  }
  assert.ok(history.length <= 1950);
});

test('student login email normalizes usernames safely', () => {
  assert.equal(buildStudentLoginEmail(' Ahmed_101 '), 'ahmed_101@student.itqan.app');
  assert.equal(buildStudentLoginEmail('User@School.edu'), 'user@school.edu');
});

test('backup payload validator accepts valid export and rejects malformed data', () => {
  const validPayload = {
    format: BACKUP_FORMAT_ID,
    version: BACKUP_FORMAT_VERSION,
    exportedAt: '2026-12-19T00:00:00.000Z',
    exportedByEmail: 'admin@example.com',
    data: {
      approved_teachers: [{ id: 'teacher@example.com', data: { name: 'أحمد' } }],
      teachers: [],
      settings: [],
      students: [{ id: 'stu_1', data: { name: 'سارة' } }],
      question_bank: [],
      quizzes: [{ id: 'quiz_1', data: { title: 'اختبار' } }],
      quiz_questions: [{ id: 'q_1', parentId: 'quiz_1', data: { questionText: 'سؤال' } }],
      quiz_assignments: [],
      submissions: [],
      submission_answers: [],
      notifications: [],
      app_releases: [],
    },
  };
  const ok = validateBackupPayload(validPayload);
  assert.equal(ok.valid, true);
  assert.equal(ok.totalDocs, 4);

  const badFormat = validateBackupPayload({ format: 'other', version: 1, data: {} });
  assert.equal(badFormat.valid, false);
  assert.ok(badFormat.errors.length > 0);

  const badChild = validateBackupPayload({
    ...validPayload,
    data: {
      ...validPayload.data,
      quiz_questions: [{ id: 'q_1', data: { questionText: 'بدون أب' } }],
    },
  });
  assert.equal(badChild.valid, false);
});

test('timestamp wrapper detection and allowed-key filtering work cleanly', () => {
  assert.equal(isTimestampWrapper({ __itqanType: 'timestamp', iso: '2026-12-19T00:00:00Z' }), true);
  assert.equal(isTimestampWrapper('2026-12-19T00:00:00Z'), false);
  assert.deepEqual(pickAllowedKeys({ a: 1, b: 2, c: undefined, secret: 9 }, ['a', 'c']), { a: 1 });
});

