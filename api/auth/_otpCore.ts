import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

export type AppChannel = 'production' | 'beta';

export interface ReqLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, unknown>;
  socket?: { remoteAddress?: string };
  ip?: string;
}

export interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ResLike;
  json: (data: unknown) => unknown;
  end: () => unknown;
}

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds

const DEFAULT_ALLOWED_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
  'https://mastery-steel.vercel.app',
];

function getAllowedOrigins(): Set<string> {
  const extra = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
}

export function applyStrictCorsAndHeaders(req: ReqLike, res: ResLike): boolean {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader.trim() : '';
  if (origin && getAllowedOrigins().has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

export function getClientIp(req: ReqLike): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = typeof fwd === 'string' ? fwd.split(',')[0].trim() : '';
  return raw || req.ip || req.socket?.remoteAddress || 'unknown';
}

const otpRateBuckets = new Map<string, number[]>();

export function checkRateLimit(bucket: string, key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const fullKey = `${bucket}:${key}`;
  const recent = (otpRateBuckets.get(fullKey) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    otpRateBuckets.set(fullKey, recent);
    return false;
  }
  recent.push(now);
  otpRateBuckets.set(fullKey, recent);
  if (otpRateBuckets.size > 5000) {
    for (const [k, list] of otpRateBuckets.entries()) {
      const alive = list.filter((ts) => now - ts < windowMs);
      if (alive.length === 0) otpRateBuckets.delete(k);
      else otpRateBuckets.set(k, alive);
    }
  }
  return true;
}

export function resolveAppChannel(raw: unknown): AppChannel {
  const value = String(raw || '').trim().toLowerCase();
  return value === 'beta' || value === 'staging' ? 'beta' : 'production';
}

export function collectionForChannel(base: string, channel: AppChannel): string {
  return channel === 'beta' ? `beta_${base}` : base;
}

// ============================================
// Pure OTP Cryptography & Challenge Evaluation
// ============================================
export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpValue(otp: string, salt: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${salt}:${String(otp || '').trim()}`)
    .digest('hex');
}

export function verifyOtpHash(otp: string, salt: string, expectedHash: string, secret: string): boolean {
  const cleanOtp = String(otp || '').trim();
  if (!/^\d{6}$/.test(cleanOtp) || !salt || !expectedHash || !secret) return false;
  const computed = hashOtpValue(cleanOtp, salt, secret);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function computeChallengeId(studentUid: string, channel: AppChannel): string {
  return crypto.createHash('sha256').update(`${channel}:${studentUid}`).digest('hex');
}

export interface StoredOtpChallenge {
  studentUid: string;
  otpHash: string;
  salt: string;
  expiresAtMs: number;
  createdAtMs: number;
  attempts: number;
  maxAttempts: number;
  used: boolean;
}

export interface ChallengeDecision {
  ok: boolean;
  code?: 'missing' | 'used' | 'expired' | 'locked' | 'mismatch';
  nextAttempts?: number;
  shouldLock?: boolean;
}

export function evaluateOtpChallenge(params: {
  challenge: StoredOtpChallenge | null;
  otp: string;
  secret: string;
  nowMs: number;
}): ChallengeDecision {
  const { challenge, otp, secret, nowMs } = params;
  if (!challenge) {
    return { ok: false, code: 'missing', nextAttempts: 0, shouldLock: false };
  }
  if (challenge.used) {
    return { ok: false, code: 'used', nextAttempts: challenge.attempts, shouldLock: true };
  }
  if (challenge.attempts >= challenge.maxAttempts) {
    return { ok: false, code: 'locked', nextAttempts: challenge.attempts, shouldLock: true };
  }
  if (nowMs >= challenge.expiresAtMs) {
    return { ok: false, code: 'expired', nextAttempts: challenge.attempts, shouldLock: true };
  }
  const matches = verifyOtpHash(otp, challenge.salt, challenge.otpHash, secret);
  if (!matches) {
    const nextAttempts = challenge.attempts + 1;
    const shouldLock = nextAttempts >= challenge.maxAttempts;
    return { ok: false, code: shouldLock ? 'locked' : 'mismatch', nextAttempts, shouldLock };
  }
  return { ok: true };
}

// ============================================
// Service Account & Google REST Helpers
// (Mirrors api/admin/broadcast-push.ts pattern)
// ============================================
export interface ParsedServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

function escapeControlCharsInsideJsonStrings(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        // drop raw CR inside JSON strings
      } else {
        out += ch;
      }
    } else {
      out += ch;
      if (ch === '"') inString = true;
    }
  }
  return out;
}

export function getServiceAccount(channel: AppChannel): ParsedServiceAccount | null {
  const raw = (
    channel === 'beta'
      ? process.env.FIREBASE_STAGING_SERVICE_ACCOUNT_JSON ||
        process.env.FCM_BETA_SERVICE_ACCOUNT_JSON ||
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
        process.env.FCM_SERVICE_ACCOUNT_JSON ||
        ''
      : process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
        process.env.FCM_SERVICE_ACCOUNT_JSON ||
        ''
  )
    .replace(/^\uFEFF/, '')
    .trim();

  if (!raw) return null;

  const candidates: string[] = [raw];
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
    candidates.push(raw.slice(1, -1).trim());
  }
  if (!raw.startsWith('{') && !raw.startsWith('"') && !raw.startsWith("'")) {
    try {
      const decoded = Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) candidates.push(decoded);
    } catch {
      // ignore invalid base64
    }
  }
  if (raw.includes('\\"')) {
    candidates.push(raw.replace(/\\"/g, '"'));
  }

  let parsed: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    for (const attempt of [candidate, escapeControlCharsInsideJsonStrings(candidate)]) {
      try {
        let value: unknown = JSON.parse(attempt);
        if (typeof value === 'string') value = JSON.parse(value);
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          parsed = value as Record<string, unknown>;
          break;
        }
      } catch {
        // try next format
      }
    }
    if (parsed) break;
  }

  if (!parsed) return null;
  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  if (!projectId || !clientEmail || !rawKey) return null;

  return {
    projectId,
    clientEmail,
    privateKey: rawKey.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim(),
  };
}

export function getOtpHmacSecret(sa: ParsedServiceAccount): string {
  const configured = String(process.env.OTP_HMAC_SECRET || '').trim();
  if (configured.length >= 16) return configured;
  // Derive a strong 256-bit domain-separated key from the server-only service account key
  return crypto
    .createHmac('sha256', sa.privateKey)
    .update('itqan-student-password-otp-v1')
    .digest('hex');
}

function getFirestoreDatabaseId(): string {
  const fromEnv = String(process.env.FIREBASE_DATABASE_ID || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { firestoreDatabaseId?: string };
      if (typeof cfg.firestoreDatabaseId === 'string' && cfg.firestoreDatabaseId.trim()) {
        return cfg.firestoreDatabaseId.trim();
      }
    }
  } catch {
    // fallback to default database
  }
  return 'ai-studio-7b056376-6666-4af6-9b42-4e90cf388f97';
}

export async function getGoogleAccessToken(sa: ParsedServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: [
        'https://www.googleapis.com/auth/datastore',
        'https://www.googleapis.com/auth/identitytoolkit',
      ].join(' '),
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');

  const unsigned = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(sa.privateKey).toString('base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) throw new Error(`OAUTH_HTTP_${res.status}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('NO_ACCESS_TOKEN');
  return data.access_token;
}

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
  booleanValue?: boolean;
}

