import React, { useState, useRef, useEffect } from 'react';
import { describeNetworkApiError, describeUnreachableApiError, resolveApiUrl } from '../lib/api';
import { auth } from '../lib/firebase';
import { submitAccountRecoveryRequest } from '../lib/firestoreService';
import {
  Sparkles,
  Send,
  X,
  MessageCircleQuestion,
  AlertCircle,
  Loader2,
  RotateCcw,
  Copy,
  Check,
  ShieldCheck,
} from 'lucide-react';

export interface SignedInStudentContext {
  name: string;
  code: string;
  username: string;
  contactEmail?: string;
  subjectTag?: string;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  copyText?: string;
  copyLabel?: string;
}

type RecoveryStep = 'idle' | 'await_name' | 'await_code' | 'await_contact';

interface StudentAiHelperProps {
  currentError?: string;
  enteredIdentifier?: string;
  studentAccount?: SignedInStudentContext;
  initiallyOpen?: boolean;
}

const LOGIN_QUICK_PROMPTS = [
  'نسيت بيانات الدخول أو كود الطالب',
  'يظهر لي أن اسم المستخدم أو كلمة المرور غير صحيحة',
  'لا أجد الاختبار بعد تسجيل الدخول',
  'الاختبار خاص ولا يسمح لي بالدخول',
];

const SIGNED_IN_QUICK_PROMPTS = [
  'ما هي بيانات الدخول الخاصة بحسابي؟',
  'ما هو اسم المستخدم وكود الطالب الخاص بي؟',
  'لا أجد الاختبار بعد تسجيل الدخول',
  'الاختبار خاص ولا يسمح لي بالدخول',
];

const OTHER_PERSON_RE =
  /طالب\s*(?:تاني|ثاني|آخر|اخر|غيري)|زميلي|صاحبي|صديقي|حد\s*تاني|شخص\s*(?:تاني|آخر|اخر)|another\s*student|someone\s*else|my\s*friend/i;

const OWN_ACCOUNT_INTENT_RE =
  /بيانات\s*(?:الدخول|دخولي|الحساب|حسابي|التسجيل)|معلومات\s*(?:الحساب|حسابي|الدخول)|اسم\s*المستخدم|اليوزر|يوزر\s*نيم|كود\s*الطالب|الكود\s*بتاعي|كودي|ايميلي|إيميلي|بريدي|البريد\s*الالكتروني|البريد\s*الإلكتروني|كلمة\s*(?:المرور|السر)|الباسورد|باسورد|حسابي\s*ايه|username|login\s*(?:info|details|data)|credentials|my\s*(?:account|code|email|password)/i;

const PRELOGIN_RECOVERY_INTENT_RE =
  /نسيت\s*(?:بيانات|اسم|كود|كلمة|الباسورد|حسابي)|استرجاع\s*(?:الحساب|بيانات|كلمة|الدخول)|ابعتلي\s*بيانات|اديني\s*بيانات|عايز\s*بيانات|عاوز\s*بيانات|محتاج\s*بيانات|بيانات\s*(?:الدخول|الحساب|حسابي)|مش\s*عارف\s*(?:ادخل|أدخل|اسجل|أسجل)|مش\s*فاكر\s*(?:اسم|كود|بيانات|الباسورد|كلمة)|forgot\s*(?:my\s*)?(?:login|username|password|code|account)|recover/i;

function shouldReplyWithOwnAccount(text: string): boolean {
  if (OTHER_PERSON_RE.test(text)) return false;
  return OWN_ACCOUNT_INTENT_RE.test(text);
}

function shouldStartPreLoginRecovery(text: string): boolean {
  if (OTHER_PERSON_RE.test(text)) return false;
  return PRELOGIN_RECOVERY_INTENT_RE.test(text);
}

