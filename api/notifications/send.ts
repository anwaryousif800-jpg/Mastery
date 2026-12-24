import crypto from 'node:crypto';

interface ReqLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

interface ResLike {
  setHeader(name: string, value: string): unknown;
  status(code: number): ResLike;
  json(body: unknown): unknown;
  end(): unknown;
}

const DEFAULT_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'http://localhost:3000',
];

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ||
  process.env.VITE_FIREBASE_PROJECT_ID ||
  'turing-destination-tzp7b';

const ROOT_ADMIN_EMAIL = 'anwaryousif800@gmail.com';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { map: Record<string, string>; expiresAt: number } | null = null;
const rateBuckets = new Map<string, number[]>();

interface DecodedToken {
  sub?: string;
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string };
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ORIGINS, ...envOrigins]);
  if (allowed.has(origin)) return true;
  if (process.env.VERCEL_URL && origin === `https://${process.env.VERCEL_URL}`) return true;
  if (
    process.env.VERCEL_PROJECT_PRODUCTION_URL &&
    origin === `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  ) {
    return true;
  }
  return false;
}

function isRateLimited(ip: string, maxPerMinute = 30): boolean {
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (recent.length >= maxPerMinute) return true;
  recent.push(now);
  rateBuckets.set(ip, recent);
  return false;
}

function getClientIp(req: ReqLike): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

async function verifyFirebaseIdToken(token: string): Promise<DecodedToken> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('MALFORMED_JWT');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('INVALID_ALG');
  const now = Date.now();
  const loadCerts = async (force = false) => {
    if (!force && cachedCerts && now < cachedCerts.expiresAt) return cachedCerts.map;
    const resp = await fetch(GOOGLE_CERTS_URL);
    if (!resp.ok) throw new Error('CERT_FETCH_FAILED');
    const map = (await resp.json()) as Record<string, string>;
    const cc = resp.headers.get('cache-control') || '';
    const match = cc.match(/max-age=(\d+)/i);
    const maxAgeMs = match ? Math.max(60, Number(match[1])) * 1000 : 3600_000;
    cachedCerts = { map, expiresAt: now + maxAgeMs };
    return map;
  };
  let certs = await loadCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await loadCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) throw new Error('UNKNOWN_KID');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(cert, Buffer.from(sigB64, 'base64url'))) throw new Error('BAD_SIGNATURE');
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as DecodedToken;
  const nowSec = Math.floor(now / 1000);
  if (payload.aud !== PROJECT_ID) throw new Error('BAD_AUD');
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) throw new Error('BAD_ISS');
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) throw new Error('BAD_SUB');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('EXPIRED');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('BAD_IAT');
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new Error('BAD_AUTH_TIME');
  }
  return payload;
}

function getServiceAccountJson(channel: 'production' | 'beta'): string {
  if (channel === 'beta') {
    return (
      process.env.FIREBASE_STAGING_SERVICE_ACCOUNT_JSON ||
      process.env.FCM_BETA_SERVICE_ACCOUNT_JSON ||
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      process.env.FCM_SERVICE_ACCOUNT_JSON ||
      ''
    ).trim();
  }
  return (
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
    process.env.FCM_SERVICE_ACCOUNT_JSON ||
    ''
  ).trim();
}

type ParsedServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

type ServiceAccountFailReason = 'missing' | 'invalid_json' | 'missing_fields';

type ServiceAccountParseResult = {
  ok: boolean;
  account?: ParsedServiceAccount;
  reason?: ServiceAccountFailReason;
};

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

function parseServiceAccountDetailed(raw: string): ServiceAccountParseResult {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return { ok: false, reason: 'missing' };

  const candidates: string[] = [cleaned];
  if (
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"'))
  ) {
    candidates.push(cleaned.slice(1, -1).trim());
  }
  if (!cleaned.startsWith('{') && !cleaned.startsWith('"') && !cleaned.startsWith("'")) {
    try {
      const decoded = Buffer.from(cleaned.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) candidates.push(decoded);
    } catch {
      // ignore invalid base64
    }
  }
  if (cleaned.includes('\\"')) {
    candidates.push(cleaned.replace(/\\"/g, '"'));
  }

  let parsed: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    const tries = [candidate, escapeControlCharsInsideJsonStrings(candidate)];
    for (const attempt of tries) {
      try {
        let value: unknown = JSON.parse(attempt);
        if (typeof value === 'string') {
          value = JSON.parse(value);
        }
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          parsed = value as Record<string, unknown>;
          break;
        }
      } catch {
        // try next candidate
      }
    }
    if (parsed) break;
  }

  if (!parsed) return { ok: false, reason: 'invalid_json' };

  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const rawKey = typeof parsed.private_key === 'string' ? parsed.private_key : '';
  if (!projectId || !clientEmail || !rawKey) {
    return { ok: false, reason: 'missing_fields' };
  }
  const privateKey = rawKey
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  return {
    ok: true,
    account: { projectId, clientEmail, privateKey },
  };
}

async function getFcmAccessToken(sa: {
  clientEmail: string;
  privateKey: string;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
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

function sanitizeTopicSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-.~%]/g, '').slice(0, 120);
}

async function sendToTopic(params: {
  projectId: string;
  accessToken: string;
  topic: string;
  channelId: string;
  accentColor: string;
  title: string;
  body: string;
  priority: 'normal' | 'important' | 'urgent';
  data?: Record<string, string>;
}): Promise<{ ok: boolean; status: number; messageId?: string; error?: string }> {
  const payload = {
    message: {
      topic: params.topic,
      notification: {
        title: params.title,
        body: params.body,
      },
      android: {
        priority: 'HIGH',
        ttl: '86400s',
        notification: {
          channel_id: params.channelId,
          icon: 'ic_stat_itqan',
          color: params.accentColor,
          sound: 'default',
          default_vibrate_timings: true,
          notification_priority: 'PRIORITY_HIGH',
        },
      },
      data: {
        type: 'app_notification',
        priority: params.priority,
        title: params.title,
        body: params.body,
        ...(params.data || {}),
      },
    },
  };

  const resp = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(params.projectId)}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    return { ok: false, status: resp.status, error: errText.slice(0, 200) };
  }
  const result = (await resp.json().catch(() => ({}))) as { name?: string };
  return { ok: true, status: 200, messageId: result.name };
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');

  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : undefined;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const prodRes = parseServiceAccountDetailed(getServiceAccountJson('production'));
    const betaRes = parseServiceAccountDetailed(getServiceAccountJson('beta'));
    return res.status(200).json({
      fcmConfigured: prodRes.ok || betaRes.ok,
      production: prodRes.ok,
      beta: betaRes.ok,
      status: {
        production: prodRes.ok ? 'ok' : prodRes.reason || 'invalid_json',
        beta: betaRes.ok ? 'ok' : betaRes.reason || 'invalid_json',
      },
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  if (isRateLimited(getClientIp(req))) {
    return res.status(429).json({ error: 'تم تجاوز الحد المسموح من الإشعارات مؤقتاً.' });
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });

  let decoded: DecodedToken;
  try {
    decoded = await verifyFirebaseIdToken(token);
  } catch {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }

  if (!decoded.email_verified || decoded.firebase?.sign_in_provider !== 'google.com' || !decoded.sub) {
    return res.status(403).json({ error: 'إرسال الإشعارات متاح للمعلمين والإدارة فقط.' });
  }

  const isRootAdmin = (decoded.email || '').toLowerCase() === ROOT_ADMIN_EMAIL;

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
      channel?: unknown;
      title?: unknown;
      body?: unknown;
      priority?: unknown;
      targetType?: unknown;
      targetStudentIds?: unknown;
    };

    const channel: 'production' | 'beta' =
      String(body?.channel || '').toLowerCase() === 'beta' ? 'beta' : 'production';
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 160) : '';
    const messageBody = typeof body?.body === 'string' ? body.body.trim().slice(0, 1500) : '';
    const rawPriority = String(body?.priority || 'normal');
    const priority: 'normal' | 'important' | 'urgent' =
      rawPriority === 'urgent' || rawPriority === 'important' ? rawPriority : 'normal';
    const targetType = String(body?.targetType || 'all');

    if (!title || !messageBody) {
      return res.status(400).json({ error: 'يرجى إدخال عنوان الإشعار ونص الرسالة.' });
    }

    const isGlobal =
      targetType === 'global_all' ||
      targetType === 'global_teachers' ||
      targetType === 'global_students';
    if (isGlobal && !isRootAdmin) {
      return res.status(403).json({ error: 'الإشعارات العامة متاحة للمسؤول الرئيسي فقط.' });
    }

    const saRes = parseServiceAccountDetailed(getServiceAccountJson(channel));
    if (!saRes.ok || !saRes.account) {
      const failReason: ServiceAccountFailReason = saRes.reason || 'invalid_json';
      const reasonMap = {
        missing: 'FCM_SERVICE_ACCOUNT_JSON_MISSING',
        invalid_json: 'FCM_SERVICE_ACCOUNT_JSON_INVALID',
        missing_fields: 'FCM_SERVICE_ACCOUNT_JSON_INCOMPLETE',
      } as const;
      const msgMap = {
        missing:
          'تم حفظ الإشعار في السجل، لكن مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضاف في Vercel لإيقاظ الهواتف المقفولة.',
        invalid_json:
          'تم حفظ الإشعار في السجل، لكن قيمة FIREBASE_SERVICE_ACCOUNT_JSON في Vercel ليست JSON صالحاً.',
        missing_fields:
          'تم حفظ الإشعار في السجل، لكن ملف FIREBASE_SERVICE_ACCOUNT_JSON ناقص أحد الحقول المطلوبة.',
      } as const;
      return res.status(200).json({
        pushed: false,
        configured: false,
        reason: reasonMap[failReason],
        message: msgMap[failReason],
      });
    }
    const sa = saRes.account;

    const prefix = channel === 'beta' ? 'itqan_beta' : 'itqan';
    const notificationChannelId = channel === 'beta' ? 'itqan_beta_updates' : 'itqan_updates';
    const accentColor = channel === 'beta' ? '#F59E0B' : '#0284C7';
    const topics: string[] = [];

    if (targetType === 'global_all') {
      topics.push(`${prefix}_all`);
    } else if (targetType === 'global_teachers') {
      topics.push(`${prefix}_teachers`);
    } else if (targetType === 'global_students') {
      topics.push(`${prefix}_students`);
    } else if (targetType === 'selected') {
      const rawIds = Array.isArray(body?.targetStudentIds) ? body.targetStudentIds : [];
      const uniqueIds = Array.from(
        new Set(
          rawIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => sanitizeTopicSegment(id.trim()))
            .filter(Boolean)
        )
      ).slice(0, 50);
      if (uniqueIds.length === 0) {
        return res.status(400).json({ error: 'لم يتم تحديد طلاب صالحين لإرسال الإشعار.' });
      }
      for (const uid of uniqueIds) {
        topics.push(`${prefix}_u_${uid}`);
      }
    } else {
      topics.push(`${prefix}_t_${sanitizeTopicSegment(decoded.sub)}`);
    }

    const accessToken = await getFcmAccessToken(sa);
    const results = await Promise.all(
      topics.map((topic) =>
        sendToTopic({
          projectId: sa.projectId,
          accessToken,
          topic,
          channelId: notificationChannelId,
          accentColor,
          title,
          body: messageBody,
          priority,
          data: {
            channel,
            targetType,
            senderId: decoded.sub || '',
          },
        })
      )
    );

    const sentCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - sentCount;
    const firstError = results.find((r) => !r.ok)?.error;

    return res.status(200).json({
      pushed: sentCount > 0,
      configured: true,
      channel,
      topicsCount: topics.length,
      sentCount,
      failedCount,
      ...(firstError ? { error: `رفض FCM الإرسال: ${firstError.slice(0, 140)}` } : {}),
    });
  } catch (err: unknown) {
    console.warn('[notifications/send] error:', err instanceof Error ? err.name : 'UnknownError');
    return res.status(502).json({
      pushed: false,
      configured: true,
      error: 'تعذر إرسال إشعار الهاتف عبر FCM حالياً.',
    });
  }
}
