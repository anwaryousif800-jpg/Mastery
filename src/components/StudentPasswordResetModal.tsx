import { type FocusEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Check,
  KeyRound,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  IS_BETA,
  getChannelStorageItem,
  removeChannelStorageItem,
  setChannelStorageItem,
} from '../lib/channel';
import {
  fetchRecoveryRequestById,
  submitAccountRecoveryRequest,
} from '../lib/firestoreService';
import { subscribeNativeBackButton } from '../lib/capacitorBridge';
import { isValidEmailAddress } from '../lib/studentContact';
import { formatArabicDateTime } from '../lib/utils';
import { AccountRecoveryRequest } from '../types';

interface StudentPasswordResetModalProps {
  open: boolean;
  initialIdentifier?: string;
  onClose: () => void;
  onPasswordResetSuccess?: (identifier: string) => void;
}

type RecoveryTab = 'teacher' | 'email';

const LAST_RECOVERY_STORAGE_KEY = 'itqan_last_recovery_req';
const SYNTHETIC_DOMAINS = ['@student.itqan.app', '@itqan.app'];

function toAsciiDigits(raw: string): string {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

function isSyntheticEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return SYNTHETIC_DOMAINS.some((domain) => lower.endsWith(domain));
}

function readSavedRecoveryRef(): { id: string; requestCode: string } | null {
  try {
    const raw = getChannelStorageItem(LAST_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; requestCode?: unknown };
    if (
      typeof parsed.id === 'string' &&
      parsed.id.length >= 32 &&
      typeof parsed.requestCode === 'string' &&
      parsed.requestCode.length >= 6
    ) {
      return { id: parsed.id, requestCode: parsed.requestCode };
    }
    return null;
  } catch {
    return null;
  }
}

