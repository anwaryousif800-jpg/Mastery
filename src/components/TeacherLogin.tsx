import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { ShieldCheck, AlertCircle, LogOut } from 'lucide-react';

export function TeacherLogin() {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { authReady, role, studentProfile, signInTeacherWithGoogle, signOut } = useAuth();

  useEffect(() => {
    if (authReady && role === 'teacher') {
      navigate('/teacher', { replace: true });
    }
  }, [authReady, role, navigate]);

  async function handleGoogleLogin() {
    setLoading(true);
    setError('');
    try {
      await signInTeacherWithGoogle();
      navigate('/teacher', { replace: true });
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const message = (err as { message?: string })?.message || '';
      if (code === 'auth/popup-closed-by-user') {
        setError('تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.');
      } else if (code === 'auth/popup-blocked') {
        setError('قام المتصفح بحظر النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة ثم المحاولة مجدداً.');
      } else if (code === 'auth/unauthorized-domain') {
        setError('النطاق الحالي غير مضاف في النطاقات المصرح بها داخل إعدادات Firebase Auth.');
      } else {
        setError(message || 'تعذر تسجيل الدخول بحساب Google.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto py-10 sm:py-16">
      <div className="glass-panel rounded-[28px] p-8 sm:p-10 space-y-8">
        <div className="text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] flex items-center justify-center mx-auto shadow-sm">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#141416] dark:text-white tracking-tight">
            بوابة الإدارة المصرح بها
          </h1>
          <p className="text-sm text-[#5B5B63] dark:text-[#9FA5B2] leading-relaxed">
            الدخول مقتصر على حسابات Google المعتمدة مسبقاً من مسؤول المنصة فقط.
          </p>
        </div>

        {role === 'student' && studentProfile && (
          <div className="glass-surface rounded-2xl p-4 space-y-3 text-center">
            <p className="text-xs text-[#5B5B63] dark:text-[#C7CBD4]">
              أنت مسجل حالياً كطالب (<span className="font-bold text-[#141416] dark:text-white">{studentProfile.name}</span>). يجب تسجيل الخروج أولاً للدخول بحساب الإدارة.
            </p>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-500/20 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              تسجيل الخروج من حساب الطالب
            </button>
          </div>
        )}

        {error && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-3 text-sm font-semibold">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={loading || !authReady}
          onClick={handleGoogleLogin}
          className="w-full min-h-[54px] px-6 py-3.5 rounded-full bg-[#141416] hover:bg-[#26262B] dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-[#141416] font-extrabold text-sm sm:text-base flex items-center justify-center gap-3 shadow-sm transition-colors disabled:opacity-50"
        >
          <span className="w-7 h-7 rounded-full bg-white flex items-center justify-center shrink-0">
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          </span>
          <span>{loading ? 'جاري التحقق عبر Google...' : 'تسجيل الدخول بحساب Google'}</span>
        </button>

        <div className="pt-4 border-t border-black/[0.07] dark:border-white/[0.08] text-center">
          <p className="text-xs text-[#6E6E77] dark:text-[#8E95A5]">
            الدخول محمي بقائمة صلاحيات معتمدة من مسؤول المنصة.
          </p>
        </div>
      </div>
    </div>
  );
}
