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

function isRateLimited(ip: string, maxPerMinute = 20): boolean {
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

function parseServiceAccount(raw: string): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: parsed.private_key.replace(/\\n/g, '\n'),
    };
  } catch {
    return null;
  }
}

async function getOAuthAccessToken(sa: {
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

function resolveTopic(
  channel: 'production' | 'beta',
  target: 'all' | 'updates' | 'teachers' | 'students'
): string {
  const prefix = channel === 'beta' ? 'itqan_beta' : 'itqan';
  switch (target) {
    case 'updates':
      return `${prefix}_updates`;
    case 'teachers':
      return `${prefix}_teachers`;
    case 'students':
      return `${prefix}_students`;
    default:
      return `${prefix}_all`;
  }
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
    const prodConfigured = Boolean(parseServiceAccount(getServiceAccountJson('production')));
    const betaConfigured = Boolean(parseServiceAccount(getServiceAccountJson('beta')));
    return res.status(200).json({
      configured: prodConfigured || betaConfigured,
      production: prodConfigured,
      beta: betaConfigured,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  if (isRateLimited(getClientIp(req))) {
    return res.status(429).json({ error: 'تم تجاوز الحد المسموح من البث المباشر مؤقتاً.' });
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'يرجى تسجيل الدخول بحساب المسؤول للمتابعة.' });
  }

  let decoded: DecodedToken;
  try {
    decoded = await verifyFirebaseIdToken(token);
  } catch {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }

  const isRootAdmin =
    decoded.email_verified === true &&
    decoded.firebase?.sign_in_provider === 'google.com' &&
    (decoded.email || '').toLowerCase() === ROOT_ADMIN_EMAIL;

  if (!isRootAdmin) {
    return res.status(403).json({
      error: 'هذه العملية متاحة فقط للمسؤول الرئيسي الموثّق.',
    });
  }

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
      channel?: unknown;
      target?: unknown;
      title?: unknown;
      body?: unknown;
      priority?: unknown;
      type?: unknown;
      actionUrl?: unknown;
    };

    const channel: 'production' | 'beta' =
      String(body?.channel || '').toLowerCase() === 'beta' ? 'beta' : 'production';
    const rawTarget = String(body?.target || 'all').toLowerCase();
    const target: 'all' | 'updates' | 'teachers' | 'students' =
      rawTarget === 'updates' || rawTarget === 'teachers' || rawTarget === 'students'
        ? rawTarget
        : 'all';
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 160) : '';
    const messageBody = typeof body?.body === 'string' ? body.body.trim().slice(0, 1500) : '';
    const rawPriority = String(body?.priority || 'normal');
    const priority: 'normal' | 'important' | 'urgent' =
      rawPriority === 'urgent' || rawPriority === 'important' ? rawPriority : 'normal';
    const rawType = String(body?.type || 'info');
    const msgType: 'info' | 'warning' | 'update' =
      rawType === 'warning' || rawType === 'update' ? rawType : 'info';
    const rawUrl = typeof body?.actionUrl === 'string' ? body.actionUrl.trim() : '';
    const actionUrl = /^https:\/\/[^\s]+$/i.test(rawUrl) ? rawUrl.slice(0, 500) : '';

    if (!title || !messageBody) {
      return res.status(400).json({ error: 'يرجى إدخال عنوان الإعلان ونص الرسالة.' });
    }

    const sa = parseServiceAccount(getServiceAccountJson(channel));
    const topic = resolveTopic(channel, target);

    if (!sa) {
      return res.status(200).json({
        pushed: false,
        configured: false,
        channel,
        topic,
        reason: 'FIREBASE_SERVICE_ACCOUNT_JSON_MISSING',
        message:
          'تم حفظ الإعلان في Firestore بنجاح، لكن مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضبوط في الخادم لإرسال دفع FCM للهواتف المقفولة.',
      });
    }

    const accessToken = await getOAuthAccessToken(sa);
    const androidChannelId = channel === 'beta' ? 'itqan_beta_updates' : 'itqan_updates';
    const accentColor = channel === 'beta' ? '#F59E0B' : '#0284C7';
    const fcmPayload = {
      message: {
        topic,
        notification: {
          title,
          body: messageBody,
        },
        android: {
          priority: 'HIGH',
          ttl: '86400s',
          notification: {
            channel_id: androidChannelId,
            icon: 'ic_stat_itqan',
            color: accentColor,
            sound: 'default',
            default_vibrate_timings: true,
            notification_priority: 'PRIORITY_HIGH',
          },
        },
        data: {
          type: msgType === 'update' && actionUrl ? 'app_update' : 'announcement',
          announcementType: msgType,
          priority,
          channel,
          target,
          title,
          body: messageBody,
          ...(actionUrl ? { downloadUrl: actionUrl, actionUrl } : {}),
        },
      },
    };

    const resp = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(fcmPayload),
      }
    );

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return res.status(502).json({
        pushed: false,
        configured: true,
        channel,
        topic,
        error: `رفض FCM الطلب (${resp.status}).`,
        detail: errText.slice(0, 180),
      });
    }

    const result = (await resp.json().catch(() => ({}))) as { name?: string };
    return res.status(200).json({
      pushed: true,
      configured: true,
      channel,
      topic,
      messageId: result.name || 'ok',
    });
  } catch (err: unknown) {
    console.warn('[admin/broadcast-push] error:', err instanceof Error ? err.name : 'UnknownError');
    return res.status(502).json({
      pushed: false,
      configured: true,
      error: 'تعذر إرسال إشعار الدفع الفوري عبر FCM حالياً.',
    });
  }
}
