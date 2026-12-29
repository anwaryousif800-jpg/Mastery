import React, { useEffect } from 'react';
import { ShieldCheck, X } from 'lucide-react';

interface CopyrightModalProps {
  open: boolean;
  onClose: () => void;
}

export function CopyrightModal({ open, onClose }: CopyrightModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const year = Math.max(2026, new Date().getFullYear());

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="copyright-modal-title"
      onClick={onClose}
    >
      <div
        className="glass-panel w-full max-w-lg rounded-3xl p-6 sm:p-7 space-y-5 shadow-2xl border border-black/[0.07] dark:border-white/[0.12] bg-white/95 dark:bg-[#0B1120]/95"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#E85D3F]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#D44C2F] dark:text-[#FF7A5C] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="copyright-modal-title"
                className="text-lg font-extrabold text-slate-900 dark:text-white"
              >
                الحقوق والملكية الفكرية
              </h2>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                منصة إتقان — شركة <span dir="ltr">JoTech</span> · م. يوسف أنور فتحي
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-xl glass-surface flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
          <div className="rounded-2xl bg-[#ECEAE3]/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] px-4 py-3 text-center">
            <p className="font-extrabold text-slate-900 dark:text-white" dir="ltr">
              © {year} JoTech · Eng. Youssef Anwar Fathy
            </p>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mt-1">
              جميع الحقوق محفوظة لشركة JoTech — لصاحبها م. يوسف أنور فتحي
            </p>
          </div>

          <p>
            تُعدّ منصة <strong>إتقان</strong> — بما تشمله من شيفرة برمجية وتصميم واجهات وتجربة مستخدم وهوية ومحتوى تقني — ملكية فكرية حصرية لشركة{' '}
            <strong dir="ltr">JoTech</strong> لصاحبها ومؤسسها <strong>م. يوسف أنور فتحي</strong>.
          </p>

          <p>
            يُحظر نسخ أو إعادة نشر أو تعديل أو بيع أو استغلال أي جزء من النظام أو إجراء هندسة عكسية له دون إذن كتابي مسبق من إدارة{' '}
            <strong dir="ltr">JoTech</strong>.
          </p>

          <p className="text-xs text-slate-500 dark:text-slate-400 border-t border-black/[0.06] dark:border-white/[0.08] pt-3">
            تخضع حماية حقوق المؤلف لاتفاقية برن الدولية وقانون حماية الملكية الفكرية المصري رقم 82 لسنة 2002، وتحتفظ مكتبات الطرف الثالث مفتوحة المصدر بتراخيصها الأصلية.
          </p>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white text-sm font-bold transition-colors"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
