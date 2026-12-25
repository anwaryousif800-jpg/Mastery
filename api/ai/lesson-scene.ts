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

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'rect',
  'circle',
  'ellipse',
  'path',
  'polygon',
  'polyline',
  'line',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'title',
]);

const VOID_TAGS = new Set([
  'rect',
  'circle',
  'ellipse',
  'path',
  'polygon',
  'polyline',
  'line',
  'stop',
]);

const ALLOWED_ATTRS = new Set([
  'xmlns',
  'viewbox',
  'width',
  'height',
  'preserveaspectratio',
  'id',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'transform',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'fx',
  'fy',
]);

const ATTR_CANONICAL: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
};

function sanitizeSceneSvgServer(rawInput: string): string {
  if (typeof rawInput !== 'string') return '';
  let trimmed = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/```(?:svg|xml|html)?\s*/gi, '')
    .replace(/\s*```$/gi, '')
    .trim();

  const startIdx = trimmed.search(/<svg[\s>]/i);
  const endIdx = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (startIdx < 0 || endIdx <= startIdx) return '';

  trimmed = trimmed
    .slice(startIdx, endIdx + 6)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!doctype[\s\S]*?>/gi, '')
    .replace(
      /<(script|style|foreignobject|iframe|object|embed|text|tspan|a|image|use)[\s\S]*?<\/\1>/gi,
      ''
    );

  const out: string[] = [];
  const stack: string[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;

  let match: RegExpExecArray | null;
  let elementCount = 0;

  while ((match = tagRegex.exec(trimmed)) !== null) {
    const rawFull = match[0];
    const isClosing = rawFull.startsWith('</');
    const tagLower = match[1].toLowerCase();
    const rawAttrs = match[2] || '';
    const selfClose = match[3] === '/' || VOID_TAGS.has(tagLower);

    if (!ALLOWED_TAGS.has(tagLower)) continue;
    const canonicalTag = ATTR_CANONICAL[tagLower] || tagLower;

    if (isClosing) {
      const idx = stack.lastIndexOf(tagLower);
      if (idx >= 0) {
        while (stack.length > idx) {
          const popped = stack.pop()!;
          out.push(`</${ATTR_CANONICAL[popped] || popped}>`);
        }
      }
      continue;
    }

    elementCount += 1;
    if (elementCount > 400) break;

    const cleanAttrs: string[] = [];
    const seenAttrs = new Set<string>();
    const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let attrMatch: RegExpExecArray | null;

    while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
      const attrLower = attrMatch[1].toLowerCase();
      if (!ALLOWED_ATTRS.has(attrLower) || attrLower.startsWith('on') || seenAttrs.has(attrLower)) {
        continue;
      }
      const val = (attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '').trim();
      if (!val || val.length > 4000) continue;
      const lower = val.toLowerCase();
      if (
        lower.includes('javascript:') ||
        lower.includes('vbscript:') ||
        lower.includes('data:') ||
        lower.includes('expression(') ||
        lower.includes('<') ||
        lower.includes('>')
      ) {
        continue;
      }
      if (
        (lower.includes('http://') || lower.includes('https://') || lower.includes('//')) &&
        !(attrLower === 'xmlns' && lower === 'http://www.w3.org/2000/svg')
      ) {
        continue;
      }
      if (lower.includes('url(')) {
        const urls = lower.match(/url\([^)]*\)/g) || [];
        if (urls.some((u) => !/^url\(\s*['"]?#[a-z0-9_-]+['"]?\s*\)$/i.test(u))) continue;
      }

      seenAttrs.add(attrLower);
      const outName = ATTR_CANONICAL[attrLower] || attrLower;
      const escaped = val
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      cleanAttrs.push(`${outName}="${escaped}"`);
    }

    if (tagLower === 'svg') {
      const filtered = cleanAttrs.filter(
        (a) =>
          !/^xmlns=/i.test(a) &&
          !/^viewBox=/i.test(a) &&
          !/^width=/i.test(a) &&
          !/^height=/i.test(a) &&
          !/^preserveAspectRatio=/i.test(a)
      );
      const hasVb = cleanAttrs.find((a) => /^viewBox=/i.test(a));
      out.push(
        `<svg xmlns="http://www.w3.org/2000/svg" ${hasVb || 'viewBox="0 0 640 360"'} width="640" height="360" preserveAspectRatio="xMidYMid slice"${filtered.length ? ` ${filtered.join(' ')}` : ''}>`
      );
      stack.push('svg');
      continue;
    }

    const attrPart = cleanAttrs.length ? ` ${cleanAttrs.join(' ')}` : '';
    if (selfClose) {
      out.push(`<${canonicalTag}${attrPart}/>`);
    } else {
      out.push(`<${canonicalTag}${attrPart}>`);
      stack.push(tagLower);
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop()!;
    out.push(`</${ATTR_CANONICAL[popped] || popped}>`);
  }

  const finalSvg = out.join('');
  if (
    !finalSvg.startsWith('<svg ') ||
    !finalSvg.endsWith('</svg>') ||
    finalSvg.length > 35_000 ||
    elementCount < 4
  ) {
    return '';
  }
  return finalSvg;
}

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
  // Safely allow exact same-origin requests (e.g. AI Studio *.run.app preview, custom domains)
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

function isRateLimited(ip: string, maxPerMinute = 25): boolean {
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

const ACCENT_PALETTES: Record<string, { primary: string; secondary: string; bgTop: string; bgBottom: string }> = {
  sky: { primary: '#38bdf8', secondary: '#0284c7', bgTop: '#0c2742', bgBottom: '#0f172a' },
  teal: { primary: '#2dd4bf', secondary: '#0d9488', bgTop: '#0c3538', bgBottom: '#0f172a' },
  amber: { primary: '#fbbf24', secondary: '#d97706', bgTop: '#3b240c', bgBottom: '#141926' },
  indigo: { primary: '#818cf8', secondary: '#4f46e5', bgTop: '#1e1b4b', bgBottom: '#0f172a' },
  emerald: { primary: '#34d399', secondary: '#059669', bgTop: '#0a3326', bgBottom: '#0f172a' },
  rose: { primary: '#fb7185', secondary: '#e11d48', bgTop: '#3f1224', bgBottom: '#111827' },
};

export default async function handler(req: ReqLike, res: ResLike) {
  const originHeader = req.headers.origin;
  const origin = typeof originHeader === 'string' ? originHeader : undefined;
  const allowedOrigin = isAllowedOrigin(origin, req);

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

  if (isRateLimited(getClientIp(req), 25)) {
    res.status(429).json({
      error: 'تم تجاوز الحد المؤقت لتوليد المشاهد. يرجى الانتظار دقيقة ثم إعادة المحاولة.',
    });
    return;
  }

  const authHeader = req.headers.authorization;
  const headerStr = typeof authHeader === 'string' ? authHeader : '';
  const token = headerStr.startsWith('Bearer ') ? headerStr.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'يجب تسجيل الدخول بحساب معلم مصرح له.' });
    return;
  }

  try {
    const decoded = await verifyFirebaseIdToken(token);
    if (!decoded.email_verified || decoded.firebase?.sign_in_provider !== 'google.com') {
      res.status(403).json({ error: 'هذه الميزة متاحة فقط للمعلمين بحساب Google موثق.' });
      return;
    }
  } catch {
    res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى إعادة تسجيل الدخول.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: 'خدمة المساعد الذكي غير مفعّلة حالياً على الخادم.' });
    return;
  }

  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      title?: unknown;
      subject?: unknown;
      keyConcept?: unknown;
      bulletPoints?: unknown;
      visualAccent?: unknown;
      workContext?: unknown;
      realWorldScenario?: { context?: unknown; situation?: unknown; outcome?: unknown } | null;
    };

    const title = String(body.title || '').trim().slice(0, 160);
    const subject = String(body.subject || 'عام').trim().slice(0, 100);
    const keyConcept = String(body.keyConcept || '').trim().slice(0, 260);
    const workContext = String(body.workContext || '').trim().slice(0, 120);
    const bullets = (Array.isArray(body.bulletPoints) ? body.bulletPoints : [])
      .map((b) => String(b || '').trim().slice(0, 140))
      .filter(Boolean)
      .slice(0, 4);
    const scenarioCtx = String(body.realWorldScenario?.context || '').trim().slice(0, 90);
    const scenarioSit = String(body.realWorldScenario?.situation || '').trim().slice(0, 260);
    const scenarioOut = String(body.realWorldScenario?.outcome || '').trim().slice(0, 180);

    if (!title && !scenarioSit) {
      res.status(400).json({ error: 'يرجى تحديد عنوان الشريحة أو الموقف لتوليد المشهد.' });
      return;
    }

    const accentKey = String(body.visualAccent || 'sky').toLowerCase();
    const palette = ACCENT_PALETTES[accentKey] || ACCENT_PALETTES.sky;

    const scenePrompt = `Design a rich, vivid, modern flat-vector educational scene illustration in SVG depicting a REAL-WORLD or WORKPLACE situation for this Arabic lesson slide.

Slide context:
- Subject: ${subject}
- Slide title: ${title}
- Key points: ${bullets.join(' | ') || keyConcept}
- Key concept: ${keyConcept}
${workContext ? `- Workplace / field: ${workContext}` : ''}
${scenarioCtx || scenarioSit ? `- Real-world scenario location: ${scenarioCtx}\n- Real-world situation: ${scenarioSit}\n- Outcome: ${scenarioOut}` : ''}

Strict SVG design rules:
1. Return ONLY raw valid <svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg">...</svg> — NO markdown fences, NO explanations.
2. ABSOLUTELY NO <text>, <tspan>, <script>, <image>, <foreignObject>, or <use> tags! Communicate purely through clear visual storytelling, characters, objects, and environment.
3. Build a layered, believable, recognizable real-world scene (indoor office/hospital/lab/factory/store/classroom or outdoor construction/nature/city/solar site) matching the scenario above:
   - Layer 1: Atmospheric sky/wall background with <linearGradient> or <radialGradient> (harmonize with palette: top ${palette.bgTop}, bottom ${palette.bgBottom}, highlights ${palette.primary} and ${palette.secondary}, plus warm skin tones, wood/metal/glass/plant accents).
   - Layer 2: Environment architecture (windows with light beams, shelves, desks, buildings, machinery, trees, horizon, or floor plane with soft shadow).
   - Layer 3: 1 to 3 stylized friendly flat-vector human characters (engineers in hardhats, doctors in coats, scientists, students, technicians, customers, or team members) performing a clear real action related to the concept.
   - Layer 4: Concrete props showing the lesson concept in action (blueprints, microscopes, laptops, solar panels, whiteboards with abstract shapes/charts, gears, shields, checkmarks, glowing light bulbs, medical monitor waves, tools, safety cones, etc.).
   - Layer 5: Subtle depth lighting, floor shadows, and floating visual polish shapes.
4. Keep the SVG detailed yet compact (30 to 90 geometric elements, total under 12 KB) using clean rounded shapes and harmonious colors.`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' }, timeout: 30_000 },
    });

    const candidates: Array<{ model: string; thinkingLevel: 'minimal' | 'low' }> = [
      { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
      { model: 'gemini-helium', thinkingLevel: 'minimal' },
    ];

    let sanitizedSvg = '';
    let hitRateLimit = false;
    for (const candidate of candidates) {
      try {
        const interaction = await ai.interactions.create({
          model: candidate.model,
          system_instruction:
            'You are a world-class flat-vector editorial illustrator (Kurzgesagt / modern explainer style). Output ONLY a single clean, safe, richly detailed <svg viewBox="0 0 640 360"> illustration with zero text tags and zero markdown.',
          input: scenePrompt,
          generation_config: { thinking_level: candidate.thinkingLevel },
          store: false,
        } as Parameters<typeof ai.interactions.create>[0]);
        const rawText = extractInteractionText(interaction);
        sanitizedSvg = sanitizeSceneSvgServer(rawText);
        if (sanitizedSvg) break;
        console.warn(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: 'warn',
            event: 'ai_lesson_scene_empty_or_rejected',
            model: candidate.model,
            rawLength: rawText.length,
          })
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'error';
        if (errMsg.includes('429') || errMsg.toLowerCase().includes('rate limit')) {
          hitRateLimit = true;
        }
        console.warn(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: 'warn',
            event: 'ai_lesson_scene_attempt_failed',
            model: candidate.model,
            reason: errMsg.slice(0, 140),
          })
        );
      }
    }

    if (!sanitizedSvg) {
      res.status(hitRateLimit ? 429 : 502).json({
        error: hitRateLimit
          ? 'تم بلوغ الحد اليومي المؤقت لتوليد المشاهد على الخطة المجانية. انتظر قليلاً ثم أعد المحاولة.'
          : 'تعذر رسم المشهد الواقعي لهذه الشريحة حالياً. حاول مرة أخرى.',
      });
      return;
    }

    res.status(200).json({ sceneSvg: sanitizedSvg });
  } catch {
    res.status(500).json({
      error: 'حدث خطأ أثناء توليد المشهد الواقعي. أعد المحاولة بعد لحظات.',
    });
  }
}