interface FirestoreDocument {
  name?: string;
  fields?: Record<string, FirestoreFieldValue>;
}

function strField(doc: FirestoreDocument | undefined, key: string): string {
  return doc?.fields?.[key]?.stringValue?.trim() || '';
}

function intField(doc: FirestoreDocument | undefined, key: string): number {
  const raw = doc?.fields?.[key]?.integerValue;
  const num = raw !== undefined ? Number(raw) : 0;
  return Number.isFinite(num) ? num : 0;
}

function boolField(doc: FirestoreDocument | undefined, key: string): boolean {
  return doc?.fields?.[key]?.booleanValue === true;
}

export interface StudentMatch {
  uid: string;
  name: string;
  username: string;
  code: string;
  email: string;
  contactEmail: string;
  phone: string;
}

const SYNTHETIC_STUDENT_DOMAINS = ['@student.itqan.app', '@itqan.app'];
const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isSyntheticStudentEmail(email: string): boolean {
  const lower = String(email || '').trim().toLowerCase();
  return SYNTHETIC_STUDENT_DOMAINS.some((domain) => lower.endsWith(domain));
}

export function resolveOtpRecipientEmail(student: Pick<StudentMatch, 'contactEmail' | 'email'>): string {
  const optionalEmail = String(student.contactEmail || '').trim().toLowerCase();
  if (optionalEmail && BASIC_EMAIL_RE.test(optionalEmail) && !isSyntheticStudentEmail(optionalEmail)) {
    return optionalEmail;
  }
  const loginEmail = String(student.email || '').trim().toLowerCase();
  if (loginEmail && BASIC_EMAIL_RE.test(loginEmail) && !isSyntheticStudentEmail(loginEmail)) {
    return loginEmail;
  }
  return '';
}

function normalizeDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

function phoneMatches(storedPhone: string, queryRaw: string): boolean {
  const qDigits = normalizeDigits(queryRaw);
  const sDigits = normalizeDigits(storedPhone);
  if (qDigits.length < 8 || sDigits.length < 8) return false;
  if (qDigits === sDigits) return true;
  // Support matching local Egyptian/Arab phone formats (e.g. +2010... vs 010...)
  const tailLen = 10;
  if (qDigits.length >= tailLen && sDigits.length >= tailLen) {
    return qDigits.slice(-tailLen) === sDigits.slice(-tailLen);
  }
  return false;
}

export async function findStudentByIdentifier(params: {
  sa: ParsedServiceAccount;
  accessToken: string;
  channel: AppChannel;
  identifier: string;
}): Promise<StudentMatch | null> {
  const { sa, accessToken, channel, identifier } = params;
  const cleanId = identifier.trim();
  const cleanLower = cleanId.toLowerCase();
  if (!cleanId) return null;

  const databaseId = getFirestoreDatabaseId();
  const collectionId = collectionForChannel('students', channel);
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents:runQuery`;

  // Run indexed equality queries first for speed & low reads
  const equalityFields = ['username', 'code', 'contactEmail', 'email'];
  for (const fieldPath of equalityFields) {
    const queryVal = fieldPath === 'code' ? cleanId : cleanLower;
    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath },
              op: 'EQUAL',
              value: { stringValue: queryVal },
            },
          },
          limit: 1,
        },
      }),
    });
    if (!res.ok) continue;
    const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
    const doc = rows.find((r) => r.document)?.document;
    if (doc) {
      return toStudentMatch(doc);
    }
  }

  // Fallback for case-insensitive code or phone number matching
  const looksLikePhone = /^\+?[0-9\s\-()]{8,20}$/.test(cleanId);
  if (looksLikePhone) {
    const normalizedPlus = cleanId.startsWith('+')
      ? `+${normalizeDigits(cleanId)}`
      : normalizeDigits(cleanId);
    const exactPhoneRes = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'phone' },
              op: 'EQUAL',
              value: { stringValue: normalizedPlus },
            },
          },
          limit: 1,
        },
      }),
    });
    if (exactPhoneRes.ok) {
      const rows = (await exactPhoneRes.json()) as Array<{ document?: FirestoreDocument }>;
      const doc = rows.find((r) => r.document)?.document;
      if (doc) return toStudentMatch(doc);
    }
  }

  // Bounded scan fallback (max 500) for case-insensitive code / local phone format
  const listUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionId)}?pageSize=500`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) return null;
  const listJson = (await listRes.json()) as { documents?: FirestoreDocument[] };
  for (const doc of listJson.documents || []) {
    const match = toStudentMatch(doc);
    if (!match.uid) continue;
    if (
      match.username.toLowerCase() === cleanLower ||
      match.code.toLowerCase() === cleanLower ||
      match.email.toLowerCase() === cleanLower ||
      (match.contactEmail && match.contactEmail.toLowerCase() === cleanLower) ||
      (looksLikePhone && match.phone && phoneMatches(match.phone, cleanId))
    ) {
      return match;
    }
  }
  return null;
}