export default function StudentPasswordResetModal({
  open,
  initialIdentifier = '',
  onClose,
  onPasswordResetSuccess,
}: StudentPasswordResetModalProps) {
  const [tab, setTab] = useState<RecoveryTab>('teacher');
  const [fullName, setFullName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState('');
  const [emailSentMsg, setEmailSentMsg] = useState('');
  const [savedRef, setSavedRef] = useState<{ id: string; requestCode: string } | null>(null);
  const [savedStatus, setSavedStatus] = useState<AccountRecoveryRequest | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [viewportBox, setViewportBox] = useState<{ height: number; top: number } | null>(null);

  const loadSavedStatus = useCallback(async (ref: { id: string; requestCode: string }) => {
    setCheckingStatus(true);
    try {
      const record = await fetchRecoveryRequestById(ref.id);
      setSavedStatus(record);
    } catch {
      // Keep saved reference visible even if offline or temporarily unreachable
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const seed = initialIdentifier.trim();
    const looksLikeEmail = seed.includes('@');
    const isRealEmail = looksLikeEmail && !isSyntheticEmail(seed);

    setError('');
    setEmailSentMsg('');
    setCopiedCode(false);
    setEmail(isRealEmail ? seed : '');
    setStudentCode(!looksLikeEmail ? toAsciiDigits(seed) : '');
    setFullName('');
    setContactInfo(isRealEmail ? seed : '');

    const existing = readSavedRecoveryRef();
    setSavedRef(existing);
    setSavedStatus(null);
    if (existing) {
      loadSavedStatus(existing);
    }

    setTab(isRealEmail ? 'email' : 'teacher');
  }, [open, initialIdentifier, loadSavedStatus]);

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

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked by device policy
    }
  }

  async function handleSubmitTeacherRequest(e: FormEvent) {
    e.preventDefault();
    setError('');
    const cleanName = fullName.trim();
    if (cleanName.length < 2) {
      setError('يرجى كتابة الاسم الكامل للطالب (حرفين على الأقل).');
      return;
    }

    setLoading(true);
    try {
      const result = await submitAccountRecoveryRequest({
        fullName: cleanName,
        studentCode: toAsciiDigits(studentCode).trim(),
        contactInfo: toAsciiDigits(contactInfo).trim(),
      });
      const newRef = { id: result.id, requestCode: result.requestCode };
      setChannelStorageItem(LAST_RECOVERY_STORAGE_KEY, JSON.stringify(newRef));
      setSavedRef(newRef);
      setSavedStatus({
        id: result.id,
        requestCode: result.requestCode,
        fullName: cleanName,
        studentCode: toAsciiDigits(studentCode).trim() || undefined,
        contactInfo: toAsciiDigits(contactInfo).trim() || undefined,
        channel: IS_BETA ? 'beta' : 'production',
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      await loadSavedStatus(newRef);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر إرسال طلب الاستعادة حالياً. تأكد من الإنترنت وحاول مرة أخرى.'
      );
    } finally {
      setLoading(false);
    }
  }

  function handleStartNewRequest() {
    removeChannelStorageItem(LAST_RECOVERY_STORAGE_KEY);
    setSavedRef(null);
    setSavedStatus(null);
    setFullName('');
    setStudentCode('');
    setContactInfo('');
    setError('');
  }

  async function handleSendEmailResetLink(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEmailSentMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setError('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }
    if (isSyntheticEmail(cleanEmail)) {
      setError(
        'هذا بريد دخول داخلي للمنصة ولا يستقبل رسائل. استخدم تبويب «طلب من المعلم» لإرسال طلب استعادة مجاني يظهر مباشرة في لوحة المعلم.'
      );
      return;
    }

    setLoading(true);
    try {
      auth.languageCode = 'ar';
      await sendPasswordResetEmail(auth, cleanEmail);
      setEmailSentMsg(
        'إذا كان هذا البريد هو بريد الدخول الأساسي لحسابك في المنصة، فقد تم إرسال رابط إعادة تعيين كلمة المرور مجاناً من Firebase. راجع صندوق الوارد والرسائل غير المرغوب فيها (Spam).'
      );
      onPasswordResetSuccess?.(cleanEmail);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/user-not-found') {
        setEmailSentMsg(
          'إذا كان هذا البريد هو بريد الدخول الأساسي لحسابك في المنصة، فقد تم إرسال رابط إعادة تعيين كلمة المرور مجاناً من Firebase. راجع صندوق الوارد والرسائل غير المرغوب فيها (Spam).'
        );
      } else if (code === 'auth/invalid-email') {
        setError('صيغة البريد الإلكتروني غير صحيحة.');
      } else if (code === 'auth/too-many-requests') {
        setError('تم إرسال عدة طلبات مؤخراً. يرجى الانتظار بضع دقائق ثم المحاولة مجدداً.');
      } else if (code === 'auth/network-request-failed') {
        setError('تعذر الاتصال بخدمة البريد. تحقق من الإنترنت ثم حاول مرة أخرى.');
      } else {
        setError('تعذر إرسال رابط إعادة التعيين حالياً. يمكنك استخدام تبويب «طلب من المعلم» بالبديل المجاني.');
      }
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
                استعادة الحساب وكلمة المرور
              </h2>
              <p className="text-[11px] text-[#6B6A66] dark:text-[#A1A1AA]">
                طرق مجانية بالكامل داخل المنصة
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
          {/* Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E]">
            <button
              type="button"
              onClick={() => {
                setTab('teacher');
                setError('');
              }}
              className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-colors ${
                tab === 'teacher'
                  ? 'bg-[#18181B] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                  : 'text-[#6B6A66] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-white'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span>طلب من المعلم</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('email');
                setError('');
              }}
              className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-colors ${
                tab === 'email'
                  ? 'bg-[#18181B] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] shadow-sm'
                  : 'text-[#6B6A66] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-white'
              }`}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>رابط عبر البريد</span>
            </button>
          </div>

          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-2xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: Free Teacher Recovery Request */}
          {tab === 'teacher' && (
            savedRef ? (
              <div className="space-y-4">
                <div
                  className={`rounded-2xl p-4 border space-y-3 ${
                    savedStatus?.status === 'resolved'
                      ? 'bg-emerald-500/10 border-emerald-500/25'
                      : savedStatus?.status === 'rejected'
                        ? 'bg-red-500/10 border-red-500/25'
                        : 'bg-[#F5F4F0] dark:bg-[#22262E] border-black/[0.06] dark:border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-[#18181B] dark:text-white">
                      {savedStatus?.status === 'resolved' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : savedStatus?.status === 'rejected' ? (
                        <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                      ) : (
                        <Clock className="w-4 h-4 text-[#E85D3F] shrink-0" />
                      )}
                      <span>
                        {savedStatus?.status === 'resolved'
                          ? 'تم الرد على طلبك'
                          : savedStatus?.status === 'rejected'
                            ? 'تعذر تأكيد الطلب'
                            : 'طلبك قيد المراجعة لدى المعلم'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyCode(savedRef.requestCode)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-[#181B21] border border-black/[0.08] dark:border-white/[0.1] text-[11px] font-mono font-bold text-[#18181B] dark:text-white"
                    >
                      {copiedCode ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {savedRef.requestCode}
                    </button>
                  </div>

                  {savedStatus?.createdAt && (
                    <p className="text-[11px] text-[#6B6A66] dark:text-zinc-400">
                      تاريخ الإرسال: {formatArabicDateTime(savedStatus.createdAt)}
                    </p>
                  )}

                  {savedStatus?.adminReply ? (
                    <div className="rounded-xl bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] p-3 text-xs text-[#18181B] dark:text-zinc-100 whitespace-pre-wrap leading-relaxed font-medium">
                      {savedStatus.adminReply}
                    </div>
                  ) : (
                    <p className="text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed">
                      وصل طلبك مباشرة إلى لوحة إدارة المعلم. احتفظ برقم الطلب{' '}
                      <strong className="font-mono" dir="ltr">
                        {savedRef.requestCode}
                      </strong>{' '}
                      وعد هنا لاحقاً لمعرفة رد المعلم.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() => loadSavedStatus(savedRef)}
                    className="min-h-[46px] px-4 py-2.5 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                    <span>تحديث الحالة</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleStartNewRequest}
                    className="min-h-[46px] px-4 py-2.5 rounded-full bg-[#F5F4F0] hover:bg-black/10 dark:bg-[#22262E] dark:hover:bg-white/10 text-[#18181B] dark:text-white font-extrabold text-xs transition-colors"
                  >
                    طلب جديد
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitTeacherRequest} className="space-y-3.5">
                <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-3.5 text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#E85D3F] shrink-0 mt-0.5" />
                  <span>
                    يصل طلبك <strong>فوراً ومجاناً</strong> إلى لوحة إدارة المعلم لمراجعة بياناتك والرد عليك باسم المستخدم أو تعيين كلمة مرور جديدة.
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                    الاسم الكامل للطالب *
                  </label>
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    type="text"
                    dir="auto"
                    value={fullName}
                    onFocus={handleInputFocus}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: يوسف أنور فتحي"
                    className="w-full px-4 py-3 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                    كود الطالب أو اسم المستخدم (اختياري)
                  </label>
                  <input
                    maxLength={64}
                    type="text"
                    dir="auto"
                    value={studentCode}
                    onFocus={handleInputFocus}
                    onChange={(e) => setStudentCode(e.target.value)}
                    placeholder="مثال: ST-101 أو ahmed_101"
                    className="w-full px-4 py-3 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                    البريد الإلكتروني الشخصي أو رقم الهاتف (اختياري)
                  </label>
                  <input
                    maxLength={160}
                    type="text"
                    dir="auto"
                    value={contactInfo}
                    onFocus={handleInputFocus}
                    onChange={(e) => setContactInfo(e.target.value)}
                    placeholder="مثال: 01012345678 أو student@gmail.com"
                    className="w-full px-4 py-3 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-sm transition-colors disabled:opacity-50 shadow-lg"
                >
                  {loading ? 'جاري إرسال الطلب...' : 'إرسال طلب الاستعادة للمعلم'}
                </button>
              </form>
            )
          )}

          {/* TAB 2: Direct Free Firebase Auth Password Reset Email */}
          {tab === 'email' && (
            <form onSubmit={handleSendEmailResetLink} className="space-y-4">
              <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-3.5 text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-[#E85D3F] shrink-0 mt-0.5" />
                <span>
                  متاح فقط للحسابات التي تسجّل الدخول <strong>ببريد إلكتروني حقيقي</strong> (مثل Gmail) وليس اسم مستخدم ينتهي بـ{' '}
                  <span dir="ltr" className="font-mono text-[11px]">
                    @student.itqan.app
                  </span>
                  . إذا كان حسابك باسم مستخدم، استخدم تبويب <strong>«طلب من المعلم»</strong>.
                </span>
              </div>

              {emailSentMsg && (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 p-3.5 flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{emailSentMsg}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                  البريد الإلكتروني الأساسي للحساب
                </label>
                <input
                  required
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  value={email}
                  onFocus={handleInputFocus}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="example@gmail.com"
                  className="w-full px-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold outline-none transition-colors text-left"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[50px] px-6 py-3 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-sm transition-colors disabled:opacity-50 shadow-lg"
              >
                {loading ? 'جاري إرسال الرابط...' : 'إرسال رابط إعادة التعيين مجاناً'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
