import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import {
  CHANNEL_META,
  IS_BETA,
  colName,
  getChannelStorageItem,
  setChannelStorageItem,
} from '../lib/channel';
import {
  checkStudentQuizAssignment,
  fetchNotificationsForStudent,
  fetchPublishedLessonsForStudent,
  fetchQuizzesForStudent,
  fetchStudentSubmissionsForQuiz,
} from '../lib/firestoreService';
import {
  openExternalDownload,
  requestNotificationPermission,
  scheduleLocalNotification,
  seedBackgroundSeenNotificationIds,
  subscribeNativeAppForeground,
  syncBackgroundNotificationConfig,
} from '../lib/capacitorBridge';
import { activeFirebaseConfig, auth, db } from '../lib/firebase';
import { getApiBaseUrl } from '../lib/api';
import { AvailableAppUpdate, checkLatestAndroidUpdate } from '../lib/appUpdates';
import { AppNotification, EducationalLesson, Quiz } from '../types';
import { formatArabicDateTime, formatDurationArabic } from '../lib/utils';
import {
  LogIn,
  Key,
  User,
  AlertCircle,
  LogOut,
  Clock,
  BookOpen,
  ArrowLeft,
  Bell,
  Download,
  RefreshCw,
  Video,
  Play,
} from 'lucide-react';
import { StudentAiHelper } from './StudentAiHelper';
import { LessonVideoPlayer } from './LessonVideoPlayer';
import { ExternalVideoPlayer } from './ExternalVideoPlayer';
import { getExternalVideoLabel } from '../lib/videoEmbed';

const SEEN_NOTIFS_KEY = 'itqan_seen_notifications';

