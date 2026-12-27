import path from 'path';
import crypto from 'node:crypto';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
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

interface DecodedFirebaseToken {
  sub?: string;
  aud?: string;
  iss?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string };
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
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as DecodedFirebaseToken;
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== PROJECT_ID) throw new Error('BAD_AUD');
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) throw new Error('BAD_ISS');
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) throw new Error('BAD_SUB');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('EXPIRED');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('BAD_IAT');
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) throw new Error('BAD_AUTH_TIME');
  return payload;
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
  // Allow exact same-origin requests (e.g. preview domains, custom domains)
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

function isRateLimited(ip: string, maxPerMinute = 15): boolean {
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
  if (!token) {
    return res.status(401).json({ error: 'يجب تسجيل الدخول بحساب معلم مصرح له لاستخدام هذه الميزة.' });
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (!decoded.email_verified || decoded.firebase?.sign_in_provider !== 'google.com') {
      return res
        .status(403)
        .json({ error: 'هذه الميزة متاحة فقط للمعلمين المسجلين بحساب Google موثق.' });
    }
  } catch {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({ error: 'خدمة تفريغ الأسئلة غير مفعّلة حالياً على الخادم.' });
  }

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
      fileName?: unknown;
      mimeType?: unknown;
      base64Data?: unknown;
      textContent?: unknown;
      subject?: unknown;
      defaultPoints?: unknown;
      maxQuestions?: unknown;
      extraInstructions?: unknown;
    };

    const fileName = typeof body?.fileName === 'string' ? body.fileName.trim() : 'notes';
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const base64Data = typeof body?.base64Data === 'string' ? body.base64Data.trim() : '';
    const rawTextContent = typeof body?.textContent === 'string' ? body.textContent.trim() : '';
    const defaultSubject =
      typeof body?.subject === 'string' && body.subject.trim()
        ? body.subject.trim().slice(0, 80)
        : 'عام';
    const defaultPoints =
      typeof body?.defaultPoints === 'number' &&
      body.defaultPoints >= 0.5 &&
      body.defaultPoints <= 100
        ? body.defaultPoints
        : 1;
    const maxQuestions =
      typeof body?.maxQuestions === 'number'
        ? Math.min(60, Math.max(1, Math.round(body.maxQuestions)))
        : 25;
    const extraInstructions =
      typeof body?.extraInstructions === 'string'
        ? body.extraInstructions.trim().slice(0, 500)
        : '';

    if (!base64Data && !rawTextContent) {
      return res.status(400).json({ error: 'يرجى رفع ملف أو لصق محتوى المذكرة أولاً.' });
    }

    type AllowedImageMime = 'image/png' | 'image/webp' | 'image/jpeg' | 'image/heic' | 'image/heif';
    const ext = path.extname(fileName).toLowerCase();
    const blocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: AllowedImageMime; data: string }
      | { type: 'document'; mime_type: 'application/pdf'; data: string }
    > = [];

    if (rawTextContent) {
      blocks.push({
        type: 'text',
        text: `محتوى النص المرفق:\n${rawTextContent.slice(0, 120000)}`,
      });
    }

    if (base64Data) {
      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.byteLength > 4 * 1024 * 1024) {
        return res.status(413).json({
          error:
            'حجم الملف كبير على خادم التفريغ. يرجى ضغط ملف PDF (يفضل أقل من 2.8 ميجابايت) أو تقسيمه أو رفع صور الصفحات.',
        });
      }
      if (mimeType === 'application/pdf' || ext === '.pdf') {
        blocks.push({ type: 'document', mime_type: 'application/pdf', data: base64Data });
      } else if (
        mimeType.startsWith('image/') ||
        ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].includes(ext)
      ) {
        const allowed: AllowedImageMime[] = [
          'image/png',
          'image/webp',
          'image/jpeg',
          'image/heic',
          'image/heif',
        ];
        let resolved: AllowedImageMime = 'image/jpeg';
        if (allowed.includes(mimeType as AllowedImageMime)) resolved = mimeType as AllowedImageMime;
        else if (ext === '.png') resolved = 'image/png';
        else if (ext === '.webp') resolved = 'image/webp';
        else if (ext === '.heic') resolved = 'image/heic';
        else if (ext === '.heif') resolved = 'image/heif';
        blocks.push({ type: 'image', mime_type: resolved, data: base64Data });
      } else if (
        ext === '.docx' ||
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        const result = await mammoth.extractRawText({ buffer });
        const extractedText = result.value?.trim() || '';
        if (!extractedText) {
          return res.status(400).json({ error: 'تعذر استخراج نص من ملف Word.' });
        }
        blocks.push({
          type: 'text',
          text: `نص مستخرج من ملف Word (${fileName}):\n${extractedText.slice(0, 120000)}`,
        });
      } else if (
        ['.xlsx', '.xls', '.csv'].includes(ext) ||
        mimeType.includes('spreadsheet') ||
        mimeType.includes('excel') ||
        mimeType === 'text/csv'
      ) {
        const wb = XLSX.read(buffer, { type: 'buffer' });
        const sheetsText = wb.SheetNames.map(
          (name) => `--- ورقة: ${name} ---\n${XLSX.utils.sheet_to_csv(wb.Sheets[name])}`
        ).join('\n\n');
        if (!sheetsText.trim()) return res.status(400).json({ error: 'ملف الجداول فارغ.' });
        blocks.push({
          type: 'text',
          text: `محتوى مستخرج من ملف الجداول (${fileName}):\n${sheetsText.slice(0, 120000)}`,
        });
      } else if (
        mimeType.startsWith('text/') ||
        ['.txt', '.md', '.json', '.html', '.htm', '.rtf'].includes(ext)
      ) {
        const textDecoded = buffer.toString('utf-8').trim();
        if (!textDecoded) return res.status(400).json({ error: 'الملف النصي فارغ.' });
        blocks.push({
          type: 'text',
          text: `محتوى الملف (${fileName}):\n${textDecoded.slice(0, 120000)}`,
        });
      } else {
        return res.status(400).json({
          error:
            'صيغة الملف غير مدعومة. الصيغ المدعومة: PDF، صور، Word (.docx)، Excel/CSV، أو ملفات نصية.',
        });
      }
    }

    blocks.push({
      type: 'text',
      text: `حلل المحتوى المرفق واستخرج منه أسئلة اختبار منظمة ودقيقة بصيغة JSON.
المادة الافتراضية: "${defaultSubject}"
الدرجة الافتراضية لكل سؤال: ${defaultPoints}
الحد الأقصى للأسئلة المطلوب استخراجها: ${maxQuestions}
${extraInstructions ? `تعليمات إضافية من المعلم: ${extraInstructions}` : ''}

قواعد الاستخراج:
1. استخرج الأسئلة الجاهزة بدقة أو ولّد أسئلة تغطي أهم مفاهيم الشرح.
2. "multiple_choice": 3-4 خيارات و correctAnswer مطابق حرفياً لأحدها.
3. "true_false": options دائماً ["صح", "خطأ"] و correctAnswer إما "صح" أو "خطأ".
4. "matching": أزواج في matchingPairs.
5. "ordering": العناصر بالترتيب الصحيح في options.
6. "short_answer": الإجابة النموذجية في correctAnswer و options فارغ [].
7. اكتب الأسئلة بنفس لغة المذكرة.`,
    });

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 24_000 },
    });

    const models: Array<{ model: string; level: 'low' | 'minimal' }> = [
      { model: 'gemini-helium', level: 'low' },
      { model: 'gemini-3.5-flash-lite', level: 'minimal' },
    ];

    let rawJson = '';
    let lastError: unknown;
    for (const m of models) {
      try {
        const interaction = await ai.interactions.create({
          model: m.model,
          system_instruction:
            'أنت خبير تربوي متخصص في استخراج وتفريغ الأسئلة التعليمية من المذكرات والصور وملفات PDF والمستندات بدقة تامة وتنسيقها في بنية JSON صالحة لبنك الأسئلة.',
          input: blocks,
          generation_config: { thinking_level: m.level },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      questionText: { type: 'string' },
                      questionType: {
                        type: 'string',
                        enum: [
                          'multiple_choice',
                          'true_false',
                          'short_answer',
                          'matching',
                          'ordering',
                        ],
                      },
                      options: { type: 'array', items: { type: 'string' } },
                      matchingPairs: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            left: { type: 'string' },
                            right: { type: 'string' },
                          },
                          required: ['left', 'right'],
                        },
                      },
                      correctAnswer: { type: 'string' },
                      points: { type: 'number' },
                      subject: { type: 'string' },
                    },
                    required: ['questionText', 'questionType', 'correctAnswer'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        });
        rawJson = extractText(interaction);
        if (rawJson) break;
      } catch (err: unknown) {
        lastError = err;
      }
    }

    if (!rawJson) {
      if (lastError) throw lastError;
      return res.status(502).json({ error: 'تعذر تحليل مخرجات الذكاء الاصطناعي. حاول بملف أوضح.' });
    }

    const cleanedJson = rawJson
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    let parsed: { questions?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(cleanedJson) as { questions?: Array<Record<string, unknown>> };
    } catch {
      return res
        .status(502)
        .json({ error: 'تعذر تحليل مخرجات الذكاء الاصطناعي. حاول بملف أوضح أو صفحات أقل.' });
    }
    const normalized = (Array.isArray(parsed.questions) ? parsed.questions : [])
      .slice(0, maxQuestions)
      .map((q) => {
        const qText = String(q.questionText || '').trim();
        const rawType = String(q.questionType || 'multiple_choice');
        const validTypes = [
          'multiple_choice',
          'true_false',
          'short_answer',
          'matching',
          'ordering',
        ];
        const questionType = validTypes.includes(rawType) ? rawType : 'multiple_choice';
        const points = Math.max(0.5, Number(q.points) || defaultPoints);
        const subject = String(q.subject || defaultSubject).trim() || defaultSubject;

        if (questionType === 'true_false') {
          const ansRaw = String(q.correctAnswer || '').trim();
          const isFalse =
            ansRaw.includes('خطأ') ||
            ansRaw.toLowerCase() === 'false' ||
            ansRaw.toLowerCase() === 'no';
          return {
            questionText: qText,
            questionType: 'true_false',
            options: ['صح', 'خطأ'],
            correctAnswer: isFalse ? 'خطأ' : 'صح',
            points,
            subject,
          };
        }

        if (questionType === 'matching') {
          const pairs = Array.isArray(q.matchingPairs)
            ? q.matchingPairs
                .map((p: Record<string, unknown>) => ({
                  left: String(p.left || '').trim(),
                  right: String(p.right || '').trim(),
                }))
                .filter((p) => p.left && p.right)
            : [];
          return {
            questionText: qText,
            questionType: 'matching',
            options: { pairs },
            correctAnswer: JSON.stringify(pairs),
            points,
            subject,
          };
        }

        if (questionType === 'ordering') {
          const items = Array.isArray(q.options)
            ? q.options.map((o) => String(o).trim()).filter(Boolean)
            : [];
          return {
            questionText: qText,
            questionType: 'ordering',
            options: items,
            correctAnswer: JSON.stringify(items),
            points,
            subject,
          };
        }

        if (questionType === 'short_answer') {
          return {
            questionText: qText,
            questionType: 'short_answer',
            options: [],
            correctAnswer: String(q.correctAnswer || '').trim(),
            points,
            subject,
          };
        }

        const opts = Array.isArray(q.options)
          ? q.options.map((o) => String(o).trim()).filter(Boolean)
          : [];
        let correct = String(q.correctAnswer || '').trim();
        if (opts.length > 0 && !opts.includes(correct)) correct = opts[0];
        return {
          questionText: qText,
          questionType: 'multiple_choice',
          options: opts,
          correctAnswer: correct,
          points,
          subject,
        };
      })
      .filter((q) => q.questionText.length > 0);

    return res.status(200).json({ questions: normalized });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'unknown_error';
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'تم بلوغ الحد المؤقت للطلبات. يرجى الانتظار قليلاً ثم إعادة المحاولة.',
      });
    }
    return res
      .status(500)
      .json({ error: 'تعذر تفريغ الملف بالذكاء الاصطناعي. تأكد من وضوح المحتوى.' });
  }
}