function toStudentMatch(doc: FirestoreDocument): StudentMatch {
  const uid = strField(doc, 'uid') || (doc.name ? doc.name.split('/').pop() || '' : '');
  return {
    uid,
    name: strField(doc, 'name'),
    username: strField(doc, 'username'),
    code: strField(doc, 'code'),
    email: strField(doc, 'email'),
    contactEmail: strField(doc, 'contactEmail'),
    phone: strField(doc, 'phone'),
  };
}

export async function getOtpChallenge(params: {
  sa: ParsedServiceAccount;
  accessToken: string;
  channel: AppChannel;
  challengeId: string;
}): Promise<StoredOtpChallenge | null> {
  const { sa, accessToken, channel, challengeId } = params;
  const databaseId = getFirestoreDatabaseId();
  const collectionId = collectionForChannel('password_reset_otps', channel);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionId)}/${encodeURIComponent(challengeId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`FIRESTORE_READ_HTTP_${res.status}`);
  const doc = (await res.json()) as FirestoreDocument;
  return {
    studentUid: strField(doc, 'studentUid'),
    otpHash: strField(doc, 'otpHash'),
    salt: strField(doc, 'salt'),
    expiresAtMs: intField(doc, 'expiresAtMs'),
    createdAtMs: intField(doc, 'createdAtMs'),
    attempts: intField(doc, 'attempts'),
    maxAttempts: intField(doc, 'maxAttempts') || OTP_MAX_ATTEMPTS,
    used: boolField(doc, 'used'),
  };
}

export async function saveOtpChallenge(params: {
  sa: ParsedServiceAccount;
  accessToken: string;
  channel: AppChannel;
  challengeId: string;
  challenge: StoredOtpChallenge;
}): Promise<void> {
  const { sa, accessToken, channel, challengeId, challenge } = params;
  const databaseId = getFirestoreDatabaseId();
  const collectionId = collectionForChannel('password_reset_otps', channel);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionId)}/${encodeURIComponent(challengeId)}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        studentUid: { stringValue: challenge.studentUid },
        otpHash: { stringValue: challenge.otpHash },
        salt: { stringValue: challenge.salt },
        expiresAtMs: { integerValue: String(Math.floor(challenge.expiresAtMs)) },
        createdAtMs: { integerValue: String(Math.floor(challenge.createdAtMs)) },
        attempts: { integerValue: String(Math.floor(challenge.attempts)) },
        maxAttempts: { integerValue: String(Math.floor(challenge.maxAttempts)) },
        used: { booleanValue: Boolean(challenge.used) },
      },
    }),
  });
  if (!res.ok) throw new Error(`FIRESTORE_WRITE_HTTP_${res.status}`);
}

