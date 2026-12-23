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

const OK_RESPONSE = {
  violationDetected: false,
  violationType: 'ok',
  action: 'ok',
  severity: 'low',
  message: '',
  reason: '',
};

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

  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({ error: 'خدمة المراقبة الذكية غير مفعّلة على الخادم.' });
  }

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
      micSpeechDetected?: unknown;
      micLevel?: unknown;
      warningsUsed?: unknown;
      maxWarnings?: unknown;
    };

    const rawImage = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const cleanBase64 = rawImage.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    const mimeType =
      body?.mimeType === 'image/png' || body?.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';
    const micSpeechDetected = Boolean(body?.micSpeechDetected);
    const micLevel =
      typeof body?.micLevel === 'number' && Number.isFinite(body.micLevel)
        ? Math.max(0, Math.min(100, Math.round(body.micLevel)))
        : 0;
    const warningsUsed =
      typeof body?.warningsUsed === 'number' && Number.isFinite(body.warningsUsed)
        ? Math.max(0, Math.min(20, Math.round(body.warningsUsed)))
        : 0;
    const maxWarnings =
      typeof body?.maxWarnings === 'number' && Number.isFinite(body.maxWarnings)
        ? Math.max(1, Math.min(10, Math.round(body.maxWarnings)))
        : 3;

    if (!cleanBase64 && !micSpeechDetected) {
      return res.status(200).json(OK_RESPONSE);
    }
    if (cleanBase64 && cleanBase64.length > 600_000) {
      return res.status(413).json({ error: 'حجم لقطة الكاميرا كبير جداً.' });
    }

    const blocks: Array<
      | { type: 'image'; mime_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }
      | { type: 'text'; text: string }
    > = [];
    if (cleanBase64) {
      blocks.push({ type: 'image', mime_type: mimeType, data: cleanBase64 });
    }
    blocks.push({
      type: 'text',
      text: `أنت مراقب امتحانات ذكي ودقيق في منصة "إتقان". افحص لقطة الكاميرا الحالية للطالب (إن وُجدت) وبيانات الميكروفون ثم أعد JSON فقط.

بيانات الميكروفون الحالية:
- هل رُصد كلام/صوت واضح من الميكروفون؟ ${micSpeechDetected ? 'نعم' : 'لا'}
- مستوى الصوت الأقصى النسبي (0-100): ${micLevel}
- التحذيرات المستخدمة حالياً: ${warningsUsed} / ${maxWarnings}

معايير المراقبة الدقيقة:
1. إذا كان "رُصد كلام/صوت واضح" = نعم ومستوى الصوت >= 16 => هذه مخالفة صوتية واضحة (احتمال حديث الطالب أو سؤال شخص بجانبه عن الإجابة). يجب إرجاع violationDetected = true و violationType = "voice_detected".
2. افحص اتجاه رأس الطالب ونظره في الصورة بدقة:
   - "looking_away": إذا كان الطالب يلتفت برأسه أو ينظر بعينيه بشكل واضح لليمين أو اليسار أو للأسفل أو بعيداً عن الشاشة (حتى بدون ظهور هاتف).
   - "camera_blocked": الكاميرا مغطاة أو سوداء أو غير واضحة عمداً.
   - "no_face": وجه الطالب غير ظاهر أو غادر الكادر.
   - "multiple_faces": ظهور أكثر من شخص في الصورة.
   - "phone_or_notes": هاتف أو ورقة/كتاب بيد الطالب أو أمامه.
3. فقط إذا كان وجه الطالب موجّهاً مباشرة للشاشة وحده ولا يوجد هاتف/ملاحظات و"رُصد كلام/صوت" = لا => violationDetected = false و violationType = "ok" و action = "ok".
4. عند وجود مخالفة: إذا كانت (${warningsUsed} + 1) >= ${maxWarnings} اجعل action = "disqualify" وإلا "warn".
5. اكتب message عربية قصيرة ومباشرة للطالب توضّح السبب، وreason مختصراً للمعلم.`,
    });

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
            'أنت نظام مراقبة بصرية وصوتية عادل للامتحانات الإلكترونية. لا تُبلّغ عن مخالفات إلا بدليل واضح وتُعيد JSON مطابقاً للمخطط فقط.',
          input: blocks,
          generation_config: { thinking_level: m.level },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                violationDetected: { type: 'boolean' },
                violationType: {
                  type: 'string',
                  enum: [
                    'ok',
                    'camera_blocked',
                    'no_face',
                    'multiple_faces',
                    'phone_or_notes',
                    'looking_away',
                    'voice_detected',
                  ],
                },
                action: { type: 'string', enum: ['ok', 'warn', 'disqualify'] },
                severity: { type: 'string', enum: ['low', 'medium', 'high'] },
                message: { type: 'string' },
                reason: { type: 'string' },
              },
              required: ['violationDetected', 'violationType', 'action', 'severity', 'message', 'reason'],
            },
          },
        });
        rawJson = extractText(interaction);
        if (rawJson) break;
      } catch (err: unknown) {
        const errName = err instanceof Error ? err.name : 'UnknownError';
        console.warn(`[media-proctor-check] model ${m.model} failed (${errName})`);
      }
    }

    if (!rawJson) {
      return res.status(503).json({ error: 'تعذر تحليل لقطة الكاميرا عبر الخادم مؤقتاً.' });
    }

    const cleanedJson = rawJson
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const parsed = JSON.parse(cleanedJson) as {
      violationDetected?: boolean;
      violationType?: string;
      message?: string;
      reason?: string;
    };

    const allowedTypes = new Set([
      'ok',
      'camera_blocked',
      'no_face',
      'multiple_faces',
      'phone_or_notes',
      'looking_away',
      'voice_detected',
    ]);
    let violationType = allowedTypes.has(parsed.violationType || '')
      ? parsed.violationType!
      : 'ok';
    let hasViolation = Boolean(parsed.violationDetected) && violationType !== 'ok';

    // Safety net: sustained speech reported by client audio detector must not be silently dismissed
    if (!hasViolation && micSpeechDetected && micLevel >= 18) {
      hasViolation = true;
      violationType = 'voice_detected';
    }

    if (!hasViolation) {
      return res.status(200).json(OK_RESPONSE);
    }

    const enforcedAction = warningsUsed + 1 >= maxWarnings ? 'disqualify' : 'warn';
    const fallbackReasons: Record<string, string> = {
      camera_blocked: 'تغطية أو حجب الكاميرا أثناء الاختبار',
      no_face: 'عدم ظهور الطالب أمام الكاميرا',
      multiple_faces: 'ظهور أكثر من شخص في نطاق الكاميرا',
      phone_or_notes: 'رصد هاتف أو ملاحظات غير مسموح بها',
      looking_away: 'إبعاد النظر أو الالتفات بعيداً عن شاشة الاختبار',
      voice_detected: 'رصد صوت كلام أو همس أثناء الاختبار',
    };
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim().slice(0, 160)
        : fallbackReasons[violationType] || 'مخالفة مراقبة الكاميرا أو الميكروفون';
    const message =
      typeof parsed.message === 'string' && parsed.message.trim()
        ? parsed.message.trim().slice(0, 300)
        : enforcedAction === 'disqualify'
          ? `تم استبعادك بعد استنفاد التحذيرات (${maxWarnings}/${maxWarnings}): ${reason}.`
          : `تحذير مراقبة (${warningsUsed + 1}/${maxWarnings}): ${reason}.`;

    return res.status(200).json({
      violationDetected: true,
      violationType,
      action: enforcedAction,
      severity: enforcedAction === 'disqualify' ? 'high' : 'medium',
      message,
      reason,
    });
  } catch {
    return res.status(503).json({ error: 'تعذر فحص لقطة المراقبة مؤقتاً.' });
  }
}
