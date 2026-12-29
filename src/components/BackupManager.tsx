import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  COLLECTION_LABELS,
  createFullBackup,
  downloadBackupJson,
  fetchDatabaseCountsSummary,
  getLastBackupMeta,
  LastBackupMeta,
  restoreBackupData,
  RestoreReport,
} from '../lib/backupService';
import {
  BackupCollections,
  BackupPayload,
  COLLECTION_KEYS,
  validateBackupPayload,
} from '../lib/backupValidation';
import { formatArabicDateTime } from '../lib/utils';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';

export function BackupManager() {
  const { teacherProfile } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [counts, setCounts] = useState<Record<keyof BackupCollections, number> | null>(null);
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [lastBackup, setLastBackup] = useState<LastBackupMeta | null>(() => getLastBackupMeta());

  const [exporting, setExporting] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [progressPercent, setProgressPercent] = useState(0);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [selectedFileName, setSelectedFileName] = useState('');
  const [parsedPayload, setParsedPayload] = useState<BackupPayload | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [restoreMode, setRestoreMode] = useState<'missing_only' | 'merge_update'>('missing_only');
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreReport, setRestoreReport] = useState<RestoreReport | null>(null);

  useEffect(() => {
    loadCounts();
  }, []);

  async function loadCounts() {
    setLoadingCounts(true);
    setError('');
    try {
      const summary = await fetchDatabaseCountsSummary();
      setCounts(summary);
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر قراءة ملخص قاعدة البيانات.');
    } finally {
      setLoadingCounts(false);
    }
  }

  async function handleExportBackup() {
    if (!teacherProfile) return;
    setError('');
    setSuccess('');
    setExporting(true);
    setProgressPercent(5);
    setProgressLabel('جاري بدء إنشاء النسخة الاحتياطية...');
    try {
      const payload = await createFullBackup(teacherProfile.email, (label, pct) => {
        setProgressLabel(label);
        setProgressPercent(pct);
      });
      const saved = await downloadBackupJson(payload);
      setLastBackup(getLastBackupMeta());
      const total = COLLECTION_KEYS.reduce((sum, key) => sum + (payload.counts[key] || 0), 0);
      setSuccess(`${saved.message} (إجمالي ${total} سجل).`);
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر إنشاء النسخة الاحتياطية.');
    } finally {
      setExporting(false);
      setProgressLabel('');
      setProgressPercent(0);
    }
  }

  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setRestoreReport(null);
    setConfirmingRestore(false);
    setError('');
    setSuccess('');
    setValidationErrors([]);
    setValidationWarnings([]);
    setParsedPayload(null);

    if (!file) {
      setSelectedFileName('');
      return;
    }

    setSelectedFileName(file.name);
    if (file.size > 25 * 1024 * 1024) {
      setValidationErrors(['حجم الملف أكبر من الحد المسموح (25 ميجابايت).']);
      return;
    }

    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const check = validateBackupPayload(raw);
      setValidationWarnings(check.warnings);
      if (!check.valid || !check.payload) {
        setValidationErrors(check.errors);
        return;
      }
      setParsedPayload(check.payload);
    } catch {
      setValidationErrors(['تعذر قراءة الملف. تأكد أنه ملف نسخة احتياطية JSON سليم.']);
    }
  }

  async function runRestore(dryRun: boolean) {
    if (!parsedPayload || !teacherProfile) return;
    setError('');
    setSuccess('');
    setConfirmingRestore(false);
    setRestoring(true);
    setProgressPercent(5);
    setProgressLabel(dryRun ? 'جاري فحص النسخة الاحتياطية بدون تعديل...' : 'جاري استعادة البيانات...');
    try {
      const report = await restoreBackupData(parsedPayload, {
        mode: restoreMode,
        dryRun,
        adminUid: teacherProfile.uid,
        adminEmail: teacherProfile.email,
        onProgress: (label, pct) => {
          setProgressLabel(label);
          setProgressPercent(pct);
        },
      });
      setRestoreReport(report);
      if (!dryRun) {
        setSuccess(
          `اكتملت الاستعادة: أُضيف ${report.totalCreated}، حُدّث ${report.totalUpdated}، تم تخطّي ${report.totalSkipped}.`
        );
        await loadCounts();
      } else {
        setSuccess(
          `نجح الفحص التجريبي بدون تعديل البيانات: سيتم إضافة ${report.totalCreated} وتحديث ${report.totalUpdated} وتخطّي ${report.totalSkipped}.`
        );
      }
    } catch (err: unknown) {
      setError((err as Error)?.message || 'حدث خطأ أثناء تنفيذ عملية الاستعادة.');
    } finally {
      setRestoring(false);
      setProgressLabel('');
      setProgressPercent(0);
    }
  }

  const summaryTiles: { key: keyof BackupCollections; label: string }[] = [
    { key: 'students', label: 'الطلاب' },
    { key: 'quizzes', label: 'الاختبارات' },
    { key: 'question_bank', label: 'بنك الأسئلة' },
    { key: 'submissions', label: 'محاولات الطلاب' },
    { key: 'approved_teachers', label: 'المعلمون المصرح لهم' },
    { key: 'notifications', label: 'الإشعارات' },
  ];

  const isBusy = exporting || restoring;

  return (
    <div className="space-y-6">
      {/* Header & Export Card */}
      <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-black/[0.06] dark:border-white/[0.10] pb-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#E85D3F]/15 dark:bg-[#B8F25A]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#5B5B63] dark:text-[#B8F25A] shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                النسخ الاحتياطي والاستعادة
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تحميل نسخة كاملة من بيانات المنصة بصيغة JSON، وفحص أو استعادة أي نسخة سابقة بأمان.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadCounts}
            disabled={loadingCounts || isBusy}
            className="glass-surface px-3.5 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:border-[#E85D3F]/40 flex items-center gap-1.5 self-start sm:self-auto disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCounts ? 'animate-spin' : ''}`} />
            تحديث الأرقام
          </button>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 border border-[#E85D3F]/25 dark:border-[#B8F25A]/25 text-[#141416] dark:text-[#B8F25A] p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{success}</span>
          </div>
        )}

        {/* Live Counts */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {summaryTiles.map((tile) => (
            <div key={tile.key} className="glass-surface rounded-2xl p-3.5 text-center">
              <p className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                {loadingCounts ? '—' : (counts?.[tile.key] ?? 0)}
              </p>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                {tile.label}
              </p>
            </div>
          ))}
        </div>

        {/* Last Backup Info */}
        <div className="glass-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-[#E85D3F] shrink-0" />
            {lastBackup ? (
              <span>
                آخر نسخة تم تنزيلها:{' '}
                <strong className="text-slate-900 dark:text-white">
                  {formatArabicDateTime(lastBackup.exportedAt)}
                </strong>{' '}
                ({lastBackup.totalDocs} سجل)
              </span>
            ) : (
              <span>لم يتم تحميل نسخة احتياطية من هذا الجهاز بعد. يُنصح بأخذ نسخة دورية قبل الاختبارات المهمة.</span>
            )}
          </div>
        </div>

        {isBusy && (
          <div className="glass-surface rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
              <span>{progressLabel || 'جاري التنفيذ...'}</span>
              <span className="tabular-nums">{progressPercent}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#ECEAE3] dark:bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#141416] dark:bg-[#B8F25A] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleExportBackup}
          disabled={isBusy}
          className="w-full py-3.5 rounded-xl bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:bg-[#26262B] dark:hover:bg-[#a6e047] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          {exporting ? 'جاري تجهيز النسخة...' : 'إنشاء وتحميل نسخة احتياطية كاملة (JSON)'}
        </button>
      </div>

      {/* Restore & Dry-Run Card */}
      <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3.5 border-b border-black/[0.06] dark:border-white/[0.10] pb-4">
          <div className="w-11 h-11 rounded-2xl bg-[#E85D3F]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#E85D3F] shrink-0">
            <Upload className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
              فحص واستعادة نسخة احتياطية
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ارفع ملف JSON للتحقق من سلامته وإجراء «تجربة استعادة» قبل تطبيق أي تغيير على قاعدة البيانات.
            </p>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleFileSelected}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isBusy}
          className="w-full glass-surface hover:border-[#E85D3F]/50 rounded-2xl p-6 border-2 border-dashed border-black/[0.12] dark:border-white/[0.15] flex flex-col items-center gap-2 text-center transition-colors disabled:opacity-50"
        >
          <FileJson className="w-8 h-8 text-[#E85D3F]" />
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            {selectedFileName || 'اضغط لاختيار ملف النسخة الاحتياطية (.json)'}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            يتم فحص الملف محلياً على جهازك قبل أي عملية كتابة
          </span>
        </button>

        {validationErrors.length > 0 && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl space-y-1.5 text-xs font-semibold">
            <p className="font-extrabold">تعذر اعتماد ملف النسخة الاحتياطية:</p>
            {validationErrors.map((err, i) => (
              <p key={i}>• {err}</p>
            ))}
          </div>
        )}

        {validationWarnings.length > 0 && parsedPayload && (
          <div className="bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 p-4 rounded-2xl space-y-1 text-xs font-semibold">
            <p className="font-extrabold">ملاحظات فحص الملف:</p>
            {validationWarnings.map((w, i) => (
              <p key={i}>• {w}</p>
            ))}
          </div>
        )}

        {parsedPayload && (
          <div className="space-y-4">
            <div className="glass-surface rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>
                  تاريخ النسخة:{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {formatArabicDateTime(parsedPayload.exportedAt)}
                  </strong>
                </span>
                <span>
                  بواسطة:{' '}
                  <strong className="font-mono text-slate-900 dark:text-white">
                    {parsedPayload.exportedByEmail}
                  </strong>
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                {COLLECTION_KEYS.filter((k) => parsedPayload.counts[k] > 0).map((key) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-xl bg-[#ECEAE3]/70 dark:bg-white/[0.04]"
                  >
                    <span className="text-slate-600 dark:text-slate-300 truncate">
                      {COLLECTION_LABELS[key]}
                    </span>
                    <span className="font-extrabold text-slate-900 dark:text-white tabular-nums">
                      {parsedPayload.counts[key]}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="glass-surface rounded-2xl p-4 flex items-start gap-3 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'missing_only'}
                  onChange={() => setRestoreMode('missing_only')}
                  className="mt-1 accent-[#E85D3F]"
                />
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    إضافة السجلات المفقودة فقط
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    الخيار الأكثر أماناً؛ يعيد المحذوف دون المساس بالبيانات الحالية.
                  </p>
                </div>
              </label>
              <label className="glass-surface rounded-2xl p-4 flex items-start gap-3 cursor-pointer">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'merge_update'}
                  onChange={() => setRestoreMode('merge_update')}
                  className="mt-1 accent-[#E85D3F]"
                />
                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    إضافة المفقود وتحديث المطابق
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    يعيد السجلات المفقودة ويحدّث الحقول المسموح بها في السجلات الموجودة.
                  </p>
                </div>
              </label>
            </div>

            {!confirmingRestore ? (
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => runRestore(true)}
                  disabled={isBusy}
                  className="flex-1 py-3 rounded-xl glass-surface border border-[#E85D3F]/40 text-[#C9462B] dark:text-[#FF8A6E] hover:bg-[#E85D3F]/10 font-bold text-sm transition-colors disabled:opacity-50"
                >
                  تجربة استعادة (فحص آمن بدون تعديل)
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingRestore(true)}
                  disabled={isBusy}
                  className="flex-1 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white font-bold text-sm transition-colors disabled:opacity-50"
                >
                  تنفيذ الاستعادة الفعلية
                </button>
              </div>
            ) : (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 space-y-3">
                <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                  تأكيد الاستعادة:{' '}
                  {restoreMode === 'missing_only'
                    ? 'سيتم إضافة السجلات المفقودة فقط دون تعديل أي سجل حالي.'
                    : 'سيتم إضافة السجلات المفقودة وتحديث السجلات المطابقة بقيم ملف النسخة.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => runRestore(false)}
                    disabled={isBusy}
                    className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs transition-colors"
                  >
                    نعم، ابدأ الاستعادة الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingRestore(false)}
                    disabled={isBusy}
                    className="px-4 py-2.5 rounded-xl glass-surface text-slate-700 dark:text-slate-200 font-bold text-xs"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {restoreReport && (
          <div className="glass-surface rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.08] pb-3">
              <h4 className="font-extrabold text-sm text-slate-900 dark:text-white">
                {restoreReport.dryRun ? 'تقرير الفحص التجريبي (لم يُعدَّل أي سجل)' : 'تقرير تنفيذ الاستعادة'}
              </h4>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {formatArabicDateTime(restoreReport.executedAt)}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="rounded-xl bg-[#E85D3F]/10 dark:bg-[#B8F25A]/10 p-2.5">
                <p className="text-lg font-extrabold text-[#5B5B63] dark:text-[#B8F25A] tabular-nums">
                  {restoreReport.totalCreated}
                </p>
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">إضافة</p>
              </div>
              <div className="rounded-xl bg-[#E85D3F]/10 p-2.5">
                <p className="text-lg font-extrabold text-[#D44C2F] dark:text-[#FF7A5C] tabular-nums">
                  {restoreReport.totalUpdated}
                </p>
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">تحديث</p>
              </div>
              <div className="rounded-xl bg-[#ECEAE3] dark:bg-white/[0.06] p-2.5">
                <p className="text-lg font-extrabold text-slate-700 dark:text-slate-200 tabular-nums">
                  {restoreReport.totalSkipped}
                </p>
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">تخطّي</p>
              </div>
              <div className="rounded-xl bg-red-500/10 p-2.5">
                <p className="text-lg font-extrabold text-red-600 dark:text-red-400 tabular-nums">
                  {restoreReport.totalFailed}
                </p>
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">تعذّر</p>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              {restoreReport.stats
                .filter((s) => s.total > 0)
                .map((s) => (
                  <div
                    key={s.key}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#ECEAE3]/60 dark:bg-white/[0.03]"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100">{s.label}</span>
                    <div className="flex items-center gap-3 text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                      <span>+{s.created}</span>
                      <span>↻{s.updated}</span>
                      <span>⏭{s.skipped}</span>
                      {s.failed > 0 && <span className="text-red-500">✕{s.failed}</span>}
                    </div>
                  </div>
                ))}
            </div>

            <div className="space-y-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
              {restoreReport.notes.map((n, i) => (
                <p key={i}>• {n}</p>
              ))}
            </div>
          </div>
        )}

        <div className="glass-surface rounded-2xl p-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          احتفظ بملفات النسخ الاحتياطي في مكان آمن خاص بك لأنها تحتوي على بيانات الطلاب والنتائج. ولا تظهر هذه الصفحة إلا للمسؤولين (أدمن).
        </div>
      </div>
    </div>
  );
}
