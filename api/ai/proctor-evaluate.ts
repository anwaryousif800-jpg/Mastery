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
  'https://mastery-steel.vercel.app',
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

function isAllowedOrigin(origin: string | undefined, req?: ReqLike): boolean {
  if (!origin) return false;
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ORIGINS, ...envOrigins]);
  if (allowed.has(origin)) return true;
  if (process.env.APP_URL) {
    try {
      if (origin === new URL(process.env.APP_URL).origin) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (process.env.VERCEL_URL && origin === `https://${process.env.VERCEL_URL}`) return true;
  if (
    process.env.VERCEL_PROJECT_PRODUCTION_URL &&
    origin === `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  ) {
    return true;
  }
  if (req) {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host;
    const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost || '').split(',')[0].trim();
    if (host) {
      try {
        if (new URL(origin).host.toLowerCase() === host.toLowerCase()) return true;
      } catch {
        // ignore malformed Origin
      }
    }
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

type ProctorClassification =
  | 'excuse_network'
  | 'excuse_battery'
  | 'excuse_call'
  | 'active_call'
  | 'intentional_exit'
  | 'multi_tab'
  | 'security_violation';

interface DeviceSignals {
  isOnline?: boolean;
  wasOfflineDuringAway?: boolean;
  offlineBeforeExit?: boolean;
  connectionEffectiveType?: string;
  connectionRttMs?: number;
  batteryLevelBefore?: number | null;
  batteryLevelNow?: number | null;
  batteryChargingBefore?: boolean | null;
  batteryChargingNow?: boolean | null;
  audioInterrupted?: boolean;
  activeCallDetected?: boolean;
  callKind?: string;
  multiTabDetected?: boolean;
  previousGraceCount?: number;
  exitCount?: number;
}

function numOrNull(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function fallbackDecision(input: {
  eventType: string;
  warningsUsed: number;
  maxWarnings: number;
  durationAwayMs: number;
  isNativeMobile: boolean;
  signals: DeviceSignals;
}) {
  const maxWarnings = Math.max(1, Math.min(10, Math.round(input.maxWarnings || 3)));
  const current = Math.max(0, Math.round(input.warningsUsed || 0));
  const graceCount = Math.max(0, input.signals.previousGraceCount ?? 0);

  if (input.eventType === 'screenshot_shortcut' || input.eventType === 'devtools_shortcut') {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    return {
      action: isFinal ? ('disqualify' as const) : ('warn' as const),
      severity: 'high' as const,
      classification: 'security_violation' as ProctorClassification,
      reason:
        input.eventType === 'screenshot_shortcut'
          ? 'محاولة أخذ لقطة شاشة أثناء الاختبار'
          : 'محاولة فتح أدوات المطور أثناء الاختبار',
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بعد استنفاد عدد التحذيرات المسموح (${maxWarnings}).`
        : `تحذير أمني (${next}/${maxWarnings}): يُمنع تصوير الشاشة أو استخدام أدوات المطور.`,
    };
  }

  if (input.eventType === 'multi_tab' || input.signals.multiTabDetected) {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    return {
      action: isFinal ? ('disqualify' as const) : ('warn' as const),
      severity: 'high' as const,
      classification: 'multi_tab' as ProctorClassification,
      reason: 'فتح تبويب ثانٍ لنفس الاختبار أثناء المحاولة',
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بسبب فتح أكثر من تبويب للاختبار (${maxWarnings}/${maxWarnings}).`
        : `تحذير (${next}/${maxWarnings}): تم رصد فتح تبويب ثانٍ للاختبار. يُمنع فتح الاختبار في أكثر من نافذة.`,
    };
  }

  if (
    input.eventType === 'active_call' ||
    (Boolean(input.signals.activeCallDetected) && input.signals.callKind !== 'ringing')
  ) {
    const next = current + 1;
    const isFinal = next >= maxWarnings;
    const callLabel =
      input.signals.callKind === 'voip'
        ? 'مكالمة تطبيق (مثل واتساب أو ماسنجر)'
        : input.signals.callKind === 'cellular'
          ? 'مكالمة هاتفية نشطة'
          : input.signals.callKind === 'mic_hijack'
            ? 'استخدام الميكروفون من مكالمة أو تطبيق آخر'
            : 'مكالمة صوتية أو مرئية نشطة';
    return {
      action: isFinal ? ('disqualify' as const) : ('warn' as const),
      severity: 'high' as const,
      classification: 'active_call' as ProctorClassification,
      reason: `رصد ${callLabel} أثناء الاختبار`,
      message: isFinal
        ? `تم إغلاق الاختبار واستبعادك بسبب إجراء أو الاستمرار في ${callLabel} (${maxWarnings}/${maxWarnings}).`
        : `تحذير (${next}/${maxWarnings}): تم رصد ${callLabel} أثناء الاختبار. يُرجى إنهاء المكالمة فوراً لتجنب الاستبعاد النهائي.`,
    };
  }

  const batteryBefore = input.signals.batteryLevelBefore;
  const batteryNow = input.signals.batteryLevelNow;
  const wasLowBattery =
    typeof batteryBefore === 'number' &&
    batteryBefore >= 0 &&
    batteryBefore <= 12 &&
    input.signals.batteryChargingBefore !== true;
  if (
    wasLowBattery &&
    (input.signals.batteryChargingNow === true ||
      (typeof batteryNow === 'number' && batteryNow <= 15) ||
      input.durationAwayMs >= 30_000) &&
    graceCount < 2
  ) {
    return {
      action: 'allow_call_grace' as const,
      severity: 'low' as const,
      classification: 'excuse_battery' as ProctorClassification,
      reason: 'انقطاع بسبب نفاد البطارية أو انخفاض شديد في الشحن',
      message:
        'رصد النظام انخفاضاً حرجاً في البطارية قبل الانقطاع. سُمح لك بالاستكمال دون خصم تحذير مع توثيق السبب للمعلم.',
    };
  }

  const eff = (input.signals.connectionEffectiveType || '').toLowerCase();
  const hasNetworkIssue =
    Boolean(input.signals.wasOfflineDuringAway || input.signals.offlineBeforeExit) ||
    input.signals.isOnline === false ||
    eff === 'slow-2g' ||
    eff === '2g' ||
    (typeof input.signals.connectionRttMs === 'number' && input.signals.connectionRttMs >= 900);
  if (hasNetworkIssue && graceCount < 2) {
    return {
      action: 'allow_call_grace' as const,
      severity: 'low' as const,
      classification: 'excuse_network' as ProctorClassification,
      reason: 'انقطاع أو ضعف شديد في اتصال الإنترنت',
      message:
        'رصد النظام انقطاعاً أو ضعفاً شديداً في الإنترنت أثناء المحاولة. سُمح لك بالاستكمال دون خصم تحذير مع توثيق السبب للمعلم.',
    };
  }

  const realCall = Boolean(input.signals.audioInterrupted) && input.durationAwayMs <= 45_000;
  const briefMobileInterrupt =
    input.isNativeMobile &&
    (input.eventType === 'app_background' || input.eventType === 'window_blur') &&
    input.durationAwayMs > 0 &&
    input.durationAwayMs <= 12_000 &&
    current === 0;
  if ((realCall || briefMobileInterrupt) && graceCount < 2) {
    return {
      action: 'allow_call_grace' as const,
      severity: 'low' as const,
      classification: 'excuse_call' as ProctorClassification,
      reason: realCall
        ? 'انقطاع بسبب مكالمة هاتفية واردة (توقف الصوت مؤقتاً)'
        : 'انقطاع قصير محتمل (مكالمة واردة أو تنبيه نظام)',
      message:
        'لاحظنا انقطاعاً قصيراً (قد يكون مكالمة واردة أو إشعار هاتف). سُمح لك بالعودة هذه المرة دون خصم تحذير.',
    };
  }

  const next = current + 1;
  const isFinal = next >= maxWarnings;
  return {
    action: isFinal ? ('disqualify' as const) : ('warn' as const),
    severity: isFinal ? ('high' as const) : ('medium' as const),
    classification: 'intentional_exit' as ProctorClassification,
    reason:
      input.eventType === 'app_exit_return'
        ? 'إغلاق التطبيق أو الخروج منه ثم العودة للاختبار بدون عذر تقني'
        : input.eventType === 'visibility_hidden'
          ? 'التبديل إلى تبويب آخر أو إخفاء شاشة الاختبار'
          : 'مغادرة شاشة الاختبار بدون عذر تقني',
    message: isFinal
      ? `تم إغلاق الاختبار واستبعادك بعد الوصول للحد الأقصى من التحذيرات (${maxWarnings}/${maxWarnings}).`
      : `تحذير (${next}/${maxWarnings}): تم رصد خروج من شاشة الاختبار بدون عذر تقني (النت والبطارية سليمان). تكرار الخروج سيغلق الاختبار نهائياً.`,
  };
}

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : undefined;
  if (origin && isAllowedOrigin(origin, req)) {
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
    signals?: Record<string, unknown>;
  };

  const allowedEvents = new Set([
    'visibility_hidden',
    'window_blur',
    'app_background',
    'app_exit_return',
    'multi_tab',
    'active_call',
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
      ? Math.max(0, Math.min(3_600_000, Math.round(body.durationAwayMs)))
      : 0;
  const isNativeMobile = Boolean(body?.isNativeMobile);
  const studentNote =
    typeof body?.studentNote === 'string' ? body.studentNote.trim().slice(0, 300) : '';
  const previousHistory =
    typeof body?.previousHistory === 'string' ? body.previousHistory.trim().slice(0, 800) : '';

  const rawSignals = body?.signals && typeof body.signals === 'object' ? body.signals : {};
  const signals: DeviceSignals = {
    isOnline: typeof rawSignals.isOnline === 'boolean' ? rawSignals.isOnline : undefined,
    wasOfflineDuringAway: Boolean(rawSignals.wasOfflineDuringAway),
    offlineBeforeExit: Boolean(rawSignals.offlineBeforeExit),
    connectionEffectiveType:
      typeof rawSignals.connectionEffectiveType === 'string'
        ? rawSignals.connectionEffectiveType.trim().slice(0, 20)
        : '',
    connectionRttMs: numOrNull(rawSignals.connectionRttMs, 0, 60_000) ?? undefined,
    batteryLevelBefore: numOrNull(rawSignals.batteryLevelBefore, 0, 100),
    batteryLevelNow: numOrNull(rawSignals.batteryLevelNow, 0, 100),
    batteryChargingBefore:
      typeof rawSignals.batteryChargingBefore === 'boolean'
        ? rawSignals.batteryChargingBefore
        : null,
    batteryChargingNow:
      typeof rawSignals.batteryChargingNow === 'boolean' ? rawSignals.batteryChargingNow : null,
    audioInterrupted: Boolean(rawSignals.audioInterrupted),
    activeCallDetected: Boolean(rawSignals.activeCallDetected),
    callKind:
      rawSignals.callKind === 'voip' ||
      rawSignals.callKind === 'cellular' ||
      rawSignals.callKind === 'ringing' ||
      rawSignals.callKind === 'mic_hijack'
        ? rawSignals.callKind
        : '',
    multiTabDetected: Boolean(rawSignals.multiTabDetected),
    previousGraceCount: numOrNull(rawSignals.previousGraceCount, 0, 20) ?? 0,
    exitCount: numOrNull(rawSignals.exitCount, 0, 50) ?? 1,
  };

  const fallback = fallbackDecision({
    eventType,
    warningsUsed,
    maxWarnings,
    durationAwayMs,
    isNativeMobile,
    signals,
  });

  if (
    eventType === 'screenshot_shortcut' ||
    eventType === 'devtools_shortcut' ||
    eventType === 'multi_tab' ||
    eventType === 'active_call' ||
    (signals.activeCallDetected && signals.callKind !== 'ringing') ||
    signals.multiTabDetected ||
    !process.env.GEMINI_API_KEY
  ) {
    return res.status(200).json(fallback);
  }

  try {
    const prompt = `أنت مساعد ومراقب امتحانات ذكي وعادل في منصة "إتقان". مهمتك الفصل بدقة بين:
- خروج الطالب المتعمد للغش (فتح تطبيق آخر، تبديل تبويب، إغلاق التطبيق والعودة)
- الأعذار التقنية الحقيقية غير المقصودة (انقطاع أو ضعف الإنترنت، نفاد شحن البطارية، أو مكالمة هاتفية واردة غصب عنه).

أعد JSON فقط مطابقاً للمخطط.

بيانات الحدث والأجهزة الحقيقية:
- نوع الحدث: ${eventType}
- مدة الابتعاد بالملي ثانية: ${durationAwayMs} (${Math.round(durationAwayMs / 1000)} ثانية)
- عدد مرات الخروج في هذه المحاولة: ${signals.exitCount}
- عدد الأعذار المقبولة سابقاً في هذه المحاولة: ${signals.previousGraceCount}
- التحذيرات المستخدمة حالياً: ${warningsUsed} / ${maxWarnings}
- هل الطالب على تطبيق أندرويد أصلي: ${isNativeMobile ? 'نعم' : 'لا'}
- حالة الإنترنت الآن: ${signals.isOnline === false ? 'مقطوع' : 'متصل'}
- انقطع الإنترنت قبل الخروج مباشرة: ${signals.offlineBeforeExit ? 'نعم' : 'لا'}
- انقطع الإنترنت أثناء فترة الغياب: ${signals.wasOfflineDuringAway ? 'نعم' : 'لا'}
- نوع/سرعة الشبكة: ${signals.connectionEffectiveType || 'غير معروف'} | زمن الاستجابة (RTT): ${signals.connectionRttMs ?? 'غير معروف'}ms
- البطارية قبل الخروج: ${signals.batteryLevelBefore ?? 'غير متاح'}% (يشحن: ${signals.batteryChargingBefore === true ? 'نعم' : signals.batteryChargingBefore === false ? 'لا' : 'غير معروف'})
- البطارية بعد العودة: ${signals.batteryLevelNow ?? 'غير متاح'}% (يشحن: ${signals.batteryChargingNow === true ? 'نعم' : signals.batteryChargingNow === false ? 'لا' : 'غير معروف'})
- انقطاع الميكروفون/الصوت من النظام (مؤشر مكالمة واردة): ${signals.audioInterrupted ? 'نعم' : 'لا'}
- توضيح الطالب (لا تصدقه وحده بدون دليل من الإشارات أعلاه): ${studentNote || 'لا يوجد'}
- سجل الأحداث السابق: ${previousHistory || 'لا يوجد'}

قواعد الحكم الصارمة والعادلة:
1. عذر بطارية (excuse_battery): فقط إذا كانت البطارية قبل الخروج <= 12% وغير مشحونة، وعاد يشحن أو ما زالت <= 15% أو غاب >= 30 ثانية، وعدد الأعذار السابقة < 2 => allow_call_grace.
2. عذر إنترنت (excuse_network): فقط إذا ثبت انقطاع الإنترنت (offlineBeforeExit أو wasOfflineDuringAway أو isOnline=false) أو شبكة ضعيفة جداً (slow-2g/2g أو RTT >= 900ms)، وعدد الأعذار السابقة < 2 => allow_call_grace.
3. عذر مكالمة (excuse_call): إذا انقطع الصوت/الميكروفون بسبب النظام (audioInterrupted=true ومدة <= 45 ثانية) أو انقطاع قصير <= 12 ثانية على أندرويد أول مرة بدون سوابق، وعدد الأعذار السابقة < 2 => allow_call_grace.
4. خروج متعمد (intentional_exit): إذا كانت الشبكة سليمة والبطارية طبيعية ولا يوجد مؤشر مكالمة، أو استُنفدت الأعذار (>= 2) => إذا (${warningsUsed} + 1 >= ${maxWarnings}) اختر disqualify و severity="high"، وإلا warn و severity="medium".
5. اكتب message قصيرة وواضحة بالعربية للطالب توضح سبب القرار، و reason موجزاً للمعلم يذكر الدليل التقني الفعلي (مثل: نسبة البطارية أو حالة النت أو مدة الغياب).`;

    const models: Array<{ model: string; level: 'minimal'; timeoutMs: number }> = [
      { model: 'gemini-3.5-flash-lite', level: 'minimal', timeoutMs: 8_000 },
      { model: 'gemini-helium', level: 'minimal', timeoutMs: 11_000 },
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
            'أنت نظام مراقبة اختبارات ذكي وعادل في منصة إتقان يعتمد على الأدلة التقنية الحقيقية (النت، البطارية، انقطاع الصوت، مدة الغياب) للتمييز بين الأعذار الحقيقية والخروج المتعمد ويعيد JSON فقط.',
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
                classification: {
                  type: 'string',
                  enum: [
                    'excuse_network',
                    'excuse_battery',
                    'excuse_call',
                    'intentional_exit',
                    'multi_tab',
                    'security_violation',
                  ],
                },
                message: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['action', 'severity', 'classification', 'message', 'reason'],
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
    const cleanedJson = rawJson
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleanedJson) as {
      action?: string;
      classification?: string;
      message?: string;
      reason?: string;
    };

    const validActions = new Set(['allow_call_grace', 'warn', 'disqualify']);
    const validClasses = new Set([
      'excuse_network',
      'excuse_battery',
      'excuse_call',
      'intentional_exit',
      'multi_tab',
      'security_violation',
    ]);

    let action = validActions.has(parsed.action || '')
      ? (parsed.action as 'allow_call_grace' | 'warn' | 'disqualify')
      : fallback.action;
    let classification = validClasses.has(parsed.classification || '')
      ? (parsed.classification as ProctorClassification)
      : fallback.classification;

    // Hard server invariant: never grant unlimited graces or excuse deliberate exits without evidence
    const graceCount = Math.max(0, signals.previousGraceCount ?? 0);
    if (action === 'allow_call_grace' && graceCount >= 2) {
      action = warningsUsed + 1 >= maxWarnings ? 'disqualify' : 'warn';
      classification = 'intentional_exit';
    }
    if (action === 'allow_call_grace' && fallback.action !== 'allow_call_grace' && !signals.audioInterrupted) {
      action = fallback.action;
      classification = fallback.classification;
    }
    if (action === 'warn' && warningsUsed + 1 >= maxWarnings) {
      action = 'disqualify';
    }

    const severity =
      action === 'disqualify' ? 'high' : action === 'allow_call_grace' ? 'low' : 'medium';

    return res.status(200).json({
      action,
      severity,
      classification,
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
