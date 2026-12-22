import React, { useState, useRef, useEffect } from 'react';
import { apiUrl } from '../lib/api';
import {
  Sparkles,
  Send,
  X,
  MessageCircleQuestion,
  AlertCircle,
  Loader2,
  RotateCcw,
} from 'lucide-react';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

interface StudentAiHelperProps {
  currentError?: string;
  enteredIdentifier?: string;
  initiallyOpen?: boolean;
}

const QUICK_PROMPTS = [
  'يظهر لي أن اسم المستخدم أو كلمة المرور غير صحيحة',
  'نسيت بيانات الدخول أو كود الطالب',
  'لا أجد الاختبار بعد تسجيل الدخول',
  'الاختبار خاص ولا يسمح لي بالدخول',
];

export function StudentAiHelper({
  currentError,
  enteredIdentifier,
  initiallyOpen = false,
}: StudentAiHelperProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: 'مرحباً بك! أنا المساعد الذكي لمنصة إتقان. إذا واجهتك أي مشكلة في تسجيل الدخول أو الوصول إلى اختبارك، اكتبها هنا وسأساعدك بخطوات واضحة فوراً.',
    },
  ]);
  const [showGuide, setShowGuide] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, loading]);

  async function sendQuestion(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const historySnapshot = messages
      .filter((_m, idx) => idx > 0)
      .slice(-8);
    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setError('');
    setLoading(true);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);

    try {
      const res = await fetch(apiUrl('/api/ai/student-help'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          history: historySnapshot,
          context: {
            currentError: currentError || '',
            enteredIdentifier: enteredIdentifier || '',
          },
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
        throw new Error(
          `خادم المساعد الذكي غير متصل بهذا الرابط حالياً (${res.status}). يرجى التأكد من ربط الخادم أو استخدام دليل الحلول السريع أدناه.`
        );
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
          data.error || 'خادم المساعد لم يُرجع نصاً في الرد. يرجى المحاولة مجدداً أو مراجعة إعدادات الخادم.'
        );
      }

      setMessages((prev) => [...prev, { role: 'assistant', text: data.reply!.trim() }]);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('انتهت مهلة انتظار رد المساعد. تحقق من الاتصال بالإنترنت وحاول مجدداً.');
      } else if (err instanceof TypeError) {
        setError(
          'تعذر الاتصال بخادم المساعد الذكي. تحقق من الإنترنت أو من ضبط رابط الخادم في نسخة التطبيق.'
        );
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
    sendQuestion(input);
  }

  function handleReset() {
    setError('');
    setMessages([
      {
        role: 'assistant',
        text: 'تم بدء محادثة جديدة. كيف يمكنني مساعدتك في تسجيل الدخول أو دخول الاختبار؟',
      },
    ]);
  }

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
                تواجه مشكلة في الدخول؟ اسأل المساعد الذكي
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                حلول فورية لمشاكل اسم المستخدم، كلمة المرور، ودخول الاختبار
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
                  المساعد الذكي للدخول
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  لا تشارك كلمة مرورك الحقيقية في المحادثة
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

          <div className="p-4 space-y-3 max-h-72 overflow-y-auto">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`flex ${msg.role === 'user' ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'glass-surface text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-end">
                <div className="glass-surface rounded-2xl px-4 py-2.5 text-xs text-slate-500 dark:text-slate-300 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                  <span>جاري التفكير...</span>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {messages.length <= 2 && (
            <div className="px-4 pb-3 flex flex-wrap gap-2">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => sendQuestion(q)}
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
              placeholder="اكتب مشكلتك في الدخول هنا..."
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