function formatOwnAccountReply(account: SignedInStudentContext): {
  text: string;
  copyText: string;
} {
  const lines = [
    'تفضل، هذه بيانات حسابك المسجّلة حالياً على منصة إتقان:',
    `• الاسم: ${account.name}`,
    `• اسم المستخدم (Username): ${account.username}`,
    `• كود الطالب: ${account.code}`,
  ];
  const copyLines = [
    `الاسم: ${account.name}`,
    `اسم المستخدم: ${account.username}`,
    `كود الطالب: ${account.code}`,
  ];

  if (account.contactEmail?.trim()) {
    lines.push(`• البريد المسجّل: ${account.contactEmail.trim()}`);
    copyLines.push(`البريد: ${account.contactEmail.trim()}`);
  }
  if (account.subjectTag?.trim()) {
    lines.push(`• المادة / المجموعة: ${account.subjectTag.trim()}`);
    copyLines.push(`المادة / المجموعة: ${account.subjectTag.trim()}`);
  }

  lines.push(
    '',
    'ملاحظة عن كلمة المرور: تُحفظ مشفّرة بالكامل لحماية حسابك ولا يمكن عرضها نصاً. لو نسيتها أو تحتاج تغييرها، تواصل مع معلمك لتعيين كلمة مرور جديدة.'
  );

  return { text: lines.join('\n'), copyText: copyLines.join('\n') };
}

