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

const ALLOWED_VOICES = new Set(['Charon', 'Kore', 'Puck', 'Fenrir', 'Zephyr']);

// Bounded LRU cache (max 40 WAV entries) to save quota and latency
const MAX_TTS_CACHE = 40;
const ttsCache = new Map<string, string>();

let cachedAudioAi: GoogleGenAI | null = null;
function getAudioAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY_MISSING');
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 24_000,
      },
    });
  }
  return cachedAudioAi;
}

interface DecodedFirebaseToken {
  sub?: string;
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
}

async function getGooglePublicCerts(force = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!force && cachedCerts && now < cachedCerts.expiresAt) return cachedCerts.map;
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) throw new Error('CERT_FETCH_FAILED');
  const map = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const maxAgeMs = match ? Math.max(60, Number(match[1])) * 1000 : 3600_000;
  cachedCerts = { map, expiresAt: now + maxAgeMs };
  return map;
}

async function verifyFirebaseIdToken(token: string): Promise<DecodedFirebaseToken> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('MALFORMED_JWT');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('INVALID_ALG');
  let certs = await getGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) throw new Error('UNKNOWN_KID');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(cert, Buffer.from(sigB64, 'base64url'))) throw new Error('BAD_SIGNATURE');
  const payload = JSON.parse(
    Buffer.from(payloadB64, 'base64url').toString('utf8')
  ) as DecodedFirebaseToken;
  const nowSec = Math.floor(Date.now() / 1000);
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
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...meta });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function extractOutputAudioBase64(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_audio?: { data?: unknown };
    outputs?: Array<{ type?: unknown; data?: unknown }>;
    steps?: Array<{
      type?: unknown;
      content?: Array<{ type?: unknown; data?: unknown }>;
    }>;
  };
  if (typeof obj.output_audio?.data === 'string' && obj.output_audio.data.length > 0) {
    return obj.output_audio.data;
  }
  if (Array.isArray(obj.outputs)) {
    for (const out of obj.outputs) {
      if (out?.type === 'audio' && typeof out.data === 'string' && out.data.length > 0) {
        return out.data;
      }
    }
  }
  if (Array.isArray(obj.steps)) {
    for (const step of obj.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const block of step.content) {
        if (block?.type === 'audio' && typeof block.data === 'string' && block.data.length > 0) {
          return block.data;
        }
      }
    }
  }
  return '';
}

function setCache(key: string, value: string) {
  if (ttsCache.has(key)) {
    ttsCache.delete(key);
  } else if (ttsCache.size >= MAX_TTS_CACHE) {
    const oldest = ttsCache.keys().next().value;
    if (oldest) ttsCache.delete(oldest);
  }
  ttsCache.set(key, value);
}

export default async function handler(req: ReqLike, res: ResLike) {
  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : undefined;
  const allowedOrigin = isAllowedOrigin(origin);

  if (allowedOrigin && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }

  if (req.method === 'OPTIONS') {
    if (!allowedOrigin) {
      res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
      return;
    }
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
    return;
  }

  if (origin && !allowedOrigin) {
    res.status(403).json({ error: 'مصدر الطلب غير مسموح به.' });
    return;
  }

  if (isRateLimited(getClientIp(req), 30)) {
    res.status(429).json({
      error: 'تم تجاوز الحد المسموح من طلبات الصوت. يرجى الانتظار قليلاً.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  const headerStr = typeof authHeader === 'string' ? authHeader : '';
  const token = headerStr.startsWith('Bearer ') ? headerStr.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول للاستماع إلى شرح الدرس.' });
    return;
  }

  try {
    await verifyFirebaseIdToken(token);
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
    return;
  }

  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      text?: unknown;
      voice?: unknown;
    };

    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : 'Charon';
    const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Charon';

    if (!text || text.length > 1200) {
      res.status(400).json({ error: 'نص الشرح الصوتي غير صالح (الحد الأقصى 1200 حرف).' });
      return;
    }

    const cacheKey = crypto.createHash('sha256').update(`${voice}:${text}`).digest('hex');
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      setCache(cacheKey, cached);
      res.json({ audioBase64: cached, mimeType: 'audio/wav', cached: true });
      return;
    }

    const audioAi = getAudioAi();
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Clear, warm Arabic teacher explaining a lesson clearly at a steady pace',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'ar-EG', voice }],
      },
      store: false,
    } as Parameters<typeof audioAi.interactions.create>[0]);

    const audioBase64 = extractOutputAudioBase64(interaction);
    if (!audioBase64) {
      throw new Error('EMPTY_AUDIO_RESPONSE');
    }

    setCache(cacheKey, audioBase64);
    res.json({ audioBase64, mimeType: 'audio/wav', cached: false });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'unknown_error';
    logEvent('warn', 'ai_lesson_tts_failed', {
      reason: msg === 'GEMINI_API_KEY_MISSING' ? 'missing_key' : msg.slice(0, 100),
    });
    if (msg === 'GEMINI_API_KEY_MISSING') {
      res.status(503).json({ error: 'خدمة النطق الصوتي غير مفعّلة حالياً على الخادم.' });
      return;
    }
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({ error: 'تم بلوغ الحد المؤقت للخدمة الصوتية. حاول بعد قليل.' });
      return;
    }
    res.status(503).json({ error: 'تعذر توليد الصوت العربي مؤقتاً.' });
  }
}
