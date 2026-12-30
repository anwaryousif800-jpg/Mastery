import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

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

export interface StudentMatch {
  uid: string;
  name: string;
  username: string;
  code: string;
  email: string;
  contactEmail: string;
  phone: string;
}

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
  'https://mastery-steel.vercel.app',
];

const SYNTHETIC_STUDENT_DOMAINS = ['@student.itqan.app', '@itqan.app'];
const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const NEUTRAL_SENT_MESSAGE =
  'إذا كان الحساب مسجّلاً لدينا ومرتبطاً ببريد إلكتروني، فقد تم إرسال رمز تحقق (OTP) مكوّن من 6 أرقام إلى بريدك المسجّل. راجع صندوق الوارد أو الرسائل غير المرغوب فيها (Spam) خلال 10 دقائق.';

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

const otpRateBuckets = new Map<string, number[]>();

function checkRateLimit(bucket: string, key: string, maxRequests: number, windowMs: number): boolean {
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

function resolveAppChannel(raw: unknown): AppChannel {
  const value = String(raw || '').trim().toLowerCase();
  return value === 'beta' || value === 'staging' ? 'beta' : 'production';
}

function collectionForChannel(base: string, channel: AppChannel): string {
  return channel === 'beta' ? `beta_${base}` : base;
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtpValue(otp: string, salt: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${salt}:${String(otp || '').trim()}`)
    .digest('hex');
}

export function computeChallengeId(studentUid: string, channel: AppChannel): string {
  return crypto.createHash('sha256').update(`${channel}:${studentUid}`).digest('hex');
}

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

function getExpectedProjectId(): string {
  const fromEnv = String(
    process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ''
  ).trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
      if (typeof cfg.projectId === 'string' && cfg.projectId.trim()) {
        return cfg.projectId.trim();
      }
    }
  } catch {
    // fallback
  }
  return 'turing-destination-tzp7b';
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

async function readGoogleErrorStatus(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { status?: unknown } };
    const status = typeof body?.error?.status === 'string' ? body.error.status.trim() : '';
    return /^[A-Z_]{3,40}$/.test(status) ? status : '';
  } catch {
    return '';
  }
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
    const gStatus = await readGoogleErrorStatus(listRes);
    const code = listRes.status || lastQueryStatus;
    throw new Error(`FIRESTORE_LIST_HTTP_${code}${gStatus ? `_${gStatus}` : ''}`);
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

function detectEmailProvider(): 'smtp' | 'brevo' | 'resend' | null {
  if (String(process.env.BREVO_API_KEY || '').trim()) return 'brevo';
  if (String(process.env.RESEND_API_KEY || '').trim()) return 'resend';
  if (
    String(process.env.SMTP_USER || '').trim() &&
    String(process.env.SMTP_PASS || '').replace(/\s+/g, '')
  ) {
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

async function sendOtpEmail(params: {
  to: string;
  studentName: string;
  otpCode: string;
  channel: AppChannel;
}): Promise<void> {
  const provider = detectEmailProvider();
  if (!provider) throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');

  const fromEmail =
    String(process.env.OTP_FROM_EMAIL || '').trim() ||
    String(process.env.SMTP_USER || '').trim() ||
    'noreply@itqan.app';
  const fromName = String(process.env.OTP_FROM_NAME || 'منصة إتقان').trim();
  const safeName = escapeHtml(params.studentName || 'طالب إتقان');
  const safeOtp = escapeHtml(params.otpCode);
  const channelBadge = params.channel === 'beta' ? ' (النسخة التجريبية)' : '';
  const subject = `رمز استعادة كلمة المرور — منصة إتقان${channelBadge}`;
  const text = [
    `مرحباً ${params.studentName || 'طالب إتقان'}،`,
    '',
    'رمز التحقق (OTP) لإعادة تعيين كلمة مرور حسابك في منصة إتقان هو:',
    params.otpCode,
    '',
    'الرمز صالح لمدة 10 دقائق فقط ولمرة واحدة.',
    'إذا لم تطلب تغيير كلمة المرور، تجاهل هذه الرسالة ولا تشارك الرمز مع أي شخص.',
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

  if (provider === 'brevo') {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': String(process.env.BREVO_API_KEY || '').trim(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: fromName, email: fromEmail },
        to: [{ email: params.to, name: params.studentName || undefined }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!res.ok) throw new Error(`BREVO_HTTP_${res.status}`);
    return;
  }

  if (provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(process.env.RESEND_API_KEY || '').trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${fromName} <${fromEmail}>`,
        to: [params.to],
        subject,
        html,
        text,
      }),
    });
    if (!res.ok) throw new Error(`RESEND_HTTP_${res.status}`);
    return;
  }

  const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '');
  const transporter = nodemailer.createTransport({
    host,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    auth: {
      user: smtpUser,
      pass: smtpPass,
    },
  });
  await transporter.sendMail({
    from: `"${fromName}" <${fromEmail}>`,
    to: params.to,
    subject,
    text,
    html,
  });
}