export function StudentAiHelper({
  currentError,
  enteredIdentifier,
  studentAccount,
  initiallyOpen = false,
}: StudentAiHelperProps) {
  const isSignedIn = Boolean(studentAccount?.username && studentAccount?.code);
  const welcomeMessage = isSignedIn
    ? `مرحباً بك يا ${studentAccount!.name}! أنا المساعد الذكي لمنصة إتقان. يمكنك أن تسألني عن بيانات حسابك (اسم المستخدم وكود الطالب والبريد المسجّل) أو أي مشكلة في الاختبارات وسأرد عليك فوراً.`
    : 'مرحباً بك! أنا المساعد الذكي لمنصة إتقان. لو نسيت بيانات الدخول أو مش عارف تسجّل دخولك، اضغط «نسيت بيانات الدخول أو كود الطالب» وسأتحقق من هويتك وأرسل طلباً فورياً للإدارة لاسترجاع حسابك.';

  const [open, setOpen] = useState(initiallyOpen);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [recoveryStep, setRecoveryStep] = useState<RecoveryStep>('idle');
  const [recoveryDraft, setRecoveryDraft] = useState<{
    fullName: string;
    studentCode: string;
  }>({ fullName: '', studentCode: '' });

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: welcomeMessage,
    },
  ]);
  const [showGuide, setShowGuide] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, loading]);

  async function handleCopyText(idx: number, copyText: string) {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopiedIdx(idx);
      window.setTimeout(() => {
        setCopiedIdx((prev) => (prev === idx ? null : prev));
      }, 2000);
    } catch {
      // Ignore clipboard denial on restricted WebViews
    }
  }

  function startVerificationFlow(userPrompt?: string) {
    setError('');
    setRecoveryDraft({ fullName: '', studentCode: '' });
    setRecoveryStep('await_name');
    setMessages((prev) => [
      ...prev,
      ...(userPrompt ? [{ role: 'user' as const, text: userPrompt }] : []),
      {
        role: 'assistant' as const,
        text:
          'تمام، سأساعدك في استرجاع بيانات حسابك بشكل آمن.\n' +
          'لحماية حسابك من أن يأخذه أي شخص آخر، سنحتاج التحقق من هويتك في 3 خطوات سريعة:\n\n' +
          '1️⃣ اكتب الآن **اسمك الكامل** (الثلاثي أو الرباعي كما هو مسجّل عند المعلم).',
      },
    ]);
  }

  function cancelVerificationFlow() {
    setRecoveryStep('idle');
    setRecoveryDraft({ fullName: '', studentCode: '' });
    setMessages((prev) => [
      ...prev,
      {
        role: 'assistant',
        text: 'تم إلغاء طلب التحقق. يمكنك كتابة أي سؤال آخر عن تسجيل الدخول أو الاختبارات في أي وقت.',
      },
    ]);
  }

  async function handleRecoveryAnswer(trimmed: string) {
    setInput('');
    setError('');

    if (recoveryStep === 'await_name') {
      if (trimmed.length < 3 || !trimmed.includes(' ')) {
        setMessages((prev) => [
          ...prev,
          { role: 'user', text: trimmed },
          {
            role: 'assistant',
            text: 'يرجى كتابة **الاسم الكامل** (اسمين أو ثلاثة على الأقل) حتى تتمكن الإدارة من مطابقة حسابك بدقة.',
          },
        ]);
        return;
      }
      setRecoveryDraft({ fullName: trimmed.slice(0, 120), studentCode: '' });
      setRecoveryStep('await_code');
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: trimmed },
        {
          role: 'assistant',
          text:
            `أهلاً بك يا ${trimmed}!\n` +
            '2️⃣ للتحقق من هويتك، اكتب **كود الطالب** الخاص بك (مثال: ST-101).\n' +
            'لو مش فاكره اكتب: لا أتذكره',
        },
      ]);
      return;
    }

    if (recoveryStep === 'await_code') {
      const forgotCode = /لا\s*(?:أتذكر|اتذكر|اعرف|أعرف)|مش\s*(?:فاكر|عارف)|معرفش|ناسي/i.test(
        trimmed
      );
      const savedCode = forgotCode ? '' : trimmed.slice(0, 64);
      setRecoveryDraft((prev) => ({ ...prev, studentCode: savedCode }));
      setRecoveryStep('await_contact');
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: trimmed },
        {
          role: 'assistant',
          text: savedCode
            ? 'ممتاز، تم تسجيل كود الطالب.\n3️⃣ آخر خطوة للتأكيد: اكتب **البريد الإلكتروني المسجّل** أو **رقم التواصل / اسم المعلم** حتى يتأكد المسؤول ويبعت لك بياناتك.'
            : 'ولا يهمك!\n3️⃣ علشان نتأكد إنك صاحب الحساب فعلاً، اكتب **البريد الإلكتروني المسجّل** أو **رقم للتواصل + اسم المعلم**.',
        },
      ]);
      return;
    }

    if (recoveryStep === 'await_contact') {
      if (trimmed.length < 3) {
        setMessages((prev) => [
          ...prev,
          { role: 'user', text: trimmed },
          {
            role: 'assistant',
            text: 'من فضلك اكتب بريداً إلكترونياً أو رقم تواصل أو اسم المعلم للتأكيد وإرسال البيانات إليك.',
          },
        ]);
        return;
      }

      setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
      setLoading(true);
      try {
        const result = await submitAccountRecoveryRequest({
          fullName: recoveryDraft.fullName,
          studentCode: recoveryDraft.studentCode,
          contactInfo: trimmed.slice(0, 160),
        });
        setRecoveryStep('idle');
        setRecoveryDraft({ fullName: '', studentCode: '' });
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            text:
              `✅ تم إرسال طلب التحقق بنجاح!\n\n` +
              `• رقم الطلب المرجعي: ${result.requestCode}\n` +
              `• الاسم: ${recoveryDraft.fullName}\n` +
              (recoveryDraft.studentCode ? `• كود الطالب: ${recoveryDraft.studentCode}\n` : '') +
              `• وسيلة التأكيد والتواصل: ${trimmed.slice(0, 160)}\n\n` +
              'لحماية خصوصية الطلاب، لا يتم كشف بيانات الحساب بالاسم فقط قبل المراجعة.\n' +
              'سيقوم مسؤول المنصة أو معلمك بمطابقة بياناتك وإرسال **اسم المستخدم** لك (أو تعيين كلمة مرور جديدة لأن كلمات المرور مشفّرة بالكامل ولا يمكن عرضها نصاً). احتفظ برقم الطلب المرجعي.',
            copyText: result.requestCode,
            copyLabel: 'نسخ رقم الطلب',
          },
        ]);
      } catch (err: unknown) {
        setError(
          err instanceof Error
            ? err.message
            : 'تعذر إرسال طلب الاسترجاع الآن. تأكد من اتصالك بالإنترنت وحاول مجدداً.'
        );
      } finally {
        setLoading(false);
      }
    }
  }

  async function sendQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    // Step-by-step identity verification flow when active
    if (!isSignedIn && recoveryStep !== 'idle') {
      await handleRecoveryAnswer(trimmed);
      return;
    }

    // Instant local reply for a signed-in student asking about their own non-secret account info
    if (studentAccount && isSignedIn && shouldReplyWithOwnAccount(trimmed)) {
      const accountReply = formatOwnAccountReply(studentAccount);
      setError('');
      setInput('');
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: trimmed },
        {
          role: 'assistant',
          text: accountReply.text,
          copyText: accountReply.copyText,
          copyLabel: 'نسخ بيانات الحساب',
        },
      ]);
      return;
    }

    // Unauthenticated student asking for forgotten login details -> launch safe verification flow!
    if (!isSignedIn && shouldStartPreLoginRecovery(trimmed)) {
      setInput('');
      startVerificationFlow(trimmed);
      return;
    }

    const historySnapshot = messages
      .filter((_m, idx) => idx > 0)
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setError('');
    setLoading(true);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    try {
      const endpoint = await resolveApiUrl('/api/ai/student-help');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (isSignedIn && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {
          // Proceed without bearer if token refresh fails temporarily
        }
      }

      const contextPayload: Record<string, unknown> = {
        currentError: currentError || '',
        enteredIdentifier: enteredIdentifier || '',
      };

      if (studentAccount && isSignedIn) {
        contextPayload.studentAccount = {
          name: studentAccount.name,
          code: studentAccount.code,
          username: studentAccount.username,
          contactEmail: studentAccount.contactEmail || '',
          subjectTag: studentAccount.subjectTag || '',
        };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          history: historySnapshot,
          context: contextPayload,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      const rawText = await res.text().catch(() => '');
      const trimmedText = rawText.trim();
      const looksLikeHtml =
        contentType.includes('text/html') ||
        trimmedText.startsWith('<!') ||
        trimmedText.toLowerCase().startsWith('<html');

      if (looksLikeHtml || res.status === 404 || res.status === 405) {
        throw new Error(describeUnreachableApiError('خادم المساعد الذكي', res.status));
      }

      let data: { reply?: string; error?: string } = {};
      if (trimmedText) {
        try {
          data = JSON.parse(trimmedText) as { reply?: string; error?: string };
        } catch {
          throw new Error(
            `وصل رد غير صالح من خادم المساعد (${res.status}). يرجى إعادة المحاولة أو مراجعة إعدادات الخادم.`
          );
        }
      }

      if (!res.ok) {
        throw new Error(data.error || `تعذر الحصول على رد من المساعد الآن (${res.status}).`);
      }

      if (!data.reply || !data.reply.trim()) {
        throw new Error(
          data.error ||
            'خادم المساعد لم يُرجع نصاً في الرد. يرجى المحاولة مجدداً أو مراجعة إعدادات الخادم.'
        );
      }

      setMessages((prev) => [...prev, { role: 'assistant', text: data.reply!.trim() }]);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('انتهت مهلة انتظار رد المساعد. تحقق من الاتصال بالإنترنت وحاول مجدداً.');
      } else if (err instanceof TypeError) {
        setError(describeNetworkApiError('خادم المساعد الذكي'));
      } else {
        setError(err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالمساعد.');
      }
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendQuestion(input);
  }

  function handleReset() {
    setError('');
    setRecoveryStep('idle');
    setRecoveryDraft({ fullName: '', studentCode: '' });
    setMessages([
      {
        role: 'assistant',
        text: isSignedIn
          ? `تم بدء محادثة جديدة يا ${studentAccount!.name}. يمكنك سؤالي عن بيانات حسابك أو أي مشكلة في الاختبارات.`
          : 'تم بدء محادثة جديدة. لو نسيت بيانات الدخول أو تواجه مشكلة في تسجيل الدخول اكتبها هنا.',
      },
    ]);
  }

  const quickPrompts = isSignedIn ? SIGNED_IN_QUICK_PROMPTS : LOGIN_QUICK_PROMPTS;
  const placeholderText =
    recoveryStep === 'await_name'
      ? 'اكتب اسمك الكامل (مثال: أحمد محمد علي)...'
      : recoveryStep === 'await_code'
        ? 'اكتب كود الطالب (أو: لا أتذكره)...'
        : recoveryStep === 'await_contact'
          ? 'البريد المسجّل أو رقم التواصل / اسم المعلم...'
          : isSignedIn
            ? 'اسأل عن بيانات حسابك أو أي مشكلة في الاختبار...'
            : 'اكتب مشكلتك أو قل: نسيت بيانات الدخول...';

  return (
    <div className="space-y-3">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full glass-surface hover:border-sky-500/40 rounded-2xl p-4 flex items-center justify-between gap-3 transition-colors group"
        >
          <div className="flex items-center gap-3 text-right">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-500 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {isSignedIn
                  ? 'تحتاج بيانات حسابك أو مساعدة في الاختبار؟ اسأل المساعد الذكي'
                  : 'مش عارف تسجّل الدخول؟ اسأل المساعد الذكي'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isSignedIn
                  ? 'عرض بيانات الدخول المسجّلة لحسابك (بدون كلمة المرور) وحلول فورية للاختبارات'
                  : 'تحقق آمن من الهوية لاسترجاع بيانات الدخول وحلول فورية'}
              </p>
            </div>
          </div>
          <MessageCircleQuestion className="w-5 h-5 text-sky-500 shrink-0 group-hover:scale-105 transition-transform" />
        </button>
      ) : (
        <div className="glass-panel rounded-3xl overflow-hidden border border-sky-500/30">
          <div className="px-5 py-4 border-b border-slate-200/70 dark:border-white/[0.10] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-500">
                <Sparkles className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {isSignedIn ? 'المساعد الذكي للطالب' : 'المساعد الذكي للدخول'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isSignedIn
                    ? 'يعرض بيانات حسابك المسجّلة بأمان (كلمة المرور مشفّرة ولا تُعرض)'
                    : 'يتحقق من هويتك ويرسل طلب استرجاع آمن لإدارة المنصة'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleReset}
                title="بدء محادثة جديدة"
                className="p-2 rounded-xl text-slate-400 hover:text-sky-500 hover:bg-sky-500/10 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                title="إغلاق المساعد"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-white/[0.06] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!isSignedIn && recoveryStep !== 'idle' && (
            <div className="px-4 py-2 bg-teal-500/10 border-b border-teal-500/25 flex items-center justify-between gap-2 text-[11px] font-bold text-teal-700 dark:text-teal-300">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                {recoveryStep === 'await_name'
                  ? 'التحقق من الهوية — خطوة 1 من 3 (الاسم الكامل)'
                  : recoveryStep === 'await_code'
                    ? 'التحقق من الهوية — خطوة 2 من 3 (كود الطالب)'
                    : 'التحقق من الهوية — خطوة 3 من 3 (وسيلة التأكيد)'}
              </span>
              <button
                type="button"
                onClick={cancelVerificationFlow}
                className="underline hover:text-teal-500 shrink-0"
              >
                إلغاء
              </button>
            </div>
          )}

          <div className="p-4 space-y-3 max-h-72 overflow-y-auto">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`flex ${msg.role === 'user' ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap space-y-2 ${
                    msg.role === 'user'
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'glass-surface text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <p>{msg.text}</p>
                  {msg.copyText && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(idx, msg.copyText!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-bold transition-colors"
                    >
                      {copiedIdx === idx ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{msg.copyLabel || 'نسخ'}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-end">
                <div className="glass-surface rounded-2xl px-4 py-2.5 text-xs text-slate-500 dark:text-slate-300 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                  <span>{recoveryStep !== 'idle' ? 'جاري إرسال طلب التحقق...' : 'جاري التفكير...'}</span>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {messages.length <= 2 && recoveryStep === 'idle' && (
            <div className="px-4 pb-3 flex flex-wrap gap-2">
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void sendQuestion(q)}
                  className="text-[11px] font-semibold px-3 py-1.5 rounded-xl glass-surface text-slate-700 dark:text-slate-200 hover:border-sky-500/40 transition-colors disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          {error && (
            <div className="mx-4 mb-3 bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3 rounded-xl space-y-2 text-xs font-semibold">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide((prev) => !prev)}
                className="underline text-sky-600 dark:text-sky-400 font-bold"
              >
                {showGuide ? 'إخفاء دليل حلول الدخول السريع' : 'عرض دليل حلول الدخول السريع (ثابت)'}
              </button>
              {showGuide && (
                <div className="glass-surface rounded-xl p-3 text-slate-700 dark:text-slate-200 font-normal leading-relaxed space-y-1.5">
                  <p>1. اكتب <strong>اسم المستخدم بالإنجليزية</strong> بدون مسافات (وليس اسمك بالعربية أو كود الطالب مثل ST-101).</p>
                  <p>2. تأكد من تحويل لوحة المفاتيح للإنجليزية وإغلاق Caps Lock.</p>
                  <p>3. إذا ظهر «الاختبار خاص» أو «لا توجد اختبارات»، تواصل مع معلمك لإضافتك للاختبار أو التأكد من ربط حسابك.</p>
                  <p>4. إذا تم استبعادك أو نسيت كلمة المرور، اطلب من المعلم إعادة ضبطها أو منحك فرصة إضافية.</p>
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="p-3 border-t border-slate-200/70 dark:border-white/[0.10] flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={placeholderText}
              disabled={loading}
              className="glass-input flex-1 px-4 py-2.5 rounded-xl text-sm"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="إرسال"
              className="min-h-[42px] min-w-[42px] rounded-xl bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center transition-colors disabled:opacity-45 shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