export async function updateFirebaseAuthPassword(params: {
  sa: ParsedServiceAccount;
  accessToken: string;
  uid: string;
  newPassword: string;
}): Promise<void> {
  const { sa, accessToken, uid, newPassword } = params;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/accounts:update`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      localId: uid,
      password: newPassword,
      validSince: String(Math.floor(Date.now() / 1000)),
    }),
  });
  if (!res.ok) {
    throw new Error(`AUTH_UPDATE_HTTP_${res.status}`);
  }
}

// ============================================
// Free Email OTP Providers
// 1. Gmail SMTP / Any SMTP via App Password (nodemailer)
// 2. Brevo Free REST API (300 emails/day free)
// 3. Resend Free REST API (100 emails/day free)
// ============================================
export type EmailProviderKind = 'smtp' | 'brevo' | 'resend' | null;

export function detectEmailProvider(): EmailProviderKind {
  if (String(process.env.BREVO_API_KEY || '').trim()) return 'brevo';
  if (String(process.env.RESEND_API_KEY || '').trim()) return 'resend';
  if (String(process.env.SMTP_USER || '').trim() && String(process.env.SMTP_PASS || '').trim()) {
    return 'smtp';
  }
  return null;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOtpEmailContent(params: { studentName: string; otpCode: string; channel: AppChannel }) {
  const safeName = escapeHtml(params.studentName || 'طالب إتقان');
  const safeOtp = escapeHtml(params.otpCode);
  const channelBadge = params.channel === 'beta' ? ' (النسخة التجريبية)' : '';
  const subject = `رمز استعادة كلمة المرور — منصة إتقان${channelBadge}`;
  const text = [
    `مرحباً ${params.studentName || 'طالب إتقان'}،`,
    '',
    `رمز التحقق (OTP) لإعادة تعيين كلمة مرور حسابك في منصة إتقان هو:`,
    `${params.otpCode}`,
    '',
    `الرمز صالح لمدة 10 دقائق فقط ولمرة واحدة.`,
    `إذا لم تطلب تغيير كلمة المرور، تجاهل هذه الرسالة ولا تشارك الرمز مع أي شخص.`,
  ].join('\n');

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
  <body style="margin:0;padding:24px;background:#F5F4F0;font-family:Tahoma,Arial,sans-serif;color:#18181B;direction:rtl;">
    <div style="max-width:480px;margin:0 auto;background:#FFFFFF;border-radius:24px;padding:32px 28px;border:1px solid rgba(24,24,27,0.08);">
      <div style="text-align:center;margin-bottom:20px;">
        <div style="display:inline-block;padding:8px 16px;border-radius:999px;background:#18181B;color:#B8F25A;font-size:13px;font-weight:bold;">
          منصة إتقان${escapeHtml(channelBadge)}
        </div>
      </div>
      <h1 style="margin:0 0 12px;font-size:22px;text-align:center;color:#18181B;">إعادة تعيين كلمة المرور</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.8;color:#52525B;text-align:center;">
        مرحباً <strong style="color:#18181B;">${safeName}</strong>، استخدم رمز التحقق التالي لتغيير كلمة المرور الخاصة بحسابك:
      </p>
      <div style="margin:0 auto 22px;padding:18px 20px;border-radius:18px;background:#F5F4F0;border:1px dashed #E85D3F;text-align:center;">
        <span style="font-family:monospace;font-size:32px;letter-spacing:10px;font-weight:bold;color:#E85D3F;direction:ltr;display:inline-block;">${safeOtp}</span>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:#52525B;text-align:center;">
        هذا الرمز صالح لمدة <strong>10 دقائق</strong> ويُستخدم لمرة واحدة فقط.
      </p>
      <p style="margin:18px 0 0;padding-top:16px;border-top:1px solid rgba(24,24,27,0.08);font-size:12px;line-height:1.7;color:#71717A;text-align:center;">
        إذا لم تطلب تغيير كلمة المرور، يمكنك تجاهل هذه الرسالة بأمان. لا تشارك هذا الرمز مع أي شخص.
      </p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}

export async function sendOtpEmail(params: {
  to: string;
  studentName: string;
  otpCode: string;
  channel: AppChannel;
}): Promise<EmailProviderKind> {
  const provider = detectEmailProvider();
  if (!provider) {
    throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');
  }

  const fromEmail =
    String(process.env.OTP_FROM_EMAIL || '').trim() ||
    String(process.env.SMTP_USER || '').trim() ||
    'noreply@itqan.app';
  const fromName = String(process.env.OTP_FROM_NAME || 'منصة إتقان').trim();
  const content = buildOtpEmailContent({
    studentName: params.studentName,
    otpCode: params.otpCode,
    channel: params.channel,
  });

  if (provider === 'brevo') {
    const apiKey = String(process.env.BREVO_API_KEY || '').trim();
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: params.to, name: params.studentName || undefined }],
        subject: content.subject,
        htmlContent: content.html,
        textContent: content.text,
      }),
    });
    if (!res.ok) throw new Error(`BREVO_HTTP_${res.status}`);
    return 'brevo';
  }

  if (provider === 'resend') {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${fromName} <${fromEmail}>`,
        to: [params.to],
        subject: content.subject,
        html: content.html,
        text: content.text,
      }),
    });
    if (!res.ok) throw new Error(`RESEND_HTTP_${res.status}`);
    return 'resend';
  }

  // Default free Gmail SMTP (or any custom SMTP host)
  const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').trim();

  const transporter = nodemailer.createTransport({
    host,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to: params.to,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });

  return 'smtp';
}