export default async function handler(req: ReqLike, res: ResLike) {
  if (applyStrictCorsAndHeaders(req, res)) return;

  if (req.method === 'GET') {
    const channel = resolveAppChannel(req.query?.channel);
    const saOk = Boolean(getServiceAccount(channel));
    const provider = detectEmailProvider();
    return res.status(200).json({
      configured: saOk && Boolean(provider),
      emailReady: Boolean(provider),
      smsReady: false,
      serviceAccountReady: saOk,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  const clientIp = getClientIp(req);
  if (!checkRateLimit('otp_req_ip', clientIp, 10, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم تجاوز الحد المسموح لطلبات رمز التحقق. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    identifier?: unknown;
    appChannel?: unknown;
  };

  const identifier = typeof body.identifier === 'string' ? body.identifier.trim().slice(0, 200) : '';
  const channel = resolveAppChannel(body.appChannel);

  if (identifier.length < 2) {
    return res.status(400).json({
      error: 'يرجى إدخال اسم المستخدم أو كود الطالب أو البريد الإلكتروني أو رقم الهاتف المسجّل.',
    });
  }

  if (!checkRateLimit('otp_req_id', `${channel}:${identifier.toLowerCase()}`, 4, 10 * 60 * 1000)) {
    return res.status(429).json({
      error: 'تم إرسال عدة رموز لهذا الحساب مؤخراً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.',
    });
  }

  const sa = getServiceAccount(channel);
  const emailProvider = detectEmailProvider();
  if (!sa) {
    return res.status(503).json({
      error:
        'خدمة إعادة تعيين كلمة المرور غير مفعّلة حالياً على الخادم (مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضبوط). يمكنك التواصل مع المعلم عبر المساعد الذكي.',
    });
  }
  if (!emailProvider) {
    return res.status(503).json({
      error:
        'لم يتم إعداد خدمة إرسال البريد المجاني (Gmail SMTP أو Brevo أو Resend) على الخادم بعد. يمكنك طلب المساعدة من المعلم عبر المساعد الذكي بالأسفل.',
    });
  }

  const expectedProjectId = getExpectedProjectId();
  if (sa.projectId !== expectedProjectId) {
    return res.status(502).json({
      error: `مفتاح FIREBASE_SERVICE_ACCOUNT_JSON في Vercel يخص مشروع Firebase مختلف عن مشروع قاعدة بيانات المنصة (${expectedProjectId}). حمّل مفتاح Service Account من نفس مشروع المنصة في Firebase وأعد النشر.`,
    });
  }

  try {
    const accessToken = await getGoogleAccessToken(sa);
    const student = await findStudentByIdentifier({ sa, accessToken, channel, identifier });
    const recipientEmail = student ? resolveOtpRecipientEmail(student) : '';

    if (!student || !recipientEmail) {
      return res.status(200).json({
        ok: true,
        cooldownSeconds: 60,
        message: NEUTRAL_SENT_MESSAGE,
      });
    }

    const databaseId = getFirestoreDatabaseId();
    const otpCol = collectionForChannel('password_reset_otps', channel);
    const challengeId = computeChallengeId(student.uid, channel);
    const challengeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(otpCol)}/${encodeURIComponent(challengeId)}`;

    const existingRes = await fetch(challengeUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const nowMs = Date.now();
    if (existingRes.ok) {
      const existingDoc = (await existingRes.json()) as FirestoreDocument;
      const used = boolField(existingDoc, 'used');
      const createdAtMs = intField(existingDoc, 'createdAtMs');
      if (!used && nowMs - createdAtMs < OTP_RESEND_COOLDOWN_MS) {
        const waitSeconds = Math.max(
          1,
          Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - createdAtMs)) / 1000)
        );
        return res.status(429).json({
          error: `يرجى الانتظار ${waitSeconds} ثانية قبل طلب رمز تحقق جديد.`,
          cooldownSeconds: waitSeconds,
        });
      }
    }

    const otpCode = generateOtpCode();
    const salt = crypto.randomBytes(16).toString('hex');
    const otpHash = hashOtpValue(otpCode, salt, getOtpHmacSecret(sa));

    const writeRes = await fetch(challengeUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          studentUid: { stringValue: student.uid },
          otpHash: { stringValue: otpHash },
          salt: { stringValue: salt },
          expiresAtMs: { integerValue: String(Math.floor(nowMs + OTP_TTL_MS)) },
          createdAtMs: { integerValue: String(Math.floor(nowMs)) },
          attempts: { integerValue: '0' },
          maxAttempts: { integerValue: String(OTP_MAX_ATTEMPTS) },
          used: { booleanValue: false },
        },
      }),
    });
    if (!writeRes.ok) throw new Error(`FIRESTORE_WRITE_HTTP_${writeRes.status}`);

    try {
      await sendOtpEmail({
        to: recipientEmail,
        studentName: student.name,
        otpCode,
        channel,
      });
    } catch (mailErr) {
      // Remove the saved OTP challenge so a delivery error never triggers the 60s cooldown lockout
      await fetch(challengeUrl, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }).catch(() => {});
      throw mailErr;
    }

    return res.status(200).json({
      ok: true,
      cooldownSeconds: 60,
      message: NEUTRAL_SENT_MESSAGE,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    const errCode =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
    const reason = `${errCode ? `${errCode}:` : ''}${rawMsg}`.slice(0, 100) || 'unknown';
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        event: 'student_otp_request_failed',
        reason,
      })
    );
    if (errCode === 'EAUTH' || /535|534|Invalid login|Username and Password/i.test(rawMsg)) {
      return res.status(502).json({
        error:
          'فشل تسجيل الدخول لخدمة البريد (SMTP). تأكد أن SMTP_USER هو بريد Gmail الصحيح وأن SMTP_PASS هو كلمة مرور التطبيقات (16 حرف) المحدّثة بدون مسافات.',
      });
    }
    if (/FIRESTORE_(LIST|QUERY|WRITE)_HTTP_/i.test(rawMsg)) {
      const m = rawMsg.match(/HTTP_(\d{3})(?:_([A-Z_]+))?/);
      const httpCode = m?.[1] || '';
      const gStatus = m?.[2] || '';
      if (httpCode === '403' || gStatus === 'PERMISSION_DENIED') {
        return res.status(502).json({
          error:
            'حساب الخدمة لا يملك صلاحية قراءة قاعدة بيانات الطلاب (403 PERMISSION_DENIED). من Google Cloud IAM داخل مشروع turing-destination-tzp7b أضف له دوري Cloud Datastore User وFirebase Authentication Admin.',
        });
      }
      if (httpCode === '404' || gStatus === 'NOT_FOUND') {
        return res.status(502).json({
          error:
            'لم يتم العثور على قاعدة بيانات الطلاب في هذا المشروع (404 NOT_FOUND). تأكد أن FIREBASE_SERVICE_ACCOUNT_JSON من مشروع turing-destination-tzp7b وأن معرّف قاعدة البيانات صحيح.',
        });
      }
      return res.status(502).json({
        error: `تعذر الوصول لقاعدة بيانات الطلاب على الخادم (${httpCode || 'ERR'}${gStatus ? ` ${gStatus}` : ''}). تأكد من صلاحيات FIREBASE_SERVICE_ACCOUNT_JSON وتفعيل Cloud Firestore API.`,
      });
    }
    if (/BREVO_HTTP_|RESEND_HTTP_/i.test(rawMsg)) {
      return res.status(502).json({
        error:
          'رفض مزوّد إرسال البريد الطلب. تأكد من صحة مفتاح API وبريد المرسل OTP_FROM_EMAIL.',
      });
    }
    return res.status(500).json({
      error: 'تعذر إرسال رمز التحقق حالياً. يرجى المحاولة بعد قليل أو مراجعة المعلم.',
    });
  }
}
