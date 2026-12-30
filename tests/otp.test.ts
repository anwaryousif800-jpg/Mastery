import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeChallengeId,
  generateOtpCode,
  hashOtpValue,
  isSyntheticStudentEmail,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  resolveOtpRecipientEmail,
} from '../api/auth/student-otp-request.ts';
import {
  evaluateOtpChallenge,
  verifyOtpHash,
} from '../api/auth/student-otp-reset.ts';
import {
  isValidOptionalPhone,
  isValidOtpCode,
  isValidResetPassword,
  maskEmailAddress,
  maskPhoneNumber,
  normalizePhoneNumber,
} from '../src/lib/studentContact.ts';

const TEST_SECRET = 'unit-test-hmac-secret-at-least-32-chars';

test('generateOtpCode returns a 6-digit numeric string', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateOtpCode();
    assert.match(code, /^\d{6}$/);
  }
});

test('OTP hash verification accepts matching code and rejects tampered code or salt', () => {
  const otp = '482913';
  const salt = 'salt_alpha_1234';
  const digest = hashOtpValue(otp, salt, TEST_SECRET);

  assert.equal(verifyOtpHash(otp, salt, digest, TEST_SECRET), true);
  assert.equal(verifyOtpHash('482914', salt, digest, TEST_SECRET), false);
  assert.equal(verifyOtpHash(otp, 'wrong_salt', digest, TEST_SECRET), false);
  assert.equal(verifyOtpHash(otp, salt, digest, 'different-secret-key'), false);
  assert.equal(verifyOtpHash('12345', salt, digest, TEST_SECRET), false);
});

test('evaluateOtpChallenge enforces expiry, single-use, and max attempts lockout', () => {
  const now = 1_700_000_000_000;
  const otp = '619204';
  const salt = 'challenge_salt';
  const challenge = {
    studentUid: 'stu_1',
    otpHash: hashOtpValue(otp, salt, TEST_SECRET),
    salt,
    createdAtMs: now,
    expiresAtMs: now + OTP_TTL_MS,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    used: false,
  };

  assert.deepEqual(
    evaluateOtpChallenge({ challenge, otp, secret: TEST_SECRET, nowMs: now + 1000 }),
    { ok: true }
  );

  // Wrong code increments attempt without locking until max attempts reached
  const mismatch = evaluateOtpChallenge({
    challenge,
    otp: '000000',
    secret: TEST_SECRET,
    nowMs: now + 1000,
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.equal(mismatch.code, 'mismatch');
    assert.equal(mismatch.nextAttempts, 1);
    assert.equal(mismatch.shouldLock, false);
  }

  // Fifth wrong code triggers lock
  const lockStep = evaluateOtpChallenge({
    challenge: { ...challenge, attempts: OTP_MAX_ATTEMPTS - 1 },
    otp: '000000',
    secret: TEST_SECRET,
    nowMs: now + 1000,
  });
  assert.equal(lockStep.ok, false);
  if (!lockStep.ok) {
    assert.equal(lockStep.code, 'locked');
    assert.equal(lockStep.shouldLock, true);
  }

  // Expired challenge rejected
  const expired = evaluateOtpChallenge({
    challenge,
    otp,
    secret: TEST_SECRET,
    nowMs: now + OTP_TTL_MS + 1,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'expired');

  // Replayed/used challenge rejected
  const used = evaluateOtpChallenge({
    challenge: { ...challenge, used: true },
    otp,
    secret: TEST_SECRET,
    nowMs: now + 1000,
  });
  assert.equal(used.ok, false);
  if (!used.ok) assert.equal(used.code, 'used');
});

test('challenge IDs isolate production and beta channels', () => {
  const prodId = computeChallengeId('student_abc', 'production');
  const betaId = computeChallengeId('student_abc', 'beta');
  assert.notEqual(prodId, betaId);
  assert.match(prodId, /^[a-f0-9]{64}$/);
});

test('phone normalization, validation, and contact masking helpers work cleanly', () => {
  assert.equal(normalizePhoneNumber(' +20 101-234-5678 '), '+201012345678');
  assert.equal(normalizePhoneNumber('010 1234 5678'), '01012345678');
  assert.equal(isValidOptionalPhone(''), true);
  assert.equal(isValidOptionalPhone('+201012345678'), true);
  assert.equal(isValidOptionalPhone('1234'), false);
  assert.equal(maskEmailAddress('ahmed.ali@gmail.com'), 'ah***@gmail.com');
  assert.equal(maskPhoneNumber('+201012345678'), '+20****678');
  assert.equal(isValidOtpCode('123456'), true);
  assert.equal(isValidOtpCode('12ab56'), false);
  assert.equal(isValidResetPassword('secret1'), true);
  assert.equal(isValidResetPassword('12345'), false);
});

test('resolveOtpRecipientEmail prioritizes optional contactEmail and ignores synthetic platform emails', () => {
  assert.equal(isSyntheticStudentEmail('ahmed_101@student.itqan.app'), true);
  assert.equal(isSyntheticStudentEmail('ahmed@itqan.app'), true);
  assert.equal(isSyntheticStudentEmail('ahmed@gmail.com'), false);

  assert.equal(
    resolveOtpRecipientEmail({
      contactEmail: 'Student.Real@Gmail.com',
      email: 'ahmed_101@student.itqan.app',
    }),
    'student.real@gmail.com'
  );
  assert.equal(
    resolveOtpRecipientEmail({
      contactEmail: '',
      email: 'real.login@yahoo.com',
    }),
    'real.login@yahoo.com'
  );
  assert.equal(
    resolveOtpRecipientEmail({
      contactEmail: '',
      email: 'ahmed_101@student.itqan.app',
    }),
    ''
  );
});
