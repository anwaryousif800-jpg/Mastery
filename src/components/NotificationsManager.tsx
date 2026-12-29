import React, { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { APP_CHANNEL, IS_BETA, setChannelStorageItem } from '../lib/channel';
import { resolveApiUrl } from '../lib/api';
import { auth } from '../lib/firebase';
import {
  createAppNotification,
  deleteAppNotification,
  fetchInboxNotificationsForTeacher,
  fetchNotificationsForTeacher,
  fetchStudentsForTeacher,
} from '../lib/firestoreService';
import {
  seedBackgroundSeenNotificationIds,
  triggerBackgroundNotificationCheckNow,
} from '../lib/capacitorBridge';
import { AppNotification, StudentAccount } from '../types';
import { formatArabicDateTime } from '../lib/utils';
import {
  Bell,
  Send,
  Trash2,
  Users,
  AlertCircle,
  CheckCircle2,
  Globe,
  GraduationCap,
  Inbox,
  Megaphone,
  Sliders,
} from 'lucide-react';
import { AdminAnnouncementsPanel } from './AdminAnnouncementsPanel';
import { NotificationStudio } from './NotificationStudio';

export const TEACHER_SEEN_NOTIFS_KEY = 'itqan_teacher_seen_notifications';

export function NotificationsManager() {
  const { teacherProfile, isRootAdmin } = useAuth();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [inbox, setInbox] = useState<AppNotification[]>([]);
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [subject, setSubject] = useState('');
  const [priority, setPriority] = useState<'normal' | 'important' | 'urgent'>('normal');
  const [targetType, setTargetType] = useState<AppNotification['targetType']>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [fcmConfigured, setFcmConfigured] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<'broadcast' | 'students' | 'studio'>(
    isRootAdmin ? 'broadcast' : 'students'
  );

  useEffect(() => {
    if (teacherProfile) {
      loadData();
    }
  }, [teacherProfile]);

  useEffect(() => {
    let cancelled = false;
    resolveApiUrl('/api/notifications/send')
      .then((url) => fetch(url, { method: 'GET', cache: 'no-store' }))
      .then(async (resp) => {
        if (!resp.ok) return null;
        const ct = resp.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return null;
        return (await resp.json()) as { production?: boolean; beta?: boolean; fcmConfigured?: boolean };
      })
      .then((data) => {
        if (cancelled || !data) return;
        setFcmConfigured(Boolean(IS_BETA ? data.beta : data.production));
      })
      .catch(() => {
        if (!cancelled) setFcmConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadData(skipSeedInbox = false) {
    if (!teacherProfile) return;
    setLoading(true);
    try {
      // Sent notifications & students are strictly isolated to the current teacher.
      // Inbox fetches only Root Admin global broadcasts targeting teachers/everyone.
      const [notifList, studentList, inboxList] = await Promise.all([
        fetchNotificationsForTeacher(teacherProfile.uid),
        fetchStudentsForTeacher(teacherProfile.uid, false),
        fetchInboxNotificationsForTeacher().catch(() => [] as AppNotification[]),
      ]);
      setNotifications(notifList);
      setStudents(studentList);
      setInbox(inboxList);

      if (!skipSeedInbox) {
        const inboxIds = inboxList.map((n) => n.id);
        try {
          setChannelStorageItem(
            `${TEACHER_SEEN_NOTIFS_KEY}_${teacherProfile.uid}`,
            JSON.stringify(inboxIds)
          );
        } catch {
          // Ignore storage quota errors
        }
        seedBackgroundSeenNotificationIds(teacherProfile.uid, inboxIds, true).catch(() => {});
      }
    } finally {
      setLoading(false);
    }
  }

  function formatAudienceLabel(n: AppNotification): string {
    switch (n.targetType) {
      case 'global_all':
        return 'إلى جميع مستخدمي التطبيق (الطلاب والمعلمين)';
      case 'global_teachers':
        return 'إلى جميع المعلمين';
      case 'global_students':
        return 'إلى جميع طلاب المنصة';
      case 'selected':
        return `إلى ${n.targetStudentIds.length} طالب محدد`;
      default:
        return 'إلى جميع طلابك';
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!teacherProfile) return;
    setError('');
    setSuccess('');

    if (!title.trim() || !body.trim()) {
      setError('يرجى إدخال عنوان الإشعار ونص الرسالة.');
      return;
    }

    const isGlobal =
      targetType === 'global_all' ||
      targetType === 'global_teachers' ||
      targetType === 'global_students';

    if (isGlobal && !isRootAdmin) {
      setError('إرسال الإشعارات العامة لجميع مستخدمي التطبيق متاح للمسؤول الرئيسي فقط.');
      return;
    }

    if (targetType === 'selected' && selectedIds.length === 0) {
      setError('يرجى اختيار طالب واحد على الأقل لإرسال الإشعار إليه.');
      return;
    }

    setSending(true);
    try {
      await createAppNotification({
        teacherId: teacherProfile.uid,
        senderName: teacherProfile.name,
        senderRole: teacherProfile.role,
        title,
        body,
        subject: subject || undefined,
        priority,
        targetType,
        targetStudentIds: targetType === 'selected' ? selectedIds : [],
      });

      let pushResult: { pushed?: boolean; configured?: boolean; message?: string; error?: string } | null = null;
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          const pushUrl = await resolveApiUrl('/api/notifications/send');
          const resp = await fetch(pushUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              channel: APP_CHANNEL,
              title: title.trim(),
              body: body.trim(),
              priority,
              targetType,
              targetStudentIds: targetType === 'selected' ? selectedIds : [],
            }),
          });
          const ct = resp.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            pushResult = (await resp.json()) as {
              pushed?: boolean;
              configured?: boolean;
              message?: string;
              error?: string;
            };
          }
        }
      } catch {
        pushResult = null;
      }

      const sentTarget = targetType;
      const sentCount = selectedIds.length;

      setTitle('');
      setBody('');
      setSubject('');
      setPriority('normal');
      setTargetType('all');
      setSelectedIds([]);

      const pushNote =
        pushResult?.pushed === true
          ? ` وتم إرساله فوراً عبر إشعارات النظام إلى تطبيق ${IS_BETA ? 'إتقان بروفا' : 'إتقان'} (يصل للهاتف حتى والتطبيق مقفول).`
          : pushResult?.configured === false
            ? ' (تنبيه: مفتاح FIREBASE_SERVICE_ACCOUNT_JSON غير مضاف في Vercel بعد، فسيصل فقط عبر خدمة الخلفية عند تشغيلها).'
            : pushResult?.error
              ? ` (تم الحفظ في السجل داخل التطبيق. سبب عدم وصول FCM: ${pushResult.error})`
              : ' (تم الحفظ في السجل، وللوصول الفوري والتطبيق مغلق تأكد من ضبط FIREBASE_SERVICE_ACCOUNT_JSON في Vercel ونشر آخر نسخة).';

      if (sentTarget === 'global_all') {
        setSuccess(`تم إرسال الإشعار العام إلى جميع مستخدمي التطبيق.${pushNote}`);
      } else if (sentTarget === 'global_teachers') {
        setSuccess(`تم إرسال الإشعار إلى جميع المعلمين.${pushNote}`);
      } else if (sentTarget === 'global_students') {
        setSuccess(`تم إرسال الإشعار إلى جميع طلاب المنصة.${pushNote}`);
      } else if (students.length === 0) {
        setSuccess('تم حفظ الإشعار في السجل، لكن لا يوجد طلاب مسجلون في قائمتك حالياً لاستلامه.');
      } else if (sentTarget === 'all') {
        setSuccess(`تم إرسال الإشعار إلى جميع طلابك (${students.length}).${pushNote}`);
      } else {
        setSuccess(`تم إرسال الإشعار إلى (${sentCount}) طالب محدد.${pushNote}`);
      }

      if (pushResult && typeof pushResult.configured === 'boolean') {
        setFcmConfigured(pushResult.configured);
      }

      if (isGlobal) {
        triggerBackgroundNotificationCheckNow().catch(() => {});
      }

      await loadData(isGlobal);
    } catch (err: unknown) {
      setError((err as Error)?.message || 'تعذر إرسال الإشعار.');
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('هل تريد حذف هذا الإشعار؟')) return;
    await deleteAppNotification(id);
    await loadData();
  }

  const subjects = Array.from(
    new Set(students.map((s) => s.subjectTag).filter(Boolean) as string[])
  ).sort();

  const isGlobalSelected =
    targetType === 'global_all' ||
    targetType === 'global_teachers' ||
    targetType === 'global_students';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {isRootAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('broadcast')}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeTab === 'broadcast'
                ? 'bg-indigo-600 text-white'
                : 'glass-surface text-slate-600 dark:text-slate-300 hover:border-indigo-500/40'
            }`}
          >
            <Megaphone className="w-4 h-4" />
            البث العام والإعلانات (FCM)
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('students')}
          className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
            activeTab === 'students'
              ? 'bg-[#E85D3F] text-white'
              : 'glass-surface text-slate-600 dark:text-slate-300 hover:border-[#E85D3F]/40'
          }`}
        >
          <Bell className="w-4 h-4" />
          إشعارات الطلاب
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('studio')}
          className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
            activeTab === 'studio'
              ? 'bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E]'
              : 'glass-surface text-slate-600 dark:text-slate-300 hover:border-[#E85D3F]/40'
          }`}
        >
          <Sliders className="w-4 h-4" />
          استوديو النغمات والحركات
        </button>
      </div>

      {activeTab === 'studio' && <NotificationStudio />}
      {activeTab === 'broadcast' && isRootAdmin && <AdminAnnouncementsPanel />}
      {activeTab === 'students' && (
        <>
      <form onSubmit={handleSend} className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3 border-b border-black/[0.06] dark:border-white/[0.10] pb-4">
          <div className="w-11 h-11 rounded-2xl bg-[#E85D3F]/15 border border-[#E85D3F]/25 flex items-center justify-center text-[#E85D3F] shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              {isRootAdmin ? 'إرسال إشعار عام أو لطلابك' : 'إرسال إشعار لطلابك'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isRootAdmin
                ? 'بصفتك المسؤول الرئيسي، يمكنك إرسال الإشعارات الفورية لجميع المستخدمين (الطلاب والمعلمين) أو لطلابك فقط.'
                : 'يصل الإشعار فورياً كإشعار نظام على هواتف طلابك المسجلين حتى والتطبيق مقفول.'}
            </p>
          </div>
        </div>

        {isRootAdmin && fcmConfigured === false && (
          <div className="bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 p-3.5 rounded-xl flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              الإرسال الفوري للهواتف المقفولة (FCM) يحتاج إضافة متغير{' '}
              <span dir="ltr" className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span>{' '}
              في إعدادات Vercel (مع ملف <span dir="ltr" className="font-mono">google-services.json</span> في GitHub Secrets عند بناء APK)؛ بدونه ستصل الإشعارات فقط عند تشغيل خدمة الخلفية.
            </span>
          </div>
        )}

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

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">عنوان الإشعار</label>
            <input
              required
              maxLength={160}
              placeholder="مثلاً: موعد اختبار العلوم غداً"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="glass-input px-4 py-3 rounded-xl text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">المادة (اختياري)</label>
              <input
                list="notif-subjects"
                placeholder="عام / رياضيات..."
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="glass-input px-3 py-3 rounded-xl text-sm"
              />
              <datalist id="notif-subjects">
                {subjects.map((sub) => (
                  <option key={sub} value={sub} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">الأهمية</label>
              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as 'normal' | 'important' | 'urgent')
                }
                className="glass-input px-3 py-3 rounded-xl text-sm font-bold"
              >
                <option value="normal">عادي</option>
                <option value="important">مهم</option>
                <option value="urgent">عاجل</option>
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">نص الإشعار</label>
          <textarea
            required
            rows={4}
            maxLength={1500}
            placeholder={
              isGlobalSelected
                ? 'اكتب الرسالة العامة التي ستصل للمستهدفين داخل وخارج التطبيق...'
                : 'اكتب الرسالة التي ستظهر لطلابك...'
            }
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="glass-input px-4 py-3 rounded-xl text-sm"
          />
        </div>

        <div className="space-y-3">
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">
            {isGlobalSelected ? 'نطاق الإشعار العام' : `المستلمون (${students.length} طالب مسجل معك)`}
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTargetType('all')}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                targetType === 'all'
                  ? 'bg-[#E85D3F] text-white'
                  : 'glass-surface text-slate-600 dark:text-slate-300'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              جميع طلابي
            </button>
            <button
              type="button"
              onClick={() => setTargetType('selected')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                targetType === 'selected'
                  ? 'bg-[#E85D3F] text-white'
                  : 'glass-surface text-slate-600 dark:text-slate-300'
              }`}
            >
              طلاب محددون ({selectedIds.length})
            </button>

            {isRootAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setTargetType('global_all')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                    targetType === 'global_all'
                      ? 'bg-indigo-600 text-white'
                      : 'glass-surface text-indigo-600 dark:text-indigo-300 border border-indigo-500/25'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  جميع مستخدمي التطبيق (الطلاب والمعلمين)
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('global_teachers')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                    targetType === 'global_teachers'
                      ? 'bg-[#141416] text-white dark:bg-[#B8F25A] dark:text-[#0B0C0E]'
                      : 'glass-surface text-[#5B5B63] dark:text-[#B8F25A] border border-[#E85D3F]/25'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  جميع المعلمين
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('global_students')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                    targetType === 'global_students'
                      ? 'bg-amber-600 text-white'
                      : 'glass-surface text-amber-600 dark:text-amber-300 border border-amber-500/25'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  جميع طلاب المنصة
                </button>
              </>
            )}
          </div>

          {targetType === 'selected' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto pt-2">
              {students.map((st) => (
                <label
                  key={st.id}
                  className="glass-surface rounded-xl p-2.5 flex items-center gap-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(st.id)}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds([...selectedIds, st.id]);
                      else setSelectedIds(selectedIds.filter((id) => id !== st.id));
                    }}
                    className="w-4 h-4 accent-[#E85D3F] rounded"
                  />
                  <span className="text-xs font-bold truncate text-slate-800 dark:text-slate-200">
                    {st.name}
                  </span>
                </label>
              ))}
              {students.length === 0 && (
                <p className="col-span-full text-xs text-slate-400 text-center py-4">
                  لا يوجد طلاب مسجلون في قائمتك بعد.
                </p>
              )}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={sending}
          className="w-full sm:w-auto px-8 py-3 rounded-xl bg-[#E85D3F] hover:bg-[#E85D3F] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {sending ? 'جاري الإرسال...' : 'إرسال الإشعار الآن'}
        </button>
      </form>

      {inbox.length > 0 && (
        <div className="glass-panel rounded-3xl p-6 space-y-4">
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white border-b border-black/[0.06] dark:border-white/[0.10] pb-3 flex items-center gap-2">
            <Inbox className="w-4 h-4 text-indigo-500" />
            إشعارات الإدارة الرئيسية ({inbox.length})
          </h2>
          <div className="space-y-3">
            {inbox.map((n) => (
              <div
                key={n.id}
                className="glass-surface rounded-2xl p-4 space-y-1 border border-indigo-500/20"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">{n.title}</h3>
                  <span
                    className={`text-[11px] font-bold ${
                      n.priority === 'urgent'
                        ? 'text-red-500'
                        : n.priority === 'important'
                          ? 'text-amber-500'
                          : 'text-slate-400'
                    }`}
                  >
                    · {n.priority === 'urgent' ? 'عاجل' : n.priority === 'important' ? 'مهم' : 'عادي'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {n.body}
                </p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  من: {n.senderName} · {formatArabicDateTime(n.createdAt)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="glass-panel rounded-3xl p-6 space-y-4">
        <h2 className="text-base font-extrabold text-slate-900 dark:text-white border-b border-black/[0.06] dark:border-white/[0.10] pb-3">
          سجل الإشعارات المرسلة ({notifications.length})
        </h2>

        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="w-8 h-8 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : notifications.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
            لم ترسل أي إشعارات بعد.
          </p>
        ) : (
          <div className="space-y-3">
            {notifications.map((n) => (
              <div
                key={n.id}
                className="glass-surface rounded-2xl p-4 flex items-start justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">{n.title}</h3>
                    <span
                      className={`text-[11px] font-bold ${
                        n.priority === 'urgent'
                          ? 'text-red-500'
                          : n.priority === 'important'
                            ? 'text-amber-500'
                            : 'text-slate-400'
                      }`}
                    >
                      · {n.priority === 'urgent' ? 'عاجل' : n.priority === 'important' ? 'مهم' : 'عادي'}
                    </span>
                    {n.subject && (
                      <span className="text-[11px] text-[#E85D3F] font-semibold">· {n.subject}</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {n.body}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {formatAudienceLabel(n)} · {formatArabicDateTime(n.createdAt)}
                  </p>
                </div>
                {(isRootAdmin ||
                  (n.targetType !== 'global_all' &&
                    n.targetType !== 'global_teachers' &&
                    n.targetType !== 'global_students')) && (
                  <button
                    type="button"
                    onClick={() => handleDelete(n.id)}
                    className="p-2 rounded-xl text-slate-400 hover:text-red-500 hover:bg-red-500/10 shrink-0"
                    title="حذف الإشعار"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}

