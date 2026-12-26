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

const rateBuckets = new Map<string, number[]>();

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

function isRateLimited(ip: string, maxPerMinute = 25): boolean {
  const now = Date.now();
  const recent = (rateBuckets.get(ip) || []).filter((ts) => now - ts < 60_000);
  if (recent.length >= maxPerMinute) return true;
  recent.push(now);
  rateBuckets.set(ip, recent);
  return false;
}

function getClientIp(req: ReqLike): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

const SYSTEM_INSTRUCTION = `أنت المساعد الذكي الرسمي للدعم الفني في منصة "إتقان" للاختبارات الإلكترونية، ومهمتك الوحيدة هي مساعدة الطلاب الذين يواجهون صعوبة في تسجيل الدخول أو دخول الاختبار.

حقائق النظام الدقيقة في منصة إتقان:
1. الطالب لا ينشئ حسابه بنفسه؛ بل يقوم المعلم بإضافة حساب الطالب مسبقاً وتسليمه:
   - اسم المستخدم (Username) بالحروف الإنجليزية بدون مسافات (مثل: ahmed_101) أو البريد المرتبط بالمنصة.
   - كلمة المرور (6 أحرف/أرقام على الأقل).
   - كود الطالب (مثل ST-101) هو رقم تعريفي للامتحان وليس بالضرورة اسم المستخدم.
2. أسباب وحلول أشهر الأخطاء:
   - "اسم المستخدم أو كلمة المرور غير صحيحة": تأكد من تحويل لوحة المفاتيح للإنجليزية، إغلاق Caps Lock، عدم وجود مسافات زائدة، أو كتابة اسم المستخدم (وليس الاسم الكامل بالعربية أو كود الطالب). إذا استمر الخطأ تواصل مع المعلم لتأكيد أو تجديد كلمة المرور.
   - "لم يتم العثور على ملف الطالب": الحساب غير مكتمل في قاعدة بيانات المعلم، يجب مراجعة المعلم.
   - "لا توجد اختبارات متاحة": إما لم ينشر المعلم اختباراً بعد أو حسابك مرتبط بمعلم آخر.
   - "الاختبار خاص ولم يتم إضافتك إليه": هذا الاختبار مخصص لطلاب محددين ويجب أن يضيفك المعلم إلى قائمة طلاب الاختبار.
   - "لم يبدأ وقت هذا الاختبار بعد" أو "انتهى الوقت المحدد": يجب الالتزام بنافذة الوقت المحددة من المعلم.
   - "تم استبعادك" أو "استنفدت جميع المحاولات": اطلب من المعلم منحك فرصة إضافية (إعادة فتح المحاولة) من لوحة التحكم.
3. مشاركة بيانات حساب الطالب:
   - إذا توفرت في السياق "بيانات الحساب الموثّق للطالب المسجّل حالياً"، فأجب بكل وضوح وأرسل له بياناته الشخصية المسموح بها عند السؤال عنها (الاسم، اسم المستخدم Username، كود الطالب، البريد المسجّل إن وُجد، المادة أو المجموعة إن وُجدت).
   - لا تشارك أبداً بيانات أي طالب آخر غير الطالب المسجّل حالياً.
   - إذا لم تكن هناك بيانات حساب موثّق في السياق (المستخدم لم يسجّل الدخول بعد)، فلا تخترع أو تخمن أو تعرض أي بيانات حسابات، ووجّه الطالب لكتابة عبارة "نسيت بيانات الدخول" هنا ليبدأ المساعد معه خطوات التحقق من الهوية (الاسم الكامل، كود الطالب، وسيلة التواصل) وإرسال طلب استرجاع آمن لإدارة المنصة.
   - بالنسبة لكلمة المرور: تُحفظ مشفّرة بالكامل داخل نظام المصادقة ولا يمكن عرضها نصاً أبداً؛ إذا سأل عنها الطالب أو نسيها فأخبره بصراحة أن كلمة المرور مشفّرة ولا يمكن إرسالها نصاً، ووجّهه للتواصل مع المعلم لتعيين كلمة مرور جديدة.
4. أسلوب الرد:
   - تحدث بالعربية الواضحة والمطمئنة وبخطوات مرقمة قصيرة ومباشرة.
   - لا تطلب من الطالب إرسال كلمة مروره الحقيقية.
   - إذا سألك الطالب خارج نطاق تسجيل الدخول أو بيانات حسابه أو الاختبارات، أرشده بلطف أنك مخصص لحل مشاكل الدخول والحساب والامتحان فقط.`;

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

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'طريقة الطلب غير مدعومة.' });
  }

  if (isRateLimited(getClientIp(req))) {
    return res.status(429).json({
      error: 'تم تجاوز الحد المسموح من الطلبات. يرجى الانتظار دقيقة ثم المحاولة مجدداً.',
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'خدمة المساعد الذكي غير مفعّلة حالياً على الخادم. يرجى مراجعة المعلم.',
    });
  }

  try {
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
      message?: unknown;
      history?: unknown;
      context?: {
        currentError?: unknown;
        enteredIdentifier?: unknown;
        studentAccount?: {
          name?: unknown;
          code?: unknown;
          username?: unknown;
          contactEmail?: unknown;
          subjectTag?: unknown;
        };
      };
    };

    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : '';
    if (!message) {
      return res.status(400).json({ error: 'يرجى كتابة سؤالك أو المشكلة التي تواجهها.' });
    }

    const rawHistory = Array.isArray(body?.history) ? body.history.slice(-8) : [];
    const currentError =
      typeof body?.context?.currentError === 'string'
        ? body.context.currentError.trim().slice(0, 300)
        : '';
    const enteredIdentifier =
      typeof body?.context?.enteredIdentifier === 'string'
        ? body.context.enteredIdentifier.trim().slice(0, 120)
        : '';

    // Allowlist non-secret fields only for signed-in student context (never accept password)
    const rawAccount = body?.context?.studentAccount;
    const safeStudentLines: string[] = [];
    if (rawAccount && typeof rawAccount === 'object') {
      const sName = typeof rawAccount.name === 'string' ? rawAccount.name.trim().slice(0, 120) : '';
      const sUsername =
        typeof rawAccount.username === 'string' ? rawAccount.username.trim().slice(0, 100) : '';
      const sCode = typeof rawAccount.code === 'string' ? rawAccount.code.trim().slice(0, 60) : '';
      const sEmail =
        typeof rawAccount.contactEmail === 'string'
          ? rawAccount.contactEmail.trim().slice(0, 160)
          : '';
      const sSubject =
        typeof rawAccount.subjectTag === 'string'
          ? rawAccount.subjectTag.trim().slice(0, 100)
          : '';
      if (sUsername && sCode) {
        if (sName) safeStudentLines.push(`الاسم: ${sName}`);
        safeStudentLines.push(`اسم المستخدم (Username): ${sUsername}`);
        safeStudentLines.push(`كود الطالب: ${sCode}`);
        if (sEmail) safeStudentLines.push(`البريد المسجّل: ${sEmail}`);
        if (sSubject) safeStudentLines.push(`المادة / المجموعة: ${sSubject}`);
      }
    }

    const inputItems: Array<{
      type: 'user_input' | 'model_output';
      content: Array<{ type: 'text'; text: string }>;
    }> = [];

    for (const turn of rawHistory) {
      if (!turn || typeof turn !== 'object') continue;
      const t = turn as { role?: unknown; text?: unknown };
      const text = typeof t.text === 'string' ? t.text.trim().slice(0, 1200) : '';
      if (!text) continue;
      const type = t.role === 'assistant' ? 'model_output' : 'user_input';
      if (inputItems.length === 0 && type === 'model_output') continue;
      inputItems.push({ type, content: [{ type: 'text', text }] });
    }

    const contextNoteParts: string[] = [];
    if (safeStudentLines.length > 0) {
      contextNoteParts.push(
        `بيانات الحساب الموثّق للطالب المسجّل حالياً (يمكنك إرسالها له عند سؤاله):\n${safeStudentLines.join('\n')}`
      );
    }
    if (currentError) contextNoteParts.push(`رسالة الخطأ الظاهرة حالياً للطالب: "${currentError}"`);
    if (enteredIdentifier) {
      contextNoteParts.push(`ما كتبه الطالب في خانة اسم المستخدم: "${enteredIdentifier}"`);
    }

    const enrichedMessage = contextNoteParts.length
      ? `${contextNoteParts.join('\n\n')}\n\nسؤال الطالب: ${message}`
      : message;

    inputItems.push({
      type: 'user_input',
      content: [{ type: 'text', text: enrichedMessage }],
    });

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 18_000,
      },
    });

    const candidates: Array<{ model: string; thinkingLevel: 'minimal' }> = [
      { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
      { model: 'gemini-helium', thinkingLevel: 'minimal' },
    ];

    let reply = '';
    let lastError: unknown;
    for (const c of candidates) {
      try {
        const interaction = await ai.interactions.create({
          model: c.model,
          system_instruction: SYSTEM_INSTRUCTION,
          input: inputItems,
          generation_config: { thinking_level: c.thinkingLevel },
          store: false,
        });
        const obj = interaction as {
          output_text?: unknown;
          steps?: Array<{
            type?: unknown;
            content?: Array<{ type?: unknown; text?: unknown }>;
          }>;
        };
        if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
          reply = obj.output_text.trim();
        } else if (Array.isArray(obj.steps)) {
          reply = obj.steps
            .filter((s) => s?.type === 'model_output' && Array.isArray(s.content))
            .flatMap((s) => s.content || [])
            .filter((b) => b?.type === 'text' && typeof b.text === 'string')
            .map((b) => String(b.text))
            .join('')
            .trim();
        }
        if (reply) break;
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const retryable =
          msg.includes('503') ||
          msg.includes('429') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('high demand') ||
          msg.includes('timeout') ||
          msg.includes('ETIMEDOUT') ||
          msg.includes('AbortError');
        if (!retryable) throw err;
      }
    }

    if (!reply) {
      if (lastError) throw lastError;
      return res.status(502).json({ error: 'لم يتمكن المساعد من توليد رد في الوقت الحالي.' });
    }

    return res.status(200).json({ reply });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'unknown_error';
    if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
      return res.status(429).json({
        error: 'الخدمة مزدحمة مؤقتاً. يرجى المحاولة بعد لحظات.',
      });
    }
    return res.status(500).json({
      error: 'حدث خطأ أثناء الاتصال بالمساعد. يرجى المحاولة بعد قليل.',
    });
  }
}
