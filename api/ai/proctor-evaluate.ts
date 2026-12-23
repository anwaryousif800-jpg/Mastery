import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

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

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: { map: Record<string, string>; expiresAt: number } | null = null;
const rateBuckets = new Map<string, number[]>();

async function verifyFirebaseIdToken(token: string): Promise<void> {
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
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    sub?: string;
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
  };
  const nowSec = Math.floor(now / 1000);
  if (payload.aud !== PROJECT_ID) throw new Error('BAD_AUD');
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) throw new Error('BAD_ISS');
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) throw new Error('BAD_SUB');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('EXPIRED');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('BAD_IAT');
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) throw new Error('BAD_AUTH_TIME');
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

function extractText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: unknown;
    steps?: Array<{ type?: unknown; content?: Array<{ type?: unknown; text?: unknown }> }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) return obj.output_text.trim();
  if (Array.isArray(obj.steps)) {
    return obj.steps
      .filter((s) => s?.type === 'model_output' && Array.isArray(s.content))
      .flatMap((s) => s.content || [])
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => String(b.text))
      .join('')
      .trim();
  }
  return '';
}

function fallbackDecision(input: {
  eventType: string;
  warningsUsed: number;
  maxWarnings: number;
  durationAwayMs: number;
  isNativeMobile: boolean;
}) {
  const maxWarnings = Math.max(1, Math.min(10, Math.round(input.maxWarnings || 3)));
  const current = Math.max(0, Math.round(input.warningsUsed || 0));

  if (input.eventType === 'screenshot_shortcut' || input.eventType === 'devtools_shortcut') {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    return {
      action: isFinal ? 'disqualify' : 'warn',
      severity: 'high' as const,
      reason:
        input.eventType === 'screenshot_shortcut'
          ? 'محاولة أخذ لقطة شاشة أثناء الاختبار'
          : 'محاولة فتح أدوات المطور أثناء الاختبار',
      message: isFinal
        ? `تم استبعادك بعد استنفاد عدد التحذيرات المسموح (${maxWarnings}).`
        : `تحذير أمني (${next}/${maxWarnings}): يُمنع تصوير الشاشة أو استخدام أدوات المطور.`,
    };
  }

  if (
    input.isNativeMobile &&
    (input.eventType === 'app_background' || input.eventType === 'window_blur') &&
    input.durationAwayMs > 0 &&
    input.durationAwayMs <= 12_000 &&
    current === 0
  ) {
    return {
      action: 'allow_call_grace' as const,
      severity: 'low' as const,
      reason: 'انقطاع قصير محتمل (مكالمة واردة أو تنبيه نظام)',
      message:
        'لاحظنا انقطاعاً قصيراً (قد يكون مكالمة واردة أو إشعار هاتف). سُمح لك بالعودة هذه المرة دون خصم تحذير.',
    };
  }

  const next = current + 1;
  const isFinal = next >= maxWarnings;
  return {
    action: isFinal ? ('disqualify' as const) : ('warn' as const),
    severity: isFinal ? ('high' as const) : ('medium' as const),
    reason: 'مغادرة شاشة الاختبار أثناء المحاولة',
    message: isFinal
      ? `تم استبعادك من الاختبار بعد الوصول للحد الأقصى من التحذيرات (${maxWarnings}/${maxWarnings}).`
      : `تحذير (${next}/${maxWarnings}): يرجى عدم مغادرة شاشة الاختبار لتجنب الاستبعاد.`,
  };
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : undefined;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  if (isRateLimited(getClientIp(req))) {
    return res.status(429).json({ error: 'تم تجاوز الحد المسموح من الطلبات.' });
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة.' });

  try {
    await verifyFirebaseIdToken(token);
  } catch {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }

  const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
    eventType?: unknown;
    warningsUsed?: unknown;
    maxWarnings?: unknown;
    durationAwayMs?: unknown;
    isNativeMobile?: unknown;
    studentNote?: unknown;
    previousHistory?: unknown;
  };

  const allowedEvents = new Set([
    'visibility_hidden',
    'window_blur',
    'app_background',
    'resize',
    'screenshot_shortcut',
    'devtools_shortcut',
  ]);
  const eventType =
    typeof body?.eventType === 'string' && allowedEvents.has(body.eventType)
      ? body.eventType
      : 'window_blur';
  const warningsUsed =
    typeof body?.warningsUsed === 'number' && Number.isFinite(body.warningsUsed)
      ? Math.max(0, Math.min(20, Math.round(body.warningsUsed)))
      : 0;
  const maxWarnings =
    typeof body?.maxWarnings === 'number' && Number.isFinite(body.maxWarnings)
      ? Math.max(1, Math.min(10, Math.round(body.maxWarnings)))
      : 3;
  const durationAwayMs =
    typeof body?.durationAwayMs === 'number' && Number.isFinite(body.durationAwayMs)
      ? Math.max(0, Math.min(600_000, Math.round(body.durationAwayMs)))
      : 0;
  const isNativeMobile = Boolean(body?.isNativeMobile);
  const studentNote =
    typeof body?.studentNote === 'string' ? body.studentNote.trim().slice(0, 300) : '';
  const previousHistory =
    typeof body?.previousHistory === 'string' ? body.previousHistory.trim().slice(0, 800) : '';

  const fallback = fallbackDecision({
    eventType,
    warningsUsed,
    maxWarnings,
    durationAwayMs,
    isNativeMobile,
  });

  if (
    eventType === 'screenshot_shortcut' ||
    eventType === 'devtools_shortcut' ||
    warningsUsed + 1 > maxWarnings ||
    !process.env.GEMINI_API_KEY
  ) {
    return res.status(200).json(fallback);
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 11_000 },
    });

    const prompt = `أنت مراقب امتحانات ذكي وعادل في منصة "إتقان". قيّم الحدث التالي وأصدر قراراً منظماً بصيغة JSON فقط.

تفاصيل الحدث:
- نوع الحدث: ${eventType}
- التحذيرات المستخدمة حتى الآن: ${warningsUsed}
- الحد الأقصى للتحذيرات قبل الاستبعاد: ${maxWarnings}
- مدة الابتعاد عن شاشة الاختبار بالملي ثانية: ${durationAwayMs}
- هل الطالب على تطبيق أندرويد أصلي: ${isNativeMobile ? 'نعم' : 'لا'}
- توضيح الطالب (إن وجد): ${studentNote || 'لا يوجد'}
- سجل الأحداث السابق: ${previousHistory || 'لا يوجد'}

قواعد الحكم العادل:
1. إذا بدا أن الحدث ناتج عن مكالمة هاتفية واردة غير مقصودة أو تنبيه نظام عابر (انقطاع قصير أقل من 15 ثانية مع عدم وجود سوابق أول مرة)، اختر action = "allow_call_grace" و severity = "low".
2. إذا كان هناك شك بمغادرة الاختبار أو تشتت، اختر action = "warn" و severity = "medium".
3. إذا كانت التحذيرات المستخدمة + 1 وصلت إلى أو تجاوزت ${maxWarnings}، اختر action = "disqualify" و severity = "high".
4. اكتب message قصيرة ومهنية بالعربية للطالب و reason مختصراً جداً بالعربية للمعلم.`;

    const models: Array<{ model: string; level: 'minimal'; timeoutMs: number }> = [
      { model: 'gemini-3.5-flash-lite', level: 'minimal', timeoutMs: 10_000 },
      { model: 'gemini-helium', level: 'minimal', timeoutMs: 16_000 },
    ];

    let rawJson = '';
    for (const m of models) {
      try {
        const ai = new GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: m.timeoutMs },
        });
        const interaction = await ai.interactions.create({
          model: m.model,
          system_instruction:
            'أنت نظام مراقبة اختبارات عادل ودقيق يفرّق بين المكالمات الواردة العارضة ومخالفات الغش المتعمدة ويعيد JSON مطابق للمخطط.',
          input: prompt,
          generation_config: { thinking_level: m.level },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                action: { type: 'string', enum: ['allow_call_grace', 'warn', 'disqualify'] },
                severity: { type: 'string', enum: ['low', 'medium', 'high'] },
                message: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['action', 'severity', 'message', 'reason'],
            },
          },
        });
        rawJson = extractText(interaction);
        if (rawJson) break;
      } catch {
        // try fallback model
      }
    }

    if (!rawJson) return res.status(200).json(fallback);
    const parsed = JSON.parse(rawJson) as {
      action?: string;
      message?: string;
      reason?: string;
    };
    const validActions = new Set(['allow_call_grace', 'warn', 'disqualify']);
    const action = validActions.has(parsed.action || '')
      ? (parsed.action as 'allow_call_grace' | 'warn' | 'disqualify')
      : fallback.action;
    const enforcedAction =
      action === 'warn' && warningsUsed + 1 >= maxWarnings ? 'disqualify' : action;
    const severity =
      enforcedAction === 'disqualify'
        ? 'high'
        : enforcedAction === 'allow_call_grace'
          ? 'low'
          : 'medium';

    return res.status(200).json({
      action: enforcedAction,
      severity,
      message:
        typeof parsed.message === 'string' && parsed.message.trim()
          ? parsed.message.trim().slice(0, 350)
          : fallback.message,
      reason:
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 200)
          : fallback.reason,
    });
  } catch {
    return res.status(200).json(fallback);
  }
}
