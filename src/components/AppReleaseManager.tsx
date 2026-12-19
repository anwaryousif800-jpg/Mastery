import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { fetchAndroidRelease, saveAndroidRelease } from '../lib/firestoreService';
import { Download, AlertCircle, CheckCircle2, Smartphone } from 'lucide-react';

export function AppReleaseManager() {
  const { teacherProfile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [form, setForm] = useState({
    latestVersionCode: 2,
    latestVersionName: '1.1.0',
    apkDownloadUrl: '',
    releaseNotes: '',
    forceUpdate: false,
  });

  useEffect(() => {
    fetchAndroidRelease()
      .then((rel) => {
        if (rel) {
          setForm({
            latestVersionCode: rel.latestVersionCode,
            latestVersionName: rel.latestVersionName,
            apkDownloadUrl: rel.apkDownloadUrl,
            releaseNotes: rel.releaseNotes,
            forceUpdate: rel.forceUpdate,
          });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    setError('');
    setSuccess('');

    if (!form.apkDownloadUrl.trim().startsWith('https://')) {
      setError('يجب أن يبدأ رابط ملف الـ APK بـ https:// لضمان تنزيل آمن.');
      return;
    }

    setSaving(true);
    try {
      await saveAndroidRelease({
        ...form,
        updatedByUid: teacherProfile.uid,
      });
      setSuccess('تم نشر بيانات التحديث بنجاح. سيصل إشعار التحديث تلقائياً لهواتف الطلاب.');
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر حفظ بيانات التحديث.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
      <div className="flex items-center gap-3.5 border-b border-slate-200/70 dark:border-white/[0.10] pb-4">
        <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-500/25 flex items-center justify-center text-sky-500 shrink-0">
          <Smartphone className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            نشر تحديث تطبيق أندرويد (APK)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            عند رفع رقم الإصدار وتحديد رابط التحميل، يظهر للطلاب إشعار تلقائي لتحديث التطبيق دون حذفه.
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="bg-teal-500/10 border border-teal-500/25 text-teal-700 dark:text-teal-300 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
            رقم الإصدار البرمجي (versionCode)
          </label>
          <input
            type="number"
            required
            min={1}
            value={form.latestVersionCode}
            onChange={(e) =>
              setForm({ ...form, latestVersionCode: Math.max(1, parseInt(e.target.value, 10) || 1) })
            }
            className="glass-input px-4 py-3 rounded-xl text-sm font-mono tabular-nums"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
            اسم الإصدار الظاهر (versionName)
          </label>
          <input
            required
            placeholder="مثال: 1.2.0"
            value={form.latestVersionName}
            onChange={(e) => setForm({ ...form, latestVersionName: e.target.value })}
            className="glass-input px-4 py-3 rounded-xl text-sm font-mono"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
          رابط تحميل ملف APK المباشر (HTTPS)
        </label>
        <input
          type="url"
          required
          placeholder="https://example.com/releases/itqan-1.2.0.apk"
          value={form.apkDownloadUrl}
          onChange={(e) => setForm({ ...form, apkDownloadUrl: e.target.value })}
          className="glass-input px-4 py-3 rounded-xl text-sm font-mono"
        />
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
          ملاحظات التحديث للطلاب
        </label>
        <textarea
          rows={3}
          maxLength={1000}
          placeholder="تحسينات في الأداء وإشعارات الاختبارات..."
          value={form.releaseNotes}
          onChange={(e) => setForm({ ...form, releaseNotes: e.target.value })}
          className="glass-input px-4 py-3 rounded-xl text-sm"
        />
      </div>

      <label className="glass-surface rounded-2xl p-4 flex items-center justify-between gap-4 cursor-pointer">
        <div>
          <p className="font-bold text-sm text-slate-900 dark:text-white">تحديث إلزامي قبل دخول الاختبار</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            يُنبّه الطالب بضرورة تثبيت أحدث نسخة قبل بدء الامتحان.
          </p>
        </div>
        <input
          type="checkbox"
          checked={form.forceUpdate}
          onChange={(e) => setForm({ ...form, forceUpdate: e.target.checked })}
          className="w-5 h-5 accent-sky-600 rounded"
        />
      </label>

      <div className="glass-surface rounded-2xl p-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        لتجنّب رسالة <strong>«التطبيق غير مثبت»</strong> عند تحديث الطلاب، يجب توقيع كل إصدار APK جديد بنفس ملف التوقيع (keystore) ورفع رقم <span className="font-mono">versionCode</span> أعلى من النسخة السابقة.
      </div>

      <button
        type="submit"
        disabled={saving}
        className="w-full py-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
      >
        <Download className="w-4 h-4" />
        {saving ? 'جاري النشر...' : 'نشر إشعار التحديث'}
      </button>
    </form>
  );
}
