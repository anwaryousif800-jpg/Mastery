import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWarningHistory,
  computeStaggeredEntryDelay,
  evaluateProctorPolicy,
  isUpdateAvailable,
} from '../src/lib/proctoring.ts';
import { buildStudentLoginEmail } from '../src/lib/firebase-email.ts';
import { seededShuffle } from '../src/lib/utils.ts';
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

test('low-battery shutdown before exit is excused when reconnected or critically low', () => {
  const decision = evaluateProctorPolicy({
    eventType: 'app_exit_return',
    warningsUsed: 1,
    maxWarnings: 3,
    durationAwayMs: 65_000,
    isNativeMobile: true,
    signals: {
      batteryLevelBefore: 6,
      batteryChargingBefore: false,
      batteryLevelNow: 10,
      batteryChargingNow: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(decision.action, 'allow_call_grace');
  assert.equal(decision.classification, 'excuse_battery');
  assert.equal(decision.nextWarningsCount, 1);
});

test('network drop or very slow connection is excused without deducting a warning', () => {
  const offlineDecision = evaluateProctorPolicy({
    eventType: 'app_exit_return',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 25_000,
    signals: {
      wasOfflineDuringAway: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(offlineDecision.action, 'allow_call_grace');
  assert.equal(offlineDecision.classification, 'excuse_network');

  const slowDecision = evaluateProctorPolicy({
    eventType: 'visibility_hidden',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 12_000,
    signals: {
      connectionEffectiveType: 'slow-2g',
      previousGraceCount: 1,
    },
  });
  assert.equal(slowDecision.action, 'allow_call_grace');
  assert.equal(slowDecision.classification, 'excuse_network');
});

test('audio interruption during incoming call is excused even with prior non-grace warning', () => {
  const decision = evaluateProctorPolicy({
    eventType: 'app_background',
    warningsUsed: 1,
    maxWarnings: 3,
    durationAwayMs: 18_000,
    isNativeMobile: true,
    signals: {
      audioInterrupted: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(decision.action, 'allow_call_grace');
  assert.equal(decision.classification, 'excuse_call');
  assert.equal(decision.nextWarningsCount, 1);
});

test('multi-tab violation is never excused even during network or battery issues', () => {
  const decision = evaluateProctorPolicy({
    eventType: 'multi_tab',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 0,
    signals: {
      multiTabDetected: true,
      wasOfflineDuringAway: true,
      batteryLevelBefore: 5,
      batteryChargingBefore: false,
      batteryChargingNow: true,
      audioInterrupted: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(decision.action, 'warn');
  assert.equal(decision.classification, 'multi_tab');
  assert.equal(decision.nextWarningsCount, 1);
});

test('intentional exit with healthy signals warns then disqualifies, and grace limit caps at 2', () => {
  const intentional = evaluateProctorPolicy({
    eventType: 'app_exit_return',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 20_000,
    isNativeMobile: true,
    signals: {
      isOnline: true,
      batteryLevelBefore: 80,
      batteryLevelNow: 79,
      batteryChargingBefore: false,
      audioInterrupted: false,
      previousGraceCount: 0,
    },
  });
  assert.equal(intentional.action, 'warn');
  assert.equal(intentional.classification, 'intentional_exit');
  assert.equal(intentional.nextWarningsCount, 1);

  const graceExhausted = evaluateProctorPolicy({
    eventType: 'app_exit_return',
    warningsUsed: 1,
    maxWarnings: 2,
    durationAwayMs: 20_000,
    signals: {
      wasOfflineDuringAway: true,
      previousGraceCount: 2,
    },
  });
  assert.equal(graceExhausted.action, 'disqualify');
  assert.equal(graceExhausted.classification, 'intentional_exit');
  assert.equal(graceExhausted.nextWarningsCount, 2);
});

test('appendWarningHistory includes clear Arabic classification labels for teachers', () => {
  let h = '';
  h = appendWarningHistory(h, {
    reason: 'انقطع النت',
    action: 'allow_call_grace',
    classification: 'excuse_network',
    atIso: '2026-12-01T10:00:00.000Z',
  });
  h = appendWarningHistory(h, {
    reason: 'بطارية منخفضة',
    action: 'allow_call_grace',
    classification: 'excuse_battery',
    atIso: '2026-12-01T10:01:00.000Z',
  });
  h = appendWarningHistory(h, {
    reason: 'مكالمة',
    action: 'allow_call_grace',
    classification: 'excuse_call',
    atIso: '2026-12-01T10:02:00.000Z',
  });
  h = appendWarningHistory(h, {
    reason: 'تبويب آخر',
    action: 'warn',
    classification: 'multi_tab',
    atIso: '2026-12-01T10:03:00.000Z',
  });
  h = appendWarningHistory(h, {
    reason: 'خروج متكرر',
    action: 'disqualify',
    classification: 'intentional_exit',
    atIso: '2026-12-01T10:04:00.000Z',
  });
  assert.ok(h.includes('عذر نت'));
  assert.ok(h.includes('عذر بطارية'));
  assert.ok(h.includes('عذر مكالمة'));
  assert.ok(h.includes('تبويب ثانٍ'));
  assert.ok(h.includes('استبعاد (خروج متعمد)'));
});

test('seededShuffle is deterministic and gives distinct orders for anagram and sequential student codes', () => {
  const items = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9', 'Q10'];

  const a1 = seededShuffle(items, 'ST-12:quiz_1:attempt_1');
  const a2 = seededShuffle(items, 'ST-12:quiz_1:attempt_1');
  assert.deepEqual(a1, a2);

  // Equal charCodeAt sums that used to collide identically under the old shuffle
  const anagramA = seededShuffle(items, 'ST-12:quiz_1:attempt_1');
  const anagramB = seededShuffle(items, 'ST-21:quiz_1:attempt_1');
  assert.notDeepEqual(anagramA, anagramB);

  const sumA = seededShuffle(items, '102');
  const sumB = seededShuffle(items, '111');
  const sumC = seededShuffle(items, '201');
  assert.notDeepEqual(sumA, sumB);
  assert.notDeepEqual(sumB, sumC);

  // Different attempts for the same student must also produce different orders
  const attempt1 = seededShuffle(items, 'uid_abc:ST-101:quiz_1:attempt_1');
  const attempt2 = seededShuffle(items, 'uid_abc:ST-101:quiz_1:attempt_2');
  assert.notDeepEqual(attempt1, attempt2);

  // 20 sequential students should get high diversity (at least 18 unique orders)
  const uniqueOrders = new Set<string>();
  for (let i = 100; i < 120; i++) {
    uniqueOrders.add(seededShuffle(items, `uid_${i}:ST-${i}:quiz_1:attempt_1`).join(','));
  }
  assert.ok(uniqueOrders.size >= 18, `expected >= 18 unique orders, got ${uniqueOrders.size}`);
});

test('active VoIP call (WhatsApp/Messenger) is never excused even on first try with audio/network signals', () => {
  const firstWarn = evaluateProctorPolicy({
    eventType: 'active_call',
    warningsUsed: 0,
    maxWarnings: 2,
    durationAwayMs: 0,
    isNativeMobile: true,
    signals: {
      activeCallDetected: true,
      callKind: 'voip',
      audioInterrupted: true,
      wasOfflineDuringAway: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(firstWarn.action, 'warn');
  assert.equal(firstWarn.classification, 'active_call');
  assert.equal(firstWarn.nextWarningsCount, 1);

  const secondDisqualify = evaluateProctorPolicy({
    eventType: 'app_background',
    warningsUsed: 1,
    maxWarnings: 2,
    durationAwayMs: 5000,
    isNativeMobile: true,
    signals: {
      activeCallDetected: true,
      callKind: 'voip',
      audioInterrupted: true,
      previousGraceCount: 0,
    },
  });
  assert.equal(secondDisqualify.action, 'disqualify');
  assert.equal(secondDisqualify.classification, 'active_call');
  assert.equal(secondDisqualify.nextWarningsCount, 2);

  const history = appendWarningHistory('', {
    reason: 'مكالمة واتساب',
    action: 'warn',
    classification: 'active_call',
    atIso: '2026-12-27T10:00:00.000Z',
  });
  assert.ok(history.includes('مكالمة نشطة'));
});
