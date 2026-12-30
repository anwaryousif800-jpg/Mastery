import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

type AppChannel = 'production' | 'beta';

interface ReqLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, unknown>;
  socket?: { remoteAddress?: string };
  ip?: string;
}

interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ResLike;
  json: (data: unknown) => unknown;
  end: () => unknown;
}

interface ParsedServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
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

const OTP_MAX_ATTEMPTS = 5;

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

function applyStrictCorsAndHeaders(req: ReqLike, res: ResLike): boolean {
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

function getClientIp(req: ReqLike): string {
  const fwd = req.headers['x-forwarded-for'];
  const raw = typeof fwd === 'string' ? fwd.split(',')[0].trim() : '';
  return raw || req.ip || req.socket?.remoteAddress || 'unknown';
}

const resetRateBuckets = new Map<string, number[]>();

function checkRateLimit(bucket: string, key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const fullKey = `${bucket}:${key}`;
  const recent = (resetRateBuckets.get(fullKey) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    resetRateBuckets.set(fullKey, recent);
    return false;
  }
  recent.push(now);
  resetRateBuckets.set(fullKey, recent);
  if (resetRateBuckets.size > 5000) {
    for (const [k, list] of resetRateBuckets.entries()) {
      const alive = list.filter((ts) => now - ts < windowMs);
      if (alive.length === 0) resetRateBuckets.delete(k);
      else resetRateBuckets.set(k, alive);
    }
  }
  return true;
}

function resolveAppChannel(raw: unknown): AppChannel {
  const value = String(raw || '').trim().toLowerCase();
  return value === 'beta' || value === 'staging' ? 'beta' : 'production';
}

function collectionForChannel(base: string, channel: AppChannel): string {
  return channel === 'beta' ? `beta_${base}` : base;
}

function hashOtpValue(otp: string, salt: string, secret: string): string {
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
  if (!verifyOtpHash(otp, challenge.salt, challenge.otpHash, secret)) {
    const nextAttempts = challenge.attempts + 1;
    const shouldLock = nextAttempts >= challenge.maxAttempts;
    return { ok: false, code: shouldLock ? 'locked' : 'mismatch', nextAttempts, shouldLock };
  }
  return { ok: true };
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
        // drop raw CR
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

function getServiceAccount(channel: AppChannel): ParsedServiceAccount | null {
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
        // try next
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

function getOtpHmacSecret(sa: ParsedServiceAccount): string {
  const configured = String(process.env.OTP_HMAC_SECRET || '').trim();
  if (configured.length >= 16) return configured;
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
    // fallback
  }
  return 'ai-studio-7b056376-6666-4af6-9b42-4e90cf388f97';
}

async function getGoogleAccessToken(sa: ParsedServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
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

function toAsciiDigits(raw: string): string {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function normalizeDigits(raw: string): string {
  return toAsciiDigits(raw).replace(/\D/g, '');
}

function phoneMatches(storedPhone: string, queryRaw: string): boolean {
  const qDigits = normalizeDigits(queryRaw);
  const sDigits = normalizeDigits(storedPhone);
  if (qDigits.length < 8 || sDigits.length < 8) return false;
  if (qDigits === sDigits) return true;
  if (qDigits.length >= 10 && sDigits.length >= 10) {
    return qDigits.slice(-10) === sDigits.slice(-10);
  }
  return false;
}

function computeChallengeId(studentUid: string, channel: AppChannel): string {
  return crypto.createHash('sha256').update(`${channel}:${studentUid}`).digest('hex');
}

interface StudentMatch {
  uid: string;
  username: string;
  code: string;
  email: string;
  contactEmail: string;
  phone: string;
}

function toStudentMatch(doc: FirestoreDocument): StudentMatch {
  const uid = strField(doc, 'uid') || (doc.name ? doc.name.split('/').pop() || '' : '');
  return {
    uid,
    username: strField(doc, 'username'),
    code: strField(doc, 'code'),
    email: strField(doc, 'email'),
    contactEmail: strField(doc, 'contactEmail'),
    phone: strField(doc, 'phone'),
  };
}

async function findStudentByIdentifier(params: {
  sa: ParsedServiceAccount;
  accessToken: string;
  channel: AppChannel;
  identifier: string;
}): Promise<StudentMatch | null> {
  const { sa, accessToken, channel, identifier } = params;
  const cleanId = toAsciiDigits(identifier).trim();
  const cleanLower = cleanId.toLowerCase();
  if (!cleanId) return null;

  const databaseId = getFirestoreDatabaseId();
  const collectionId = collectionForChannel('students', channel);
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents:runQuery`;
  let lastQueryStatus = 0;

  for (const fieldPath of ['username', 'code', 'contactEmail', 'email']) {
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
    if (!res.ok) {
      lastQueryStatus = res.status;
      continue;
    }
    const rows = (await res.json()) as Array<{ document?: FirestoreDocument }>;
    const doc = rows.find((r) => r.document)?.document;
    if (doc) return toStudentMatch(doc);
  }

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
    } else {
      lastQueryStatus = exactPhoneRes.status;
    }
  }

  const listUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionId)}?pageSize=500`;
  const listRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) {
    throw new Error(`FIRESTORE_LIST_HTTP_${listRes.status || lastQueryStatus}`);
  }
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

async function saveChallenge(params: {
  url: string;
  accessToken: string;
  challenge: StoredOtpChallenge;
}): Promise<void> {
  const res = await fetch(params.url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        studentUid: { stringValue: params.challenge.studentUid },
        otpHash: { stringValue: params.challenge.otpHash },
        salt: { stringValue: params.challenge.salt },
        expiresAtMs: { integerValue: String(Math.floor(params.challenge.expiresAtMs)) },
        createdAtMs: { integerValue: String(Math.floor(params.challenge.createdAtMs)) },
        attempts: { integerValue: String(Math.floor(params.challenge.attempts)) },
        maxAttempts: { integerValue: String(Math.floor(params.challenge.maxAttempts)) },
        used: { booleanValue: Boolean(params.challenge.used) },
      },
    }),
  });
  if (!res.ok) throw new Error(`FIRESTORE_WRITE_HTTP_${res.status}`);
}