export function StudentPortal() {
  const {
    authReady,
    role,
    studentProfile,
    teacherProfile,
    signInStudentWithCredentials,
    signOut,
  } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [lessons, setLessons] = useState<EducationalLesson[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [activeLesson, setActiveLesson] = useState<EducationalLesson | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [androidUpdate, setAndroidUpdate] = useState<AvailableAppUpdate | null>(null);
  const [quizId, setQuizId] = useState('');
  const [error, setError] = useState('');
  const [loadingQuizzes, setLoadingQuizzes] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const navigate = useNavigate();

  useEffect(() => {
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (authReady && role === 'student' && studentProfile) {
      const { teacherId, uid: studentUid } = studentProfile;
      loadQuizzes(teacherId);
      loadLessons(teacherId);
      loadNotifications(teacherId, studentUid);
      checkForAppUpdate();

      const notifPath = colName('notifications');
      let refreshTimer: number | null = null;
      const scheduleRefresh = () => {
        if (refreshTimer) window.clearTimeout(refreshTimer);
        refreshTimer = window.setTimeout(() => {
          loadNotifications(teacherId, studentUid);
        }, 250);
      };
      const unsubList = [
        onSnapshot(
          query(collection(db, notifPath), where('targetTeacherKey', '==', `${teacherId}_all`), limit(50)),
          scheduleRefresh,
          () => {}
        ),
        onSnapshot(
          query(collection(db, notifPath), where('targetTeacherKey', '==', 'GLOBAL_ALL'), limit(50)),
          scheduleRefresh,
          () => {}
        ),
        onSnapshot(
          query(collection(db, notifPath), where('targetTeacherKey', '==', 'GLOBAL_STUDENTS'), limit(50)),
          scheduleRefresh,
          () => {}
        ),
        onSnapshot(
          query(collection(db, notifPath), where('targetStudentIds', 'array-contains', studentUid), limit(50)),
          scheduleRefresh,
          () => {}
        ),
      ];

      const unsubscribeFg = subscribeNativeAppForeground(() => {
        loadNotifications(teacherId, studentUid);
      });
      return () => {
        if (refreshTimer) window.clearTimeout(refreshTimer);
        unsubList.forEach((u) => u());
        unsubscribeFg();
      };
    } else {
      setQuizzes([]);
      setLessons([]);
      setActiveLesson(null);
      setNotifications([]);
      setUnreadCount(0);
      setAndroidUpdate(null);
    }
  }, [authReady, role, studentProfile]);

  async function checkForAppUpdate() {
    try {
      const update = await checkLatestAndroidUpdate(false);
      if (update) {
        setAndroidUpdate(update);
        const seenKey = `itqan_notified_apk_v_${update.channel}`;
        const lastNotified = Number(getChannelStorageItem(seenKey) || 0);
        if (update.latestVersionCode > lastNotified) {
          const sent = await scheduleLocalNotification({
            id: 880000 + update.latestVersionCode,
            title: IS_BETA
              ? `تحديث جديد لنسخة البروفا (${update.latestVersionName})`
              : `تحديث جديد لتطبيق إتقان (${update.latestVersionName})`,
            body: update.releaseNotes || 'اضغط لتحميل أحدث إصدار من التطبيق وتثبيتها.',
            extra: { type: 'app_update', downloadUrl: update.apkDownloadUrl },
            channelId: CHANNEL_META.notificationChannelId,
          });
          if (sent) {
            setChannelStorageItem(seenKey, String(update.latestVersionCode));
          }
        }
      } else {
        setAndroidUpdate(null);
      }
    } catch {
      // Ignore update check errors silently so students can still take exams
    }
  }

  async function loadNotifications(teacherId: string, studentUid: string) {
    try {
      const items = await fetchNotificationsForStudent(teacherId, studentUid);
      setNotifications(items);

      // Sync student session to persistent Android background notification service
      const currentUser = auth.currentUser;
      if (currentUser) {
        currentUser
          .getIdToken()
          .then((idToken) => {
            const refreshToken =
              (currentUser as unknown as { refreshToken?: string }).refreshToken || '';
            return syncBackgroundNotificationConfig({
              apiBaseUrl: getApiBaseUrl() || undefined,
              userRole: 'student',
              userUid: studentUid,
              teacherId,
              studentUid,
              firebaseProjectId: activeFirebaseConfig.projectId,
              firebaseDatabaseId: activeFirebaseConfig.firestoreDatabaseId,
              firebaseApiKey: activeFirebaseConfig.apiKey,
              idToken,
              refreshToken,
            });
          })
          .catch(() => {});
      }

      let seenIds: string[] = [];
      try {
        const raw = getChannelStorageItem(`${SEEN_NOTIFS_KEY}_${studentUid}`);
        if (raw) seenIds = JSON.parse(raw);
      } catch {
        seenIds = [];
      }

      const unseen = items.filter((n) => !seenIds.includes(n.id));
      setUnreadCount(unseen.length);

      // Always mark the background service initialized after the student loads their inbox
      // (even when empty), so the very next notification from the teacher triggers a real OS alert.
      seedBackgroundSeenNotificationIds(studentUid, seenIds, true).catch(() => {});

      // Dispatch native Android local notifications for brand new items while app is open
      if (unseen.length > 0) {
        const latest = unseen[0];
        const numericId = Math.abs(
          latest.id.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7)
        );
        const sent = await scheduleLocalNotification({
          id: numericId,
          title: latest.title,
          body: latest.body,
          channelId: CHANNEL_META.notificationChannelId,
        });
        if (sent) {
          seedBackgroundSeenNotificationIds(studentUid, [latest.id], true).catch(() => {});
        }
      }
    } catch {
      // Ignore notification fetch failure gracefully
    }
  }

  function handleOpenNotifications() {
    const next = !showNotifications;
    setShowNotifications(next);
    if (next && studentProfile) {
      requestNotificationPermission().catch(() => {});
      const ids = notifications.map((n) => n.id);
      try {
        setChannelStorageItem(`${SEEN_NOTIFS_KEY}_${studentProfile.uid}`, JSON.stringify(ids));
      } catch {
        // Ignore storage quota issues
      }
      seedBackgroundSeenNotificationIds(studentProfile.uid, ids, true).catch(() => {});
      setUnreadCount(0);
    }
  }

  async function loadQuizzes(teacherId: string) {
    setLoadingQuizzes(true);
    setError('');
    try {
      const data = await fetchQuizzesForStudent(teacherId);
      setQuizzes(data);
    } catch {
      setError('تعذر جلب قائمة الاختبارات المتاحة. يرجى المحاولة مجدداً.');
    } finally {
      setLoadingQuizzes(false);
    }
  }

  async function loadLessons(teacherId: string) {
    setLoadingLessons(true);
    try {
      // Strictly fetch ONLY published lessons owned by this student's teacher
      const data = await fetchPublishedLessonsForStudent(teacherId);
      setLessons(data);
    } catch {
      // Keep quiz access smooth even if lessons query fails temporarily
    } finally {
      setLoadingLessons(false);
    }
  }

  async function handleStudentSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!identifier.trim() || !password) {
      setError('يرجى إدخال اسم المستخدم (أو البريد الإلكتروني) وكلمة المرور.');
      return;
    }

    setSubmitting(true);
    try {
      await signInStudentWithCredentials(identifier.trim(), password);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg = (err as { message?: string })?.message || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setError('اسم المستخدم أو كلمة المرور غير صحيحة.');
      } else if (code === 'auth/operation-not-allowed') {
        setError('مزود تسجيل الدخول بالبريد وكلمة المرور غير مفعل بعد في إعدادات المصادقة.');
      } else {
        setError(msg || 'حدث خطأ أثناء تسجيل الدخول.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartQuiz(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!studentProfile) return;
    if (androidUpdate?.forceUpdate) {
      setError('يرجى تحديث تطبيق إتقان إلى أحدث إصدار قبل بدء الاختبار.');
      return;
    }
    if (!quizId) {
      setError('يرجى اختيار الاختبار المطلوب أولاً.');
      return;
    }

    setSubmitting(true);
    try {
      const selectedQuiz = quizzes.find((q) => q.id === quizId);
      if (!selectedQuiz) {
        setError('الاختبار المحدد غير موجود.');
        return;
      }

      const now = new Date();
      const start = new Date(selectedQuiz.startTime);
      const end = new Date(selectedQuiz.endTime);
      if (now < start) {
        setError('لم يبدأ وقت هذا الاختبار بعد.');
        return;
      }
      if (now > end) {
        setError('انتهى الوقت المحدد لدخول هذا الاختبار.');
        return;
      }

      if (selectedQuiz.isPrivate) {
        const assigned = await checkStudentQuizAssignment(quizId, studentProfile.uid);
        if (!assigned) {
          setError('عذراً، هذا الاختبار خاص ولم يتم إضافتك إليه. يرجى مراجعة معلمك.');
          return;
        }
      }

      const studentSubmissions = await fetchStudentSubmissionsForQuiz(studentProfile.uid, quizId);
      const latestSub = studentSubmissions[0];
      const maxAllowed = selectedQuiz.maxAttempts ?? 1;
      const completedCount = studentSubmissions.filter((s) => s.status === 'completed').length;
      const inProgressSub = studentSubmissions.find((s) => s.status === 'in_progress');
      const extraGrants = studentSubmissions.filter((s) => s.extraChanceGranted).length;

      // Only block if the latest submission itself is disqualified (extra chance/reset reopens entry!)
      if (latestSub?.status === 'disqualified') {
        setError('تم إيقاف محاولتك السابقة. تواصل مع المعلم لمنحك فرصة إضافية.');
        return;
      }

      if (maxAllowed > 0 && completedCount >= maxAllowed + extraGrants && !inProgressSub) {
        setError(`لقد استنفدت جميع المحاولات المسموحة (${maxAllowed}) لهذا الاختبار.`);
        return;
      }

      navigate(`/exam/${quizId}`);
    } catch {
      setError('تعذر التحقق من صلاحية دخول الاختبار.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (role !== 'student' || !studentProfile) {
    return (
      <div className="max-w-md mx-auto py-8 sm:py-14">
        <div className="glass-panel rounded-3xl p-8 sm:p-10 space-y-7">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center mx-auto text-teal-500">
              <LogIn className="w-8 h-8" />
            </div>
            <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white">دخول الطالب</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              أدخل اسم المستخدم (أو البريد الإلكتروني) وكلمة المرور التي أضافها لك المعلم.
            </p>
          </div>

          {role === 'teacher' && teacherProfile && (
            <div className="glass-surface rounded-2xl p-4 space-y-3 text-center">
              <p className="text-xs text-slate-600 dark:text-slate-300">
                أنت مسجل حالياً بحساب المعلم (<span className="font-bold">{teacherProfile.name}</span>). سجل الخروج للدخول بحساب طالب.
              </p>
              <button
                type="button"
                onClick={() => signOut()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-500/25 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                تسجيل الخروج من حساب المعلم
              </button>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-3 text-sm font-semibold">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleStudentSignIn} className="space-y-5">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                <User className="w-4 h-4 text-teal-500" />
                اسم المستخدم أو البريد الإلكتروني
              </label>
              <input
                required
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="مثال: ahmed_101 أو student@itqan.app"
                className="glass-input px-4 py-3.5 rounded-xl text-sm font-semibold"
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                <Key className="w-4 h-4 text-teal-500" />
                كلمة المرور
              </label>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="أدخل كلمة المرور"
                className="glass-input px-4 py-3.5 rounded-xl text-sm font-semibold"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[50px] px-6 py-3.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-base transition-colors disabled:opacity-50"
            >
              {submitting ? 'جاري التحقق...' : 'تسجيل الدخول'}
            </button>
          </form>

          <div className="pt-2 border-t border-slate-200/70 dark:border-white/[0.10]">
            <StudentAiHelper currentError={error} enteredIdentifier={identifier} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto py-6 sm:py-10 space-y-6">
      {/* Automatic Android APK Update Alert */}
      {androidUpdate && (
        <div className="glass-panel rounded-3xl p-5 border border-sky-500/40 bg-sky-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-extrabold text-sky-700 dark:text-sky-300 flex items-center gap-2">
              <Download className="w-4 h-4" />
              يتوفر تحديث جديد للتطبيق ({androidUpdate.latestVersionName})
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {androidUpdate.releaseNotes ||
                `إصدارك الحالي ${androidUpdate.installedVersionName}. ثبّت التحديث الجديد مباشرة دون حذف التطبيق.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openExternalDownload(androidUpdate.apkDownloadUrl)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-4 h-4" />
            تحميل التحديث
          </button>
        </div>
      )}

      {/* Student Identity Summary */}
      <div className="glass-panel rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center text-teal-500 text-xl font-extrabold shrink-0">
            {studentProfile.name.charAt(0)}
          </div>
          <div className="space-y-1">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              مرحباً، {studentProfile.name}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>الكود:</span>
              <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                {studentProfile.code}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">@{studentProfile.username}</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenNotifications}
            className="relative inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl glass-surface text-sky-600 dark:text-sky-400 hover:border-sky-500/40 text-xs font-bold transition-colors"
          >
            <Bell className="w-4 h-4" />
            <span>الإشعارات</span>
            {unreadCount > 0 && (
              <span className="font-mono tabular-nums bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl glass-surface text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-bold transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            خروج
          </button>
        </div>
      </div>

      {/* Student Notifications Drawer */}
      {showNotifications && (
        <div className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/[0.10] pb-3">
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-sky-500" />
              رسائل وإشعارات المعلم ({notifications.length})
            </h2>
            <button
              type="button"
              onClick={() => loadNotifications(studentProfile.teacherId, studentProfile.uid)}
              className="text-xs font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1 hover:underline"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تحديث
            </button>
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
              لا توجد إشعارات من معلمك حالياً.
            </p>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`glass-surface rounded-2xl p-4 space-y-1.5 border ${
                    n.priority === 'urgent'
                      ? 'border-red-500/35'
                      : n.priority === 'important'
                        ? 'border-amber-500/35'
                        : 'border-slate-200/50 dark:border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">{n.title}</h3>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {formatArabicDateTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {n.body}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    من: {n.senderName}
                    {n.subject ? ` · ${n.subject}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quiz Selection Form */}
      <form onSubmit={handleStartQuiz} className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/[0.10] pb-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-sky-500" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">الاختبارات المتاحة</h2>
          </div>
          <button
            type="button"
            onClick={() => loadQuizzes(studentProfile.teacherId)}
            className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline"
          >
            تحديث القائمة
          </button>
        </div>

        {loadingQuizzes ? (
          <div className="flex items-center justify-center py-12">
            <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : quizzes.length === 0 ? (
          <div className="glass-surface rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد اختبارات مضافة من معلمك حالياً.
          </div>
        ) : (
          <div className="space-y-3">
            {quizzes.map((q) => {
              const startMs = new Date(q.startTime).getTime();
              const endMs = new Date(q.endTime).getTime();
              const hasValidWindow = !isNaN(startMs) && !isNaN(endMs);
              const isActive = !hasValidWindow || (nowMs >= startMs && nowMs <= endMs);
              const isUpcoming = hasValidWindow && nowMs < startMs;
              const selected = quizId === q.id;

              return (
                <button
                  key={q.id}
                  type="button"
                  disabled={!isActive}
                  onClick={() => setQuizId(q.id)}
                  className={`w-full text-right p-5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    selected
                      ? 'bg-sky-500/15 border-sky-500 shadow-sm'
                      : isActive
                        ? 'glass-surface hover:border-sky-500/40'
                        : 'glass-surface opacity-55 cursor-not-allowed'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-base text-slate-900 dark:text-white">{q.title}</span>
                      {q.subject && (
                        <span className="text-xs text-sky-600 dark:text-sky-400 font-semibold">
                          · {q.subject}
                        </span>
                      )}
                      {q.isPrivate && (
                        <span className="text-xs text-amber-600 dark:text-amber-400 font-semibold">
                          · اختبار خاص
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {formatDurationArabic(q.durationMinutes)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isActive
                          ? `متاح الآن حتى ${formatArabicDateTime(q.endTime)}`
                          : isUpcoming
                            ? `يبدأ: ${formatArabicDateTime(q.startTime)}`
                            : `أُغلق: ${formatArabicDateTime(q.endTime)}`}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`text-xs font-bold shrink-0 ${
                      isActive
                        ? 'text-teal-600 dark:text-teal-400'
                        : isUpcoming
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {selected ? 'تم الاختيار' : isActive ? 'جاهز للبدء' : isUpcoming ? 'قريباً' : 'مغلق'}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {error && (
          <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-3 text-sm font-semibold">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !quizId}
          className="w-full min-h-[52px] px-6 py-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-base flex items-center justify-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <span>{submitting ? 'جاري التحقق...' : 'بدء الاختبار الآن'}</span>
          <ArrowLeft className="w-4 h-4" />
        </button>
      </form>

      {/* Teacher's Published Arabic Educational Videos */}
      <div className="glass-panel rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/[0.10] pb-4">
          <div className="flex items-center gap-2.5">
            <Video className="w-5 h-5 text-teal-500" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              فيديوهات الشرح من معلمك ({lessons.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => loadLessons(studentProfile.teacherId)}
            className="text-xs font-bold text-teal-600 dark:text-teal-400 hover:underline flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            تحديث
          </button>
        </div>

        {loadingLessons ? (
          <div className="flex items-center justify-center py-8">
            <div className="w-7 h-7 border-4 border-teal-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : lessons.length === 0 ? (
          <div className="glass-surface rounded-2xl p-6 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد فيديوهات شرح منشورة من معلمك حالياً.
          </div>
        ) : (
          <div className="space-y-3">
            {lessons.map((lesson) => (
              <div
                key={lesson.id}
                className="glass-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-slate-200/60 dark:border-white/[0.08]"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white">
                      {lesson.title}
                    </h3>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-700 dark:text-teal-300">
                      {lesson.subject}
                    </span>
                    {(lesson.sourceType === 'youtube' ||
                      lesson.sourceType === 'google_drive') && (
                      <span
                        className={`text-[10.5px] font-extrabold px-2 py-0.5 rounded-full ${
                          lesson.sourceType === 'google_drive'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/15 text-red-600 dark:text-red-300'
                        }`}
                      >
                        {getExternalVideoLabel(lesson.sourceType)}
                      </span>
                    )}
                  </div>
                  {lesson.summary && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {lesson.summary}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {lesson.sourceType === 'youtube' || lesson.sourceType === 'google_drive'
                      ? `فيديو عبر ${getExternalVideoLabel(lesson.sourceType)}`
                      : `${lesson.slides.length} شرائح`}{' '}
                    ·{' '}
                    {formatDurationArabic(Math.max(1, Math.round(lesson.durationEstimateSeconds / 60)))}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveLesson(lesson)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  مشاهدة الشرح
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {activeLesson &&
        createPortal(
          <div className="fixed inset-0 z-[100] p-3 sm:p-6 flex items-center justify-center overflow-y-auto">
            <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm" aria-hidden="true" />
            <div className="relative z-10 w-full max-w-4xl">
              {activeLesson.sourceType === 'youtube' ||
              activeLesson.sourceType === 'google_drive' ? (
                <ExternalVideoPlayer
                  title={activeLesson.title}
                  subject={activeLesson.subject}
                  teacherName={activeLesson.teacherName}
                  summary={activeLesson.summary}
                  sourceType={activeLesson.sourceType}
                  externalVideoUrl={activeLesson.externalVideoUrl}
                  externalVideoId={activeLesson.externalVideoId}
                  onClose={() => setActiveLesson(null)}
                />
              ) : (
                <LessonVideoPlayer
                  title={activeLesson.title}
                  subject={activeLesson.subject}
                  teacherName={activeLesson.teacherName}
                  voice={activeLesson.voice}
                  slides={activeLesson.slides}
                  onClose={() => setActiveLesson(null)}
                />
              )}
            </div>
          </div>,
          document.body
        )}

      <StudentAiHelper
        currentError={error}
        enteredIdentifier={studentProfile.username}
        studentAccount={{
          name: studentProfile.name,
          code: studentProfile.code,
          username: studentProfile.username,
          contactEmail: studentProfile.contactEmail,
          subjectTag: studentProfile.subjectTag,
        }}
      />
    </div>
  );
}
