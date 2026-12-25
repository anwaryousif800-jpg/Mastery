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

const ALLOWED_ACCENTS = new Set(['sky', 'teal', 'amber', 'indigo', 'emerald', 'rose']);
const ACCENT_ORDER = ['sky', 'teal', 'indigo', 'amber', 'emerald', 'rose'] as const;
const ALLOWED_DIAGRAM_TYPES = new Set([
  'none',
  'steps',
  'cycle',
  'compare',
  'timeline',
  'hierarchy',
  'bars',
  'equation',
]);
const ALLOWED_ICONS = new Set([
  'lightbulb',
  'briefcase',
  'flask',
  'gear',
  'compass',
  'chart',
  'shield',
  'layers',
  'heart',
  'rocket',
  'scale',
  'cpu',
]);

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

function isRateLimited(ip: string, maxPerMinute = 10): boolean {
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

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: unknown;
    steps?: Array<{
      type?: unknown;
      content?: Array<{ type?: unknown; text?: unknown }>;
    }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.steps)) {
    const parts: string[] = [];
    for (const step of obj.steps) {
      if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          parts.push(block.text);
        }
      }
    }
    const joined = parts.join('').trim();
    if (joined) return joined;
  }
  return '';
}

function normalizeLessonPayload(
  raw: Record<string, unknown>,
  defaultSubject: string,
  maxSlides: number
) {
  const title = String(raw.title || 'درس تعليمي').trim().slice(0, 200) || 'درس تعليمي';
  const subject = String(raw.subject || defaultSubject || 'عام').trim().slice(0, 100) || 'عام';
  const summary = String(raw.summary || '').trim().slice(0, 1000);
  const rawSlides = Array.isArray(raw.slides) ? raw.slides : [];

  const slides = rawSlides
    .slice(0, Math.max(1, Math.min(10, maxSlides)))
    .map((item, idx) => {
      const s = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const slideTitle =
        String(s.title || `الجزء ${idx + 1}`).trim().slice(0, 160) || `الجزء ${idx + 1}`;
      const rawBullets = Array.isArray(s.bulletPoints) ? s.bulletPoints : [];
      const bulletPoints = rawBullets
        .map((b) => String(b || '').trim().slice(0, 260))
        .filter((b) => b.length > 0)
        .slice(0, 5);
      if (bulletPoints.length === 0) {
        bulletPoints.push(slideTitle);
      }
      const keyConcept = String(s.keyConcept || '').trim().slice(0, 320);
      const rawNarration = String(s.narrationScript || '').trim();
      const narrationScript = (
        rawNarration ||
        `${slideTitle}. ${bulletPoints.join('. ')}. ${keyConcept}`
      )
        .trim()
        .slice(0, 1200);
      const rawAccent = String(s.visualAccent || '').trim().toLowerCase();
      const visualAccent = ALLOWED_ACCENTS.has(rawAccent)
        ? rawAccent
        : ACCENT_ORDER[idx % ACCENT_ORDER.length];
      const wordCount = narrationScript.split(/\s+/).filter(Boolean).length;
      const estimatedSec = Math.max(8, Math.min(90, Math.round(wordCount / 2.2) + 3));
      const suggestedRaw = Number(s.suggestedDurationSec);
      const suggestedDurationSec =
        Number.isFinite(suggestedRaw) && suggestedRaw >= 6 && suggestedRaw <= 120
          ? Math.round(suggestedRaw)
          : estimatedSec;

      const slideOut: Record<string, unknown> = {
        title: slideTitle,
        bulletPoints,
        keyConcept,
        narrationScript,
        visualAccent,
        suggestedDurationSec,
      };

      const rawDiagramType = String(s.diagramType || '').trim().toLowerCase();
      if (ALLOWED_DIAGRAM_TYPES.has(rawDiagramType) && rawDiagramType !== 'none') {
        const rawItems = Array.isArray(s.diagramItems) ? s.diagramItems : [];
        const diagramItems = rawItems
          .map((dItem) => {
            const dObj = (dItem && typeof dItem === 'object' ? dItem : {}) as Record<
              string,
              unknown
            >;
            const label = String(dObj.label || '').trim().slice(0, 80);
            if (!label) return null;
            const cleanItem: Record<string, unknown> = { label };
            const detail = String(dObj.detail || '').trim().slice(0, 140);
            if (detail) cleanItem.detail = detail;
            const num = Number(dObj.value);
            if (Number.isFinite(num) && num >= 0 && num <= 100) {
              cleanItem.value = Math.round(num);
            }
            return cleanItem;
          })
          .filter((x): x is Record<string, unknown> => x !== null)
          .slice(0, 5);

        if (diagramItems.length >= 2) {
          slideOut.diagramType = rawDiagramType;
          const diagramTitle = String(s.diagramTitle || '').trim().slice(0, 100);
          if (diagramTitle) slideOut.diagramTitle = diagramTitle;
          slideOut.diagramItems = diagramItems;
        }
      }

      if (s.realWorldScenario && typeof s.realWorldScenario === 'object') {
        const rws = s.realWorldScenario as Record<string, unknown>;
        const ctxText = String(rws.context || '').trim().slice(0, 90);
        const sitText = String(rws.situation || '').trim().slice(0, 260);
        const outText = String(rws.outcome || '').trim().slice(0, 200);
        if (sitText) {
          slideOut.realWorldScenario = {
            context: ctxText || 'تطبيق عملي',
            situation: sitText,
            outcome: outText,
          };
        }
      }

      const rawIcon = String(s.visualIcon || '').trim().toLowerCase();
      if (ALLOWED_ICONS.has(rawIcon)) {
        slideOut.visualIcon = rawIcon;
      }

      return slideOut;
    });

  const durationEstimateSeconds = Math.max(
    10,
    Math.min(
      3600,
      slides.reduce((sum, s) => sum + Number(s.suggestedDurationSec || 18), 0)
    )
  );

  return {
    title,
    subject,
    summary,
    slides,
    durationEstimateSeconds,
  };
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

  if (isRateLimited(getClientIp(req), 10)) {
    res.status(429).json({
      error: 'تم تجاوز الحد المسموح من طلبات إنشاء الدروس. يرجى الانتظار دقيقة ثم المحاولة مجدداً.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  const headerStr = typeof authHeader === 'string' ? authHeader : '';
  const token = headerStr.startsWith('Bearer ') ? headerStr.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول بحساب معلم مصرح له لاستخدام هذه الميزة.' });
    return;
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (!decoded.email_verified || decoded.firebase?.sign_in_provider !== 'google.com') {
      res.status(403).json({
        error: 'هذه الميزة متاحة فقط للمعلمين المسجلين بحساب Google موثق.',
      });
      return;
    }
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    logEvent('error', 'ai_lesson_generate_missing_key');
    res.status(503).json({ error: 'خدمة المساعد الذكي غير مفعّلة حالياً على الخادم.' });
    return;
  }

  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      fileName?: unknown;
      mimeType?: unknown;
      base64Data?: unknown;
      rawTextContent?: unknown;
      defaultSubject?: unknown;
      slideCount?: unknown;
      instructions?: unknown;
      includeVisuals?: unknown;
      workContext?: unknown;
    };

    const fileName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const base64Data = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
    const rawTextContent =
      typeof body.rawTextContent === 'string' ? body.rawTextContent.trim() : '';
    const defaultSubject =
      typeof body.defaultSubject === 'string' && body.defaultSubject.trim()
        ? body.defaultSubject.trim().slice(0, 100)
        : 'عام';
    const slideCount =
      typeof body.slideCount === 'number' && Number.isFinite(body.slideCount)
        ? Math.max(4, Math.min(10, Math.round(body.slideCount)))
        : 6;
    const instructions =
      typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 1000) : '';
    const includeVisuals = body.includeVisuals !== false;
    const workContext =
      typeof body.workContext === 'string' ? body.workContext.trim().slice(0, 120) : '';

    if (!base64Data && !rawTextContent) {
      res.status(400).json({ error: 'يرجى رفع ملف أو لصق نص الدرس لتحويله إلى فيديو تعليمي.' });
      return;
    }

    type AllowedImageMime = 'image/png' | 'image/webp' | 'image/jpeg' | 'image/heic' | 'image/heif';
    const ext = path.extname(fileName).toLowerCase();
    const multimodalBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: AllowedImageMime; data: string }
      | { type: 'document'; mime_type: 'application/pdf'; data: string }
    > = [];

    if (rawTextContent) {
      multimodalBlocks.push({
        type: 'text',
        text: `نص الدرس المرفق:\n${rawTextContent.slice(0, 120000)}`,
      });
    }

    if (base64Data) {
      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.byteLength > 20 * 1024 * 1024) {
        res.status(413).json({ error: 'حجم الملف كبير جداً. الحد الأقصى المسموح 20 ميجابايت.' });
        return;
      }

      if (mimeType === 'application/pdf' || ext === '.pdf') {
        multimodalBlocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: base64Data,
        });
      } else if (
        mimeType.startsWith('image/') ||
        ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif'].includes(ext)
      ) {
        const allowedImgMimes: AllowedImageMime[] = [
          'image/png',
          'image/webp',
          'image/jpeg',
          'image/heic',
          'image/heif',
        ];
        let resolvedImgMime: AllowedImageMime = 'image/jpeg';
        if (allowedImgMimes.includes(mimeType as AllowedImageMime)) {
          resolvedImgMime = mimeType as AllowedImageMime;
        } else if (ext === '.png') resolvedImgMime = 'image/png';
        else if (ext === '.webp') resolvedImgMime = 'image/webp';
        else if (ext === '.heic') resolvedImgMime = 'image/heic';
        else if (ext === '.heif') resolvedImgMime = 'image/heif';

        multimodalBlocks.push({
          type: 'image',
          mime_type: resolvedImgMime,
          data: base64Data,
        });
      } else if (
        ext === '.docx' ||
        mimeType ===
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        const result = await mammoth.extractRawText({ buffer });
        const extractedText = result.value?.trim() || '';
        if (!extractedText) {
          res.status(400).json({
            error: 'تعذر استخراج نص من ملف Word. تأكد من أن الملف غير فارغ أو محمي.',
          });
          return;
        }
        multimodalBlocks.push({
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
        const sheetsText = wb.SheetNames.map((name) => {
          const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
          return `--- ورقة: ${name} ---\n${csv}`;
        }).join('\n\n');
        if (!sheetsText.trim()) {
          res.status(400).json({ error: 'ملف الجداول فارغ.' });
          return;
        }
        multimodalBlocks.push({
          type: 'text',
          text: `محتوى مستخرج من ملف الجداول (${fileName}):\n${sheetsText.slice(0, 120000)}`,
        });
      } else if (
        mimeType.startsWith('text/') ||
        ['.txt', '.md', '.json', '.html', '.htm', '.rtf'].includes(ext)
      ) {
        const textDecoded = buffer.toString('utf-8').trim();
        if (!textDecoded) {
          res.status(400).json({ error: 'الملف النصي فارغ.' });
          return;
        }
        multimodalBlocks.push({
          type: 'text',
          text: `محتوى الملف (${fileName}):\n${textDecoded.slice(0, 120000)}`,
        });
      } else if (ext === '.doc') {
        res.status(400).json({
          error: 'ملفات .doc القديمة غير مدعومة مباشرة. يرجى حفظ الملف بصيغة .docx أو PDF ثم إعادة المحاولة.',
        });
        return;
      } else {
        res.status(400).json({
          error:
            'صيغة الملف غير مدعومة. الصيغ المدعومة: PDF، صور (PNG/JPG/WEBP)، Word (.docx)، Excel/CSV، أو ملفات نصية (.txt/.md).',
        });
        return;
      }
    }

    const visualsRules = includeVisuals
      ? `6. الرسومات التوضيحية والأشكال البصرية (مهم جداً — نوّع الأشكال بين الشرائح ولا تكرر نفس الشكل مرتين متتاليتين):
   - "diagramType": اختر أنسب رسم توضيحي للفكرة من:
     * "steps" (خطوات متسلسلة بأسهم)
     * "cycle" (دورة متكررة أو عملية مستمرة)
     * "compare" (مقارنة بين عنصرين أو قبل/بعد أو مميزات/عيوب)
     * "timeline" (تسلسل زمني أو مراحل تاريخية)
     * "hierarchy" (فكرة رئيسية تتفرع لمكونات)
     * "bars" (رسم بياني بالأعمدة لقيم/أوزان نسبية من 10 إلى 100)
     * "equation" (معادلة بصرية: سبب + عامل = نتيجة)
     * "none" (فقط لشريحة الترحيب البسيطة إذا لم يلزم رسم)
   - "diagramTitle": عنوان قصير ومعبّر للرسم التوضيحي (بحد أقصى 60 حرفاً).
   - "diagramItems": من 2 إلى 4 عناصر مختصرة جداً للرسم، كل عنصر يحتوي على:
     * "label": عنوان العنصر (2-4 كلمات قصيرة واضحة).
     * "detail": وصف موجز جداً (بحد أقصى 80 حرفاً).
     * "value": رقم بين 10 و 100 (إجباري عند اختيار "bars" ومناسب للمقارنة الرقمية).
   - "visualIcon": أيقونة تعبّر عن موضوع الشريحة من (lightbulb, briefcase, flask, gear, compass, chart, shield, layers, heart, rocket, scale, cpu).
7. مواقف حقيقية من أرض الواقع وبيئة العمل (إجباري في معظم شرائح الشرح):
   - "realWorldScenario": كائن يربط المفهوم بموقف عملي حقيقي ملموس في ${workContext ? `مجال "${workContext}"` : 'الحياة العملية وبيئة العمل المناسبة لمادة الدرس (مثل: موقع هندسي، عيادة/مستشفى، شركة/متجر، مصنع، مختبر، فريق برمجة، أو مواقف الحياة اليومية)'}:
     * "context": اسم المكان أو بيئة العمل (2-4 كلمات، مثال: "في موقع البناء" أو "في قسم خدمة العملاء").
     * "situation": وصف مختصر ومشوّق للموقف الحقيقي الذي واجه العامل أو الطالب وكيف طبّق الفكرة (بحد أقصى 220 حرفاً).
     * "outcome": النتيجة الملموسة أو الدرس العملي المستفاد (بحد أقصى 160 حرفاً).
   - اربط النص الصوتي "narrationScript" بشكل طبيعي بهذا الموقف الواقعي والرسم التوضيحي حتى يشعر الطالب أنه يشاهد فيديو شرح عملي حي!`
      : `6. يمكنك ترك "diagramType" بقيمة "none" إذا لم تتطلب الشريحة رسماً توضيحياً.`;

    const prompt = `اقرأ المحتوى المرفق وفرّغه بدقة، ثم حوّله إلى سيناريو فيديو تعليمي احترافي ومشوّق باللغة العربية الفصحى السلسة المبسطة للطلاب، مدعّم برسومات توضيحية ومواقف حقيقية من أرض الواقع وبيئة العمل.

الإعدادات المطلوبة:
- المادة الدراسية المقترحة: "${defaultSubject}"
- عدد الشرائح (المشاهد) المطلوب: ${slideCount} شرائح (الحد الأقصى 10).
${workContext ? `- مجال التطبيق العملي المطلوب: "${workContext}"` : ''}
${instructions ? `- تعليمات إضافية من المعلم: "${instructions}"` : ''}

قواعد الإخراج الصارمة:
1. "title": عنوان جذاب وواضح للدرس (بحد أقصى 120 حرفاً).
2. "subject": اسم المادة الدراسية بالعربية.
3. "summary": ملخص مركز للدرس في جملتين إلى 3 جمل واضحة (بحد أقصى 600 حرف).
4. "slides": مصفوفة مرتبة تبدأ بشريحة مقدمة وترحيب بالطلاب، تليها شرائح الشرح المتسلسل للأفكار الأساسية والأشكال التوضيحية والأمثلة العملية، وتنتهي بشريحة خلاصة ونصيحة تطبيقية.
5. لكل شريحة:
   - "title": عنوان مختصر للشريحة (بحد أقصى 100 حرف).
   - "bulletPoints": من 2 إلى 3 نقاط قصيرة ومباشرة وواضحة للعرض على الشاشة (كل نقطة بحد أقصى 150 حرفاً).
   - "keyConcept": أهم معلومة أو قاعدة أو تعريف يجب أن يتذكره الطالب (بحد أقصى 200 حرف).
   - "narrationScript": نص صوتي طبيعي جداً يشرحه المعلم للطلاب وكأنه يتحدث معهم في حصة تفاعلية باللغة العربية الواضحة ويشير إلى المثال الواقعي والشكل التوضيحي (من 40 إلى 110 كلمات تقريباً، بدون رموز أو إيموجي أو تنسيق Markdown).
   - "visualAccent": اختر واحداً من (sky, teal, amber, indigo, emerald, rose).
   - "suggestedDurationSec": المدة التقريبية لقراءة الشرح الصوتي بالثواني (بين 14 و 60 ثانية).
${visualsRules}`;

    multimodalBlocks.push({ type: 'text', text: prompt });

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 24_000 },
    });

    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        subject: { type: 'string' },
        summary: { type: 'string' },
        slides: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              bulletPoints: { type: 'array', items: { type: 'string' } },
              keyConcept: { type: 'string' },
              narrationScript: { type: 'string' },
              visualAccent: {
                type: 'string',
                enum: ['sky', 'teal', 'amber', 'indigo', 'emerald', 'rose'],
              },
              suggestedDurationSec: { type: 'number' },
              diagramType: {
                type: 'string',
                enum: ['none', 'steps', 'cycle', 'compare', 'timeline', 'hierarchy', 'bars', 'equation'],
              },
              diagramTitle: { type: 'string' },
              diagramItems: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    label: { type: 'string' },
                    detail: { type: 'string' },
                    value: { type: 'number' },
                  },
                  required: ['label'],
                },
              },
              realWorldScenario: {
                type: 'object',
                properties: {
                  context: { type: 'string' },
                  situation: { type: 'string' },
                  outcome: { type: 'string' },
                },
                required: ['context', 'situation', 'outcome'],
              },
              visualIcon: {
                type: 'string',
                enum: [
                  'lightbulb',
                  'briefcase',
                  'flask',
                  'gear',
                  'compass',
                  'chart',
                  'shield',
                  'layers',
                  'heart',
                  'rocket',
                  'scale',
                  'cpu',
                ],
              },
            },
            required: [
              'title',
              'bulletPoints',
              'keyConcept',
              'narrationScript',
              'visualAccent',
              'suggestedDurationSec',
            ],
          },
        },
      },
      required: ['title', 'subject', 'summary', 'slides'],
    };

    const candidates: Array<{ model: string; thinkingLevel: 'low' | 'minimal' }> = [
      { model: 'gemini-helium', thinkingLevel: 'low' },
      { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
    ];

    let rawJson = '';
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        const interaction = await ai.interactions.create({
          model: candidate.model,
          system_instruction:
            'أنت خبير تربوي ومصمم محتوى فيديو تعليمي باللغة العربية لمنصة إتقان. مهمتك تفريغ الملفات التعليمية بدقة وتحويلها إلى شرائح واضحة وسيناريو صوتي جذاب بصيغة JSON فقط بدون أي نص خارجي.',
          input: multimodalBlocks,
          generation_config: { thinking_level: candidate.thinkingLevel },
          response_format: { type: 'text', mime_type: 'application/json', schema },
          store: false,
        } as Parameters<typeof ai.interactions.create>[0]);
        rawJson = extractInteractionText(interaction);
        if (rawJson) break;
      } catch (err) {
        lastError = err;
        logEvent('warn', 'ai_lesson_generate_attempt_failed', {
          model: candidate.model,
          reason: err instanceof Error ? err.message.slice(0, 120) : 'error',
        });
      }
    }

    if (!rawJson) {
      throw lastError || new Error('EMPTY_LESSON_RESPONSE');
    }

    const cleaned = rawJson
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const normalized = normalizeLessonPayload(parsed, defaultSubject, slideCount);

    if (normalized.slides.length === 0) {
      res.status(422).json({
        error: 'تعذر استخراج شرائح تعليمية واضحة من الملف. جرّب ملفاً أوضح أو نصاً أطول.',
      });
      return;
    }

    logEvent('info', 'ai_lesson_generated', { slideCount: normalized.slides.length });
    res.json({ lesson: normalized });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'unknown_error';
    logEvent('error', 'ai_lesson_generate_failed', { reason: msg.slice(0, 120) });
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({
        error: 'تم بلوغ الحد المؤقت للطلبات. يرجى الانتظار قليلاً ثم إعادة المحاولة.',
      });
      return;
    }
    res.status(500).json({
      error: 'تعذر تفريغ الملف وتحويله إلى درس تعليمي. تأكد من وضوح المحتوى ثم أعد المحاولة.',
    });
  }
}
