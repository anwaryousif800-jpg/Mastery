import { type FocusEvent, type FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { IS_BETA } from '../lib/channel';
import { describeNetworkApiError, describeUnreachableApiError, resolveApiUrl } from '../lib/api';
import { subscribeNativeBackButton } from '../lib/capacitorBridge';
import { isValidOtpCode, isValidResetPassword } from '../lib/studentContact';

interface StudentPasswordResetModalProps {
  open: boolean;
  initialIdentifier?: string;
  onClose: () => void;
  onPasswordResetSuccess?: (identifier: string) => void;
}

type ResetStep = 'request' | 'verify' | 'done';

function toAsciiDigits(raw: string): string {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

export default function StudentPasswordResetModal({
  open,
  initialIdentifier = '',
  onClose,
  onPasswordResetSuccess,
}: StudentPasswordResetModalProps) {
  const [step, setStep] = useState<ResetStep>('request');
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [channelHint, setChannelHint] = useState<'email' | 'phone'>('email');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [viewportBox, setViewportBox] = useState<{ height: number; top: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('request');
    setIdentifier(initialIdentifier.trim());
    setOtp('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setError('');
    setInfoMsg('');
    setCooldown(0);
    setChannelHint('email');
  }, [open, initialIdentifier]);

  useEffect(() => {
    if (!open || cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, cooldown]);

  useEffect(() => {
    if (!open) return;
    const prevFlag = document.body.dataset.itqanModalOpen;
    document.body.dataset.itqanModalOpen = 'true';
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    const unsubBack = subscribeNativeBackButton(() => {
      onClose();
      return true;
    });
    return () => {
      if (prevFlag) document.body.dataset.itqanModalOpen = prevFlag;
      else delete document.body.dataset.itqanModalOpen;
      window.removeEventListener('keydown', handleKey);
      unsubBack();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setViewportBox(null);
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      setViewportBox({
        height: Math.round(vv.height),
        top: Math.max(0, Math.round(vv.offsetTop)),
      });
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
    };
  }, [open]);

  if (!open) return null;

  const handleInputFocus = (e: FocusEvent<HTMLInputElement>) => {
    const target = e.currentTarget;
    window.setTimeout(() => {
      try {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        // Ignore on legacy WebViews
      }
    }, 180);
  };

  const appChannel = IS_BETA ? 'beta' : 'production';

  async function requestOtp(e?: FormEvent) {
    if (e) e.preventDefault();
    const cleanId = toAsciiDigits(identifier).trim();
    setError('');
    setInfoMsg('');

    if (cleanId.length < 2) {
      setError('يرجى إدخال اسم المستخدم أو كود الطالب أو البريد الإلكتروني أو رقم الهاتف المسجّل.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = await resolveApiUrl('/api/auth/student-otp-request');
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: cleanId, appChannel }),
      });
      const contentType = resp.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson
        ? ((await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            message?: string;
            error?: string;
            cooldownSeconds?: number;
          })
        : {};

      if (!resp.ok) {
        if (resp.status === 404 && !isJson) {
          setError(
            'خدمة استعادة كلمة المرور غير منشورة بعد على الخادم (Vercel). ادفع التحديثات إلى GitHub وأعد نشر Vercel ثم جرّب مرة أخرى.'
          );
          return;
        }
        if (!isJson) {
          setError(describeUnreachableApiError('خدمة استعادة كلمة المرور', resp.status));
          return;
        }
        if (typeof data.cooldownSeconds === 'number' && data.cooldownSeconds > 0) {
          setCooldown(data.cooldownSeconds);
        }
        setError(data.error || 'تعذر إرسال رمز التحقق حالياً. يرجى المحاولة بعد قليل.');
        return;
      }

      setInfoMsg(
        data.message ||
          'إذا كان الحساب مسجّلاً لدينا ومرتبطاً ببريد إلكتروني، فقد تم إرسال رمز تحقق مكوّن من 6 أرقام إلى بريدك المسجّل.'
      );
      setCooldown(typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 60);
      setStep('verify');
    } catch {
      setError(describeNetworkApiError('خدمة استعادة كلمة المرور'));
    } finally {
      setLoading(false);
    }
  }

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    setError('');

    const cleanOtp = toAsciiDigits(otp).replace(/\D/g, '').slice(0, 6);
    if (!isValidOtpCode(cleanOtp)) {
      setError('يرجى إدخال رمز التحقق (OTP) المكوّن من 6 أرقام.');
      return;
    }
    if (!isValidResetPassword(newPassword)) {
      setError('كلمة المرور الجديدة يجب أن تتكون من 6 إلى 128 حرفاً أو رقماً.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = await resolveApiUrl('/api/auth/student-otp-reset');
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: toAsciiDigits(identifier).trim(),
          otp: cleanOtp,
          newPassword,
          appChannel,
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson
        ? ((await resp.json().catch(() => ({}))) as {
            ok?: boolean;
            message?: string;
            error?: string;
          })
        : {};

      if (!resp.ok) {
        if (!isJson) {
          setError(describeUnreachableApiError('خدمة إعادة تعيين كلمة المرور', resp.status));
          return;
        }
        setError(data.error || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }

      setInfoMsg(
        data.message || 'تم تغيير كلمة المرور بنجاح! يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.'
      );
      setStep('done');
    } catch {
      setError(describeNetworkApiError('خدمة إعادة تعيين كلمة المرور'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-x-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
      style={{
        top: viewportBox ? `${viewportBox.top}px` : 0,
        height: viewportBox ? `${viewportBox.height}px` : '100dvh',
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-md my-auto bg-white dark:bg-[#181B21] border border-black/[0.08] dark:border-white/[0.1] rounded-[28px] shadow-[0_24px_70px_rgba(0,0,0,0.45)] overflow-hidden flex flex-col"
        style={{
          maxHeight: viewportBox ? `${Math.max(240, viewportBox.height - 24)}px` : '92dvh',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#E85D3F]/15 text-[#E85D3F] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-[#18181B] dark:text-white truncate">
                استعادة كلمة المرور
              </h2>
              <p className="text-[11px] text-[#6B6A66] dark:text-[#A1A1AA]">
                {step === 'request'
                  ? 'الخطوة 1 من 2 — إرسال رمز التحقق (OTP)'
                  : step === 'verify'
                    ? 'الخطوة 2 من 2 — التحقق وتعيين كلمة سر جديدة'
                    : 'تم التحديث بنجاح'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-full bg-[#F5F4F0] dark:bg-[#22262E] text-[#52525B] dark:text-zinc-300 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto overscroll-contain scroll-smooth space-y-4 sm:space-y-5">
          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'request' && (
            <form onSubmit={requestOtp} className="space-y-4">
              {/* Free delivery method selector */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E]">
                <button
                  type="button"
                  onClick={() => setChannelHint('email')}
                  className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-colors ${
                    channelHint === 'email'
                      ? 'bg-[#18181B] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                      : 'text-[#6B6A66] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-white'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  <span>البريد (مجاني)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChannelHint('phone')}
                  className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-colors ${
                    channelHint === 'phone'
                      ? 'bg-[#18181B] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                      : 'text-[#6B6A66] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-white'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>رقم الهاتف</span>
                </button>
              </div>

              {channelHint === 'email' ? (
                <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-3.5 text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#E85D3F] shrink-0 mt-0.5" />
                  <span>
                    سيُرسل رمز تحقق مكوّن من <strong>6 أرقام مجاناً</strong> إلى بريدك الإلكتروني الشخصي المسجّل على المنصة. صلاحية الرمز <strong>10 دقائق</strong>.
                  </span>
                </div>
              ) : (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-3.5 text-xs text-amber-800 dark:text-amber-200 leading-relaxed flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    إرسال رسائل SMS الهاتفية يتطلب باقة مدفوعة لدى مزوّدي الخدمة وليس مجانياً. يمكنك كتابة <strong>رقم هاتفك المسجّل</strong> بالأسفل وسنرسل رمز OTP <strong>مجاناً</strong> إلى بريدك الإلكتروني المرتبط بحسابك، أو تواصل مع المعلم عبر المساعد الذكي.
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                  {channelHint === 'phone'
                    ? 'رقم الهاتف المسجّل (أو اسم المستخدم / كود الطالب)'
                    : 'البريد الإلكتروني أو اسم المستخدم أو كود الطالب'}
                </label>
                <input
                  required
                  type="text"
                  dir="auto"
                  value={identifier}
                  onFocus={handleInputFocus}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={
                    channelHint === 'phone'
                      ? 'مثال: 01012345678 أو +201012345678'
                      : 'مثال: ahmed_101 أو ST-101 أو student@gmail.com'
                  }
                  className="w-full px-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                />
                <p className="text-[11px] text-[#6B6A66] dark:text-zinc-400 px-1 leading-relaxed">
                  أدخل اسم المستخدم أو كود الطالب أو البريد أو رقم الهاتف (وليس الاسم العربي الكامل). تأكد أن للطالب <strong>بريداً إلكترونياً شخصياً</strong> محفوظاً في بياناته.
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-sm transition-colors disabled:opacity-50 shadow-lg"
              >
                {loading ? 'جاري إرسال رمز التحقق...' : 'إرسال رمز التحقق (OTP)'}
              </button>
            </form>
          )}

          {step === 'verify' && (
            <form onSubmit={submitReset} className="space-y-4">
              {infoMsg && (
                <div className="rounded-2xl bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 dark:border-[#B8F25A]/25 text-[#18181B] dark:text-[#B8F25A] p-3.5 text-xs font-semibold leading-relaxed">
                  {infoMsg}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                  رمز التحقق (6 أرقام)
                </label>
                <input
                  required
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onFocus={handleInputFocus}
                  onChange={(e) => setOtp(toAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#E85D3F] dark:text-[#B8F25A] text-center text-2xl font-mono tabular-nums tracking-[0.45em] font-extrabold outline-none transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                  كلمة المرور الجديدة (6 أحرف أو أرقام على الأقل)
                </label>
                <div className="relative">
                  <input
                    required
                    minLength={6}
                    maxLength={128}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onFocus={handleInputFocus}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="أدخل كلمة مرور جديدة"
                    className="w-full pl-11 pr-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B6A66] dark:text-zinc-400 hover:text-[#E85D3F] p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                  تأكيد كلمة المرور الجديدة
                </label>
                <input
                  required
                  minLength={6}
                  maxLength={128}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onFocus={handleInputFocus}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="أعد كتابة كلمة المرور الجديدة"
                  className="w-full px-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-sm transition-colors disabled:opacity-50 shadow-lg"
              >
                {loading ? 'جاري التحقق وتحديث كلمة المرور...' : 'تأكيد وتغيير كلمة المرور'}
              </button>

              <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('request');
                  }}
                  className="inline-flex items-center gap-1.5 text-[#6B6A66] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-white font-bold"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  تغيير الحساب
                </button>
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={() => requestOtp()}
                  className="inline-flex items-center gap-1.5 text-[#E85D3F] font-bold disabled:opacity-50 tabular-nums"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {cooldown > 0 ? `إعادة الإرسال (${cooldown}ث)` : 'إعادة إرسال الرمز'}
                </button>
              </div>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center space-y-5 py-3">
              <div className="w-16 h-16 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h3 className="text-lg font-extrabold text-[#18181B] dark:text-white">
                  تم تغيير كلمة المرور بنجاح
                </h3>
                <p className="text-xs text-[#6B6A66] dark:text-zinc-400 leading-relaxed">
                  {infoMsg}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onPasswordResetSuccess?.(identifier.trim());
                  onClose();
                }}
                className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] text-white font-extrabold text-sm transition-colors shadow-lg"
              >
                العودة لتسجيل الدخول
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