export default async function handler(req: ReqLike, res: ResLike) {
  if (applyStrictCorsAndHeaders(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit('otp_reset_ip', clientIp, 15, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز عدد المحاولات المسموح بها مؤقتاً. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    identifier?: unknown;
    otp?: unknown;
    newPassword?: unknown;
    appChannel?: unknown;
  };

  const identifier = typeof body.identifier === 'string' ? toAsciiDigits(body.identifier).trim().slice(0, 200) : '';
  const otp = typeof body.otp === 'string' ? toAsciiDigits(body.otp).trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  const channel = resolveAppChannel(body.appChannel);

  if (identifier.length < 2) {
    return res.status(400).json({ error: 'بيانات الحساب غير مكتملة.' });
  }
  if (!/^\d{6}$/.test(otp)) {
    return res.status(400).json({ error: 'يجب إدخال رمز تحقق (OTP) مكوّن من 6 أرقام.' });
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    return res.status(400).json({
      error: 'كلمة المرور الجديدة يجب أن تتكون من 6 إلى 128 حرفاً أو رقماً.',
    });
  }

  if (!checkRateLimit('otp_reset_id', `${channel}:${identifier.toLowerCase()}`, 10, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز عدد محاولات التحقق لهذا الحساب. يرجى طلب رمز جديد بعد قليل.',
    });
  }

  const sa = getServiceAccount(channel);
  if (!sa) {
    return res.status(503).json({
      error: 'خدمة إعادة تعيين كلمة المرور غير مفعّلة حالياً على الخادم.',
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(sa);
    const student = await findStudentByIdentifier({ sa, accessToken, channel, identifier });
    if (!student) {
      return res.status(400).json({
        error: 'رمز التحقق غير صحيح أو منتهي الصلاحية. تأكد من البيانات أو اطلب رمزاً جديداً.',
      });
    }

    const databaseId = getFirestoreDatabaseId();
    const otpCol = collectionForChannel('password_reset_otps', channel);
    const challengeId = computeChallengeId(student.uid, channel);
    const challengeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(otpCol)}/${encodeURIComponent(challengeId)}`;

    const challengeRes = await fetch(challengeUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    let challenge: StoredOtpChallenge | null = null;
    if (challengeRes.ok) {
      const doc = (await challengeRes.json()) as FirestoreDocument;
      challenge = {
        studentUid: strField(doc, 'studentUid'),
        otpHash: strField(doc, 'otpHash'),
        salt: strField(doc, 'salt'),
        expiresAtMs: intField(doc, 'expiresAtMs'),
        createdAtMs: intField(doc, 'createdAtMs'),
        attempts: intField(doc, 'attempts'),
        maxAttempts: intField(doc, 'maxAttempts') || OTP_MAX_ATTEMPTS,
        used: boolField(doc, 'used'),
      };
    } else if (challengeRes.status !== 404) {
      throw new Error(`FIRESTORE_READ_HTTP_${challengeRes.status}`);
    }

    const decision = evaluateOtpChallenge({
      challenge,
      otp,
      secret: getOtpHmacSecret(sa),
      nowMs: Date.now(),
    });

    if (!decision.ok) {
      if (challenge && decision.code !== 'used') {
        await saveChallenge({
          url: challengeUrl,
          accessToken,
          challenge: {
            ...challenge,
            attempts: decision.nextAttempts ?? challenge.attempts + 1,
            used: decision.shouldLock ? true : challenge.used,
          },
        });
      }
      if (decision.code === 'expired') {
        return res.status(400).json({ error: 'انتهت صلاحية رمز التحقق. يرجى طلب رمز OTP جديد.' });
      }
      if (decision.code === 'locked') {
        return res.status(429).json({
          error: 'تم إيقاف هذا الرمز بعد عدة محاولات خاطئة. يرجى طلب رمز OTP جديد.',
        });
      }
      return res.status(400).json({
        error: 'رمز التحقق غير صحيح أو منتهي الصلاحية. تأكد من الرمز وأعد المحاولة.',
      });
    }

    await saveChallenge({
      url: challengeUrl,
      accessToken,
      challenge: {
        ...challenge!,
        attempts: challenge!.attempts + 1,
        used: true,
      },
    });

    const authUrl = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/accounts:update`;
    const authRes = await fetch(authUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        localId: student.uid,
        password: newPassword,
        validSince: String(Math.floor(Date.now() / 1000)),
      }),
    });
    if (!authRes.ok) throw new Error(`AUTH_UPDATE_HTTP_${authRes.status}`);

    return res.status(200).json({
      ok: true,
      message: 'تم تغيير كلمة المرور بنجاح! يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.',
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        event: 'student_otp_reset_failed',
        reason: err instanceof Error ? err.message.slice(0, 80) : 'unknown',
      })
    );
    return res.status(500).json({
      error: 'تعذر تحديث كلمة المرور حالياً. يرجى طلب رمز جديد والمحاولة مرة أخرى.',
    });
  }
}
