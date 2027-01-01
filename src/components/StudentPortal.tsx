import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { sendPasswordResetEmail } from 'firebase/auth';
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
  fetchSubmissionsForStudent,
  fetchStudentSubmissionsForQuiz,
} from '../lib/firestoreService';
import {
  openExternalDownload,
  requestNotificationPermission,
  scheduleLocalNotification,
  seedBackgroundSeenNotificationIds,
  subscribeNativeAppForeground,
  subscribeNativeBackButton,
  syncBackgroundNotificationConfig,
} from '../lib/capacitorBridge';
import { activeFirebaseConfig, auth, db } from '../lib/firebase';
import { isRealStudentEmail } from '../lib/firebase-email';
import { getApiBaseUrl } from '../lib/api';
import { AvailableAppUpdate, checkLatestAndroidUpdate } from '../lib/appUpdates';
import { AppNotification, EducationalLesson, Quiz, Submission } from '../types';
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
  ArrowRight,
  Bell,
  Download,
  RefreshCw,
  Video,
  Play,
  Home,
  Award,
  Zap,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  X,
} from 'lucide-react';
import { StudentAiHelper } from './StudentAiHelper';
import { LessonVideoPlayer } from './LessonVideoPlayer';
import { ExternalVideoPlayer } from './ExternalVideoPlayer';
import { getExternalVideoLabel } from '../lib/videoEmbed';

const SEEN_NOTIFS_KEY = 'itqan_seen_notifications';

type StudentTab = 'home' | 'quizzes' | 'lessons' | 'results';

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
  const [showPassword, setShowPassword] = useState(false);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [lessons, setLessons] = useState<EducationalLesson[]>([]);
  const [mySubmissions, setMySubmissions] = useState<Submission[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [loadingResults, setLoadingResults] = useState(false);
  const [activeLesson, setActiveLesson] = useState<EducationalLesson | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [androidUpdate, setAndroidUpdate] = useState<AvailableAppUpdate | null>(null);
  const [quizId, setQuizId] = useState('');
  const [activeTab, setActiveTab] = useState<StudentTab>('home');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [error, setError] = useState('');
  const [showResetBox, setShowResetBox] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSuccess, setResetSuccess] = useState('');
  const [resetError, setResetError] = useState('');
  const [loadingQuizzes, setLoadingQuizzes] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const navigate = useNavigate();

  useEffect(() => {
    const ticker = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!activeLesson) return;
    document.body.dataset.itqanModalOpen = 'true';
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const unsubBack = subscribeNativeBackButton(() => {
      setActiveLesson(null);
    });
    return () => {
      delete document.body.dataset.itqanModalOpen;
      document.body.style.overflow = prevOverflow;
      unsubBack();
    };
  }, [activeLesson]);

  useEffect(() => {
    if (authReady && role === 'student' && studentProfile) {
      const { teacherId, uid: studentUid } = studentProfile;
      loadQuizzes(teacherId);
      loadLessons(teacherId);
      loadMySubmissions(studentUid);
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
        loadMySubmissions(studentUid);
      });
      return () => {
        if (refreshTimer) window.clearTimeout(refreshTimer);
        unsubList.forEach((u) => u());
        unsubscribeFg();
      };
    } else {
      setQuizzes([]);
      setLessons([]);
      setMySubmissions([]);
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

      seedBackgroundSeenNotificationIds(studentUid, seenIds, true).catch(() => {});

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
      const data = await fetchPublishedLessonsForStudent(teacherId);
      setLessons(data);
    } catch {
      // Keep quiz access smooth even if lessons query fails temporarily
    } finally {
      setLoadingLessons(false);
    }
  }

  async function loadMySubmissions(studentUid: string) {
    setLoadingResults(true);
    try {
      const data = await fetchSubmissionsForStudent(studentUid);
      setMySubmissions(data.filter((s) => s.status !== 'reset' && s.status !== 'archived'));
    } catch {
      // Ignore gracefully so students can still start exams
    } finally {
      setLoadingResults(false);
    }
  }

  async function handleStudentSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cleanEmail = identifier.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || !password) {
      setError('يرجى إدخال بريد إلكتروني صحيح وكلمة المرور.');
      return;
    }

    setSubmitting(true);
    try {
      await signInStudentWithCredentials(cleanEmail, password);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const msg = (err as { message?: string })?.message || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        setError('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      } else if (code === 'auth/too-many-requests') {
        setError(
          'تم حظر تسجيل الدخول مؤقتاً بسبب محاولات متكررة خاطئة. انتظر بضع دقائق ثم حاول مجدداً أو استخدم «نسيت كلمة المرور؟».'
        );
      } else if (code === 'auth/network-request-failed') {
        setError('تعذر الاتصال بالإنترنت. تحقق من الشبكة وحاول مجدداً.');
      } else if (code === 'auth/operation-not-allowed') {
        setError('مزود تسجيل الدخول بالبريد وكلمة المرور غير مفعل بعد في إعدادات المصادقة.');
      } else {
        setError(msg || 'حدث خطأ أثناء تسجيل الدخول.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStudentPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    setResetSuccess('');
    setResetError('');
    const targetEmail = resetEmail.trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      setResetError('أدخل بريدك الإلكتروني الحقيقي المسجّل بالحساب (مثل name@gmail.com).');
      return;
    }
    if (!isRealStudentEmail(targetEmail)) {
      setResetError(
        'هذا بريد دخول داخلي ولا يستقبل رسائل. استخدم «المساعد الذكي» بالأسفل لإرسال طلب استعادة للمعلم.'
      );
      return;
    }
    setResetBusy(true);
    try {
      auth.languageCode = 'ar';
      await sendPasswordResetEmail(auth, targetEmail);
      setResetSuccess(
        'إذا كان هذا البريد مسجلاً بالفعل كبريد دخول في Firebase (وقت إنشاء الحساب)، فسيصلك رابط إعادة تعيين كلمة المرور خلال دقائق. راجع صندوق الوارد أو الرسائل غير المرغوب فيها (Spam) أو (Promotions).'
      );
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/too-many-requests') {
        setResetError('تم إرسال طلبات كثيرة مؤقتاً. انتظر قليلاً ثم حاول مجدداً.');
      } else if (code === 'auth/invalid-email') {
        setResetError('صيغة البريد الإلكتروني غير صحيحة.');
      } else {
        setResetSuccess(
          'إذا كان هذا البريد مسجلاً بالفعل كبريد دخول في Firebase (وقت إنشاء الحساب)، فسيصلك رابط إعادة تعيين كلمة المرور خلال دقائق. راجع صندوق الوارد أو الرسائل غير المرغوب فيها (Spam) أو (Promotions).'
        );
      }
    } finally {
      setResetBusy(false);
    }
  }

  async function startQuizById(targetQuizId: string) {
    setError('');
    if (!studentProfile) return;
    if (androidUpdate?.forceUpdate) {
      setError('يرجى تحديث تطبيق إتقان إلى أحدث إصدار قبل بدء الاختبار.');
      return;
    }
    if (!targetQuizId) {
      setError('يرجى اختيار الاختبار المطلوب أولاً.');
      return;
    }

    setSubmitting(true);
    try {
      const selectedQuiz = quizzes.find((q) => q.id === targetQuizId);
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
        const assigned = await checkStudentQuizAssignment(targetQuizId, studentProfile.uid);
        if (!assigned) {
          setError('عذراً، هذا الاختبار خاص ولم يتم إضافتك إليه. يرجى مراجعة معلمك.');
          return;
        }
      }

      const studentSubmissions = await fetchStudentSubmissionsForQuiz(studentProfile.uid, targetQuizId);
      const latestSub = studentSubmissions[0];
      const maxAllowed = selectedQuiz.maxAttempts ?? 1;
      const completedCount = studentSubmissions.filter((s) => s.status === 'completed').length;
      const inProgressSub = studentSubmissions.find((s) => s.status === 'in_progress');
      const extraGrants = studentSubmissions.filter((s) => s.extraChanceGranted).length;

      if (latestSub?.status === 'disqualified') {
        setError('تم إيقاف محاولتك السابقة. تواصل مع المعلم لمنحك فرصة إضافية.');
        return;
      }

      if (maxAllowed > 0 && completedCount >= maxAllowed + extraGrants && !inProgressSub) {
        setError(`لقد استنفدت جميع المحاولات المسموحة (${maxAllowed}) لهذا الاختبار.`);
        return;
      }

      navigate(`/exam/${targetQuizId}`);
    } catch {
      setError('تعذر التحقق من صلاحية دخول الاختبار.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartQuiz(e: React.FormEvent) {
    e.preventDefault();
    await startQuizById(quizId);
  }

  // Real student progress metrics computed strictly from Firestore state
  const stats = useMemo(() => {
    const activeQuizzes = quizzes.filter((q) => {
      const s = new Date(q.startTime).getTime();
      const e = new Date(q.endTime).getTime();
      return Number.isNaN(s) || Number.isNaN(e) || (nowMs >= s && nowMs <= e);
    });
    const completedSubs = mySubmissions.filter((s) => s.status === 'completed');
    const uniqueCompletedQuizIds = new Set(completedSubs.map((s) => s.quizId));
    const totalQuizzes = Math.max(quizzes.length, uniqueCompletedQuizIds.size);
    const goalPct =
      totalQuizzes > 0 ? Math.min(100, Math.round((uniqueCompletedQuizIds.size / totalQuizzes) * 100)) : 0;

    const avgPct =
      completedSubs.length > 0
        ? Math.round(
            completedSubs.reduce((acc, s) => {
              const denom = s.totalPoints > 0 ? s.totalPoints : 1;
              return acc + Math.min(100, Math.max(0, (s.score / denom) * 100));
            }, 0) / completedSubs.length
          )
        : 0;

    const recentBars = [...completedSubs]
      .sort((a, b) => (a.completedAt || a.startedAt || '').localeCompare(b.completedAt || b.startedAt || ''))
      .slice(-7)
      .map((s) => {
        const denom = s.totalPoints > 0 ? s.totalPoints : 1;
        return {
          id: s.id,
          title: s.quizTitle,
          pct: Math.round(Math.min(100, Math.max(0, (s.score / denom) * 100))),
        };
      });

    const spotlightQuiz = activeQuizzes.find((q) => !uniqueCompletedQuizIds.has(q.id)) || activeQuizzes[0] || null;

    return {
      activeQuizzes,
      completedSubs,
      completedQuizCount: uniqueCompletedQuizIds.size,
      totalQuizzes,
      goalPct,
      avgPct,
      recentBars,
      spotlightQuiz,
    };
  }, [quizzes, mySubmissions, nowMs]);

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-10 h-10 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Student Login View — warm minimalist coral & white aesthetic
  if (role !== 'student' || !studentProfile) {
    return (
      <div className="max-w-md mx-auto py-8 sm:py-14">
        <div className="bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_18px_50px_rgba(24,24,27,0.08)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.45)] rounded-[32px] p-7 sm:p-9 space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-full bg-[#E85D3F] text-white flex items-center justify-center mx-auto shadow-[0_12px_28px_rgba(232,93,63,0.35)]">
              <LogIn className="w-7 h-7" />
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight text-[#18181B] dark:text-white">
              أهلاً بعودتك!
            </h1>
            <p className="text-sm text-[#6B6A66] dark:text-[#A1A1AA] leading-relaxed">
              سجّل دخولك ببريدك الإلكتروني وكلمة المرور للوصول لاختباراتك ودروس الشرح.
            </p>
          </div>

          {role === 'teacher' && teacherProfile && (
            <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-4 space-y-3 text-center">
              <p className="text-xs text-[#52525B] dark:text-[#D4D4D8]">
                أنت مسجل حالياً بحساب المعلم (<span className="font-bold">{teacherProfile.name}</span>). سجل الخروج للدخول بحساب طالب.
              </p>
              <button
                type="button"
                onClick={() => signOut()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-500/25 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                تسجيل الخروج من حساب المعلم
              </button>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-3 text-xs sm:text-sm font-semibold leading-relaxed">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleStudentSignIn} className="space-y-4">
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                <Mail className="w-4 h-4 text-[#E85D3F]" />
                البريد الإلكتروني
              </label>
              <input
                required
                type="email"
                dir="ltr"
                autoComplete="email"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="student@gmail.com"
                className="w-full px-4 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold font-mono text-left outline-none transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-extrabold text-[#18181B] dark:text-zinc-200 px-1">
                <Key className="w-4 h-4 text-[#E85D3F]" />
                كلمة المرور
              </label>
              <div className="relative">
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="أدخل كلمة المرور"
                  className="w-full pl-4 pr-12 py-3.5 rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] border border-transparent focus:border-[#E85D3F] text-[#18181B] dark:text-white placeholder:text-[#8E8D88] text-sm font-semibold text-left outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl flex items-center justify-center text-[#6B6A66] dark:text-[#A1A1AA] hover:text-[#18181B] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[52px] px-6 py-3.5 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white font-extrabold text-sm transition-colors disabled:opacity-50 shadow-lg"
            >
              {submitting ? 'جاري التحقق...' : 'تسجيل الدخول'}
            </button>
          </form>

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => {
                setShowResetBox((prev) => !prev);
                setResetError('');
                setResetSuccess('');
                if (!resetEmail && identifier.includes('@')) {
                  setResetEmail(identifier.trim());
                }
              }}
              className="w-full flex items-center justify-center gap-2 text-xs font-bold text-[#D44C2F] dark:text-[#FF8A6E] hover:underline py-1"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{showResetBox ? 'إخفاء استعادة كلمة المرور' : 'نسيت كلمة المرور؟ أرسل رابطاً مجانياً لبريدك'}</span>
            </button>

            {showResetBox && (
              <form
                onSubmit={handleStudentPasswordReset}
                className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-4 space-y-3"
              >
                <p className="text-[11px] text-[#52525B] dark:text-[#D4D4D8] leading-relaxed">
                  أدخل بريدك الإلكتروني الحقيقي المسجّل بالحساب ليصلك رابط تغيير كلمة المرور مجاناً من Firebase.
                </p>
                {resetSuccess && (
                  <div className="bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 p-3 rounded-xl text-[11px] font-bold leading-relaxed">
                    {resetSuccess}
                  </div>
                )}
                {resetError && (
                  <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-3 rounded-xl text-[11px] font-bold leading-relaxed">
                    {resetError}
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    required
                    type="email"
                    dir="ltr"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="student@gmail.com"
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#181B21] border border-black/[0.08] dark:border-white/[0.1] text-[#18181B] dark:text-white text-xs font-mono outline-none focus:border-[#E85D3F]"
                  />
                  <button
                    type="submit"
                    disabled={resetBusy}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 shrink-0"
                  >
                    {resetBusy ? 'جاري الإرسال...' : 'إرسال الرابط'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="pt-3 border-t border-black/[0.06] dark:border-white/[0.08]">
            <StudentAiHelper currentError={error} enteredIdentifier={identifier} />
          </div>
        </div>
      </div>
    );
  }

  const firstName = studentProfile.name.trim().split(/\s+/)[0] || studentProfile.name;
  const ringCircumference = 2 * Math.PI * 26;
  const ringOffset = ringCircumference - (stats.avgPct / 100) * ringCircumference;

  const navTabs: Array<{ id: StudentTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'الرئيسية', icon: Home },
    { id: 'quizzes', label: 'الاختبارات', icon: BookOpen },
    { id: 'lessons', label: 'الدروس', icon: Video },
    { id: 'results', label: 'نتائجي', icon: Award },
  ];

  return (
    <div className="max-w-3xl mx-auto py-3 sm:py-7 space-y-5 pb-24 md:pb-8">
      {/* Automatic Android APK Update Alert */}
      {androidUpdate && (
        <div className="rounded-[26px] p-5 bg-[#18181B] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg">
          <div className="space-y-1">
            <h2 className="text-sm font-extrabold flex items-center gap-2">
              <Download className="w-4 h-4 text-[#E85D3F]" />
              يتوفر تحديث جديد للتطبيق ({androidUpdate.latestVersionName})
            </h2>
            <p className="text-xs text-zinc-300">
              {androidUpdate.releaseNotes ||
                `إصدارك الحالي ${androidUpdate.installedVersionName}. ثبّت التحديث الجديد مباشرة دون حذف التطبيق.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openExternalDownload(androidUpdate.apkDownloadUrl)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#E85D3F] hover:bg-[#d94e30] text-white text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-4 h-4" />
            تحميل التحديث
          </button>
        </div>
      )}

      {/* Top Segmented Pill Switcher (matching Daily / Weekly / Monthly style) */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex-1 bg-[#E7E5DF] dark:bg-[#1B1E25] p-1 rounded-full grid grid-cols-4 gap-1 max-w-md">
          {navTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2 px-2 rounded-full text-[11px] sm:text-xs font-extrabold transition-all whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#2B303A] text-[#18181B] dark:text-white shadow-sm'
                    : 'text-[#6B6A66] dark:text-[#9CA3AF] hover:text-[#18181B] dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/"
            aria-label="الرجوع للصفحة الرئيسية"
            title="الرجوع للصفحة الرئيسية"
            className="w-10 h-10 rounded-full bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center text-[#18181B] dark:text-white shadow-sm hover:border-[#E85D3F]/40 transition-colors"
          >
            <ArrowRight className="w-4 h-4" />
          </Link>
          <button
            type="button"
            onClick={handleOpenNotifications}
            aria-label="الإشعارات"
            className="relative w-10 h-10 rounded-full bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center text-[#18181B] dark:text-white shadow-sm hover:border-[#E85D3F]/40 transition-colors"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -left-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E85D3F] text-white text-[10px] font-mono font-extrabold flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            aria-label="تسجيل الخروج"
            title="تسجيل الخروج"
            className="w-10 h-10 rounded-full bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center text-[#6B6A66] dark:text-zinc-300 hover:text-red-500 shadow-sm transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Student Notifications Drawer */}
      {showNotifications && (
        <div className="bg-white dark:bg-[#181B21] border border-black/[0.06] dark:border-white/[0.08] rounded-[28px] p-5 sm:p-6 space-y-4 shadow-[0_12px_36px_rgba(24,24,27,0.06)]">
          <div className="flex items-center justify-between pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
            <h2 className="text-sm font-extrabold text-[#18181B] dark:text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#E85D3F]" />
              رسائل المعلم ({notifications.length})
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => loadNotifications(studentProfile.teacherId, studentProfile.uid)}
                className="text-xs font-bold text-[#E85D3F] flex items-center gap-1 hover:underline"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                تحديث
              </button>
              <button
                type="button"
                onClick={() => setShowNotifications(false)}
                className="w-7 h-7 rounded-full bg-[#F5F4F0] dark:bg-[#22262E] flex items-center justify-center text-[#6B6A66]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-[#6B6A66] dark:text-zinc-400 text-center py-6">
              لا توجد إشعارات من معلمك حالياً.
            </p>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`rounded-2xl p-4 space-y-1.5 bg-[#F5F4F0] dark:bg-[#22262E] border ${
                    n.priority === 'urgent'
                      ? 'border-red-500/35'
                      : n.priority === 'important'
                        ? 'border-amber-500/35'
                        : 'border-transparent'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-extrabold text-sm text-[#18181B] dark:text-white">{n.title}</h3>
                    <span className="text-[11px] text-[#6B6A66] dark:text-zinc-400 tabular-nums shrink-0">
                      {formatArabicDateTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {n.body}
                  </p>
                  <p className="text-[11px] text-[#71717A] dark:text-zinc-400">
                    من: {n.senderName}
                    {n.subject ? ` · ${n.subject}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* HOME TAB — Matching Reference Screen 1 & 2 */}
      {activeTab === 'home' && (
        <div className="space-y-5">
          {/* Bold Hero Greeting */}
          <div className="text-center pt-2 pb-1 space-y-1.5">
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#18181B] dark:text-white leading-tight">
              أهلاً يا {firstName}!
            </h1>
            <p className="text-xs font-semibold text-[#6B6A66] dark:text-zinc-400 tabular-nums">
              الكود: <span className="font-mono text-[#18181B] dark:text-zinc-200">{studentProfile.code}</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span className="font-mono">@{studentProfile.username}</span>
            </p>
          </div>

          {/* Progress Goal Card */}
          <div className="bg-[#E8E6E0] dark:bg-[#181B21] border border-black/[0.04] dark:border-white/[0.07] rounded-[28px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h2 className="text-base sm:text-lg font-extrabold text-[#18181B] dark:text-white leading-snug">
                  أنجزت{' '}
                  <span className="font-mono tabular-nums text-[#E85D3F]">{stats.goalPct}%</span>{' '}
                  من اختباراتك المتاحة
                </h2>
                <p className="text-xs text-[#6B6A66] dark:text-zinc-400">
                  {stats.activeQuizzes.length > 0
                    ? `${stats.activeQuizzes.length} اختبار متاح حالياً للبدء`
                    : 'تابع دروس الشرح حتى يبدأ الاختبار القادم'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('quizzes')}
                aria-label="الانتقال للاختبارات"
                className="w-12 h-12 rounded-full bg-[#E85D3F] hover:bg-[#d94e30] text-white flex items-center justify-center shrink-0 shadow-[0_10px_24px_rgba(232,93,63,0.35)] transition-colors"
              >
                <Zap className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex-1 h-8 rounded-full bg-black/[0.06] dark:bg-white/[0.07] p-1 overflow-hidden">
                <div
                  style={{ width: `${Math.max(stats.goalPct, stats.completedQuizCount > 0 ? 12 : 6)}%` }}
                  className="h-full rounded-full bg-white dark:bg-[#E85D3F] shadow-sm transition-all duration-500"
                />
              </div>
              <span className="font-mono tabular-nums text-xs font-extrabold text-[#18181B] dark:text-white shrink-0">
                {stats.completedQuizCount}
                <span className="text-[#787670] dark:text-zinc-400">/{stats.totalQuizzes}</span>
              </span>
            </div>
          </div>

          {/* 4 Circular Quick Actions */}
          <div className="grid grid-cols-4 gap-2 sm:gap-4 px-1">
            {[
              { id: 'quizzes' as StudentTab, label: 'الاختبارات', icon: BookOpen, count: stats.activeQuizzes.length },
              { id: 'lessons' as StudentTab, label: 'الدروس', icon: Video, count: lessons.length },
              { id: 'results' as StudentTab, label: 'نتائجي', icon: Award, count: stats.completedSubs.length },
              { id: 'notifications' as const, label: 'الإشعارات', icon: Bell, count: unreadCount },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'notifications') {
                      handleOpenNotifications();
                    } else {
                      setActiveTab(item.id);
                    }
                  }}
                  className="flex flex-col items-center gap-2 py-2.5 px-1 rounded-[26px] bg-[#E8E6E0]/70 dark:bg-[#181B21] hover:bg-[#E8E6E0] dark:hover:bg-[#22262E] transition-colors"
                >
                  <span className="relative w-12 h-12 rounded-full bg-white dark:bg-[#242832] text-[#18181B] dark:text-white flex items-center justify-center shadow-sm">
                    <Icon className="w-5 h-5" />
                    {item.id === 'notifications' && item.count > 0 && (
                      <span className="absolute -top-0.5 -left-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#E85D3F] text-white text-[9px] font-mono font-extrabold flex items-center justify-center">
                        {item.count}
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] font-extrabold text-[#18181B] dark:text-zinc-200 truncate max-w-full">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Coral Spotlight Banner (matching reference orange banner) */}
          {!bannerDismissed && (stats.spotlightQuiz || lessons[0]) && (
            <div className="relative pt-5">
              <div className="absolute top-0 left-1/2 -translate-x-1/2 z-10 w-12 h-12 rounded-full bg-[#18181B] text-white flex items-center justify-center border-4 border-[#F5F4F0] dark:border-[#0B0C0E] shadow-lg">
                {stats.spotlightQuiz ? <Zap className="w-5 h-5 text-[#E85D3F]" /> : <Play className="w-5 h-5 text-[#E85D3F]" />}
              </div>
              <div className="relative overflow-hidden rounded-[28px] bg-[#E85D3F] text-white px-6 pt-9 pb-6 text-center space-y-5 shadow-[0_18px_42px_rgba(232,93,63,0.28)]">
                {/* Decorative concentric arcs */}
                <span
                  aria-hidden="true"
                  className="absolute -top-10 -right-10 w-36 h-36 rounded-full border-[14px] border-white/10 pointer-events-none"
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-14 -left-10 w-40 h-40 rounded-full border-[16px] border-white/10 pointer-events-none"
                />

                <div className="relative z-10 space-y-1.5">
                  <p className="text-xs font-bold text-white/85">
                    {stats.spotlightQuiz ? 'اختبار جاهز للبدء الآن' : 'أحدث درس شرح من معلمك'}
                  </p>
                  <h3 className="text-lg sm:text-xl font-extrabold leading-snug">
                    {stats.spotlightQuiz ? stats.spotlightQuiz.title : lessons[0]?.title}
                  </h3>
                  <p className="text-xs text-white/85 tabular-nums">
                    {stats.spotlightQuiz
                      ? `${formatDurationArabic(stats.spotlightQuiz.durationMinutes)} · متاح حتى ${formatArabicDateTime(stats.spotlightQuiz.endTime)}`
                      : `${lessons[0]?.subject} · ${formatDurationArabic(Math.max(1, Math.round((lessons[0]?.durationEstimateSeconds || 60) / 60)))}`}
                  </p>
                </div>

                <div className="relative z-10 grid grid-cols-2 gap-3 max-w-sm mx-auto">
                  <button
                    type="button"
                    onClick={() => setBannerDismissed(true)}
                    className="py-3 px-4 rounded-full border border-white/45 text-white text-xs font-extrabold hover:bg-white/10 transition-colors"
                  >
                    لاحقاً
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      if (stats.spotlightQuiz) {
                        void startQuizById(stats.spotlightQuiz.id);
                      } else if (lessons[0]) {
                        setActiveLesson(lessons[0]);
                      }
                    }}
                    className="py-3 px-4 rounded-full bg-white text-[#18181B] text-xs font-extrabold hover:bg-zinc-100 transition-colors shadow-sm disabled:opacity-60"
                  >
                    {stats.spotlightQuiz
                      ? submitting
                        ? 'جاري الفتح...'
                        : 'ابدأ الآن'
                      : 'مشاهدة الشرح'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-start gap-3 text-sm font-semibold">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Summary Bento Grid (matching Steps Ring + Vertical Mini Bars in reference) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-lg font-extrabold text-[#18181B] dark:text-white">ملخص مستواك</h2>
              <button
                type="button"
                onClick={() => setActiveTab('results')}
                className="text-xs font-bold text-[#E85D3F] hover:underline"
              >
                عرض السجل الكامل
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Circular Average Score Ring Card */}
              <div className="bg-white dark:bg-[#181B21] border border-black/[0.05] dark:border-white/[0.08] rounded-[28px] p-5 flex items-center justify-between gap-4 shadow-[0_8px_28px_rgba(24,24,27,0.04)]">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-[#6B6A66] dark:text-zinc-400">معدل درجاتك</p>
                  <p className="text-3xl font-extrabold font-mono tabular-nums text-[#18181B] dark:text-white">
                    {stats.avgPct}%
                  </p>
                  <p className="text-[11px] font-semibold text-[#787670] dark:text-zinc-400 tabular-nums">
                    من {stats.completedSubs.length} اختبار مكتمل
                  </p>
                </div>
                <svg width="72" height="72" viewBox="0 0 72 72" className="shrink-0 -rotate-90">
                  <circle
                    cx="36"
                    cy="36"
                    r="26"
                    fill="none"
                    stroke="currentColor"
                    className="text-[#EAE8E3] dark:text-white/[0.09]"
                    strokeWidth="6"
                  />
                  <circle
                    cx="36"
                    cy="36"
                    r="26"
                    fill="none"
                    stroke={stats.avgPct >= 60 ? '#18181B' : '#E85D3F'}
                    className={stats.avgPct >= 60 ? 'dark:stroke-[#E85D3F]' : ''}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
              </div>

              {/* Mini Vertical Bar Chart of Recent Real Scores */}
              <div className="bg-white dark:bg-[#181B21] border border-black/[0.05] dark:border-white/[0.08] rounded-[28px] p-5 flex flex-col justify-between gap-3 shadow-[0_8px_28px_rgba(24,24,27,0.04)]">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold text-[#6B6A66] dark:text-zinc-400">أحدث النتائج</p>
                    <p className="text-2xl font-extrabold font-mono tabular-nums text-[#18181B] dark:text-white">
                      {stats.recentBars.length > 0
                        ? `${stats.recentBars[stats.recentBars.length - 1].pct}%`
                        : '—'}
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-[#E85D3F]">آخر 7</span>
                </div>

                <div className="grid grid-cols-7 items-end gap-1.5 h-12">
                  {Array.from({ length: 7 }).map((_, i) => {
                    const bar = stats.recentBars[i];
                    const hPct = bar ? Math.max(18, bar.pct) : 18;
                    return (
                      <div key={i} className="h-full flex items-end justify-center">
                        <span
                          title={bar ? `${bar.title}: ${bar.pct}%` : 'لا توجد نتيجة بعد'}
                          style={{ height: `${hPct}%` }}
                          className={`w-2 rounded-full transition-all ${
                            bar
                              ? bar.pct >= 60
                                ? 'bg-[#18181B] dark:bg-white'
                                : 'bg-[#E85D3F]'
                              : 'bg-[#E8E6E0] dark:bg-white/[0.08]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QUIZZES TAB */}
      {activeTab === 'quizzes' && (
        <form
          onSubmit={handleStartQuiz}
          className="bg-white dark:bg-[#181B21] border border-black/[0.05] dark:border-white/[0.08] rounded-[28px] p-5 sm:p-7 space-y-5 shadow-[0_12px_36px_rgba(24,24,27,0.05)]"
        >
          <div className="flex items-center justify-between pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-[#E85D3F]" />
              <h2 className="text-lg font-extrabold text-[#18181B] dark:text-white">
                الاختبارات المتاحة ({quizzes.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => loadQuizzes(studentProfile.teacherId)}
              className="text-xs font-bold text-[#E85D3F] hover:underline"
            >
              تحديث القائمة
            </button>
          </div>

          {loadingQuizzes ? (
            <div className="flex items-center justify-center py-12">
              <div className="w-8 h-8 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : quizzes.length === 0 ? (
            <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-8 text-center text-sm text-[#6B6A66] dark:text-zinc-400">
              لا توجد اختبارات مضافة من معلمك حالياً.
            </div>
          ) : (
            <div className="space-y-3">
              {quizzes.map((q) => {
                const startMs = new Date(q.startTime).getTime();
                const endMs = new Date(q.endTime).getTime();
                const hasValidWindow = !Number.isNaN(startMs) && !Number.isNaN(endMs);
                const isActive = !hasValidWindow || (nowMs >= startMs && nowMs <= endMs);
                const isUpcoming = hasValidWindow && nowMs < startMs;
                const selected = quizId === q.id;

                return (
                  <button
                    key={q.id}
                    type="button"
                    disabled={!isActive}
                    onClick={() => setQuizId(q.id)}
                    className={`w-full text-right p-4 sm:p-5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      selected
                        ? 'bg-[#E85D3F]/10 border-[#E85D3F] shadow-sm'
                        : isActive
                          ? 'bg-[#F5F4F0] dark:bg-[#22262E] border-transparent hover:border-[#E85D3F]/40'
                          : 'bg-[#F5F4F0]/60 dark:bg-[#22262E]/60 border-transparent opacity-55 cursor-not-allowed'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-sm sm:text-base text-[#18181B] dark:text-white">
                          {q.title}
                        </span>
                        {q.subject && (
                          <span className="text-xs text-[#E85D3F] font-bold">· {q.subject}</span>
                        )}
                        {q.isPrivate && (
                          <span className="text-xs text-amber-600 dark:text-amber-400 font-bold">
                            · اختبار خاص
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6A66] dark:text-zinc-400 tabular-nums">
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
                      className={`text-xs font-extrabold shrink-0 ${
                        selected
                          ? 'text-[#E85D3F]'
                          : isActive
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isUpcoming
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-zinc-400'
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
            className="w-full min-h-[52px] px-6 py-3.5 rounded-full bg-[#E85D3F] hover:bg-[#d94e30] text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed shadow-[0_12px_28px_rgba(232,93,63,0.28)]"
          >
            <span>{submitting ? 'جاري التحقق...' : 'بدء الاختبار الآن'}</span>
            <ArrowLeft className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* LESSONS TAB — strictly in-app video playback (zero external redirects) */}
      {activeTab === 'lessons' && (
        <div className="bg-white dark:bg-[#181B21] border border-black/[0.05] dark:border-white/[0.08] rounded-[28px] p-5 sm:p-7 space-y-5 shadow-[0_12px_36px_rgba(24,24,27,0.05)]">
          <div className="flex items-center justify-between pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5">
              <Video className="w-5 h-5 text-[#E85D3F]" />
              <h2 className="text-lg font-extrabold text-[#18181B] dark:text-white">
                فيديوهات الشرح ({lessons.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => loadLessons(studentProfile.teacherId)}
              className="text-xs font-bold text-[#E85D3F] hover:underline flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تحديث
            </button>
          </div>

          {loadingLessons ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-7 h-7 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : lessons.length === 0 ? (
            <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-8 text-center text-sm text-[#6B6A66] dark:text-zinc-400">
              لا توجد فيديوهات شرح منشورة من معلمك حالياً.
            </div>
          ) : (
            <div className="space-y-3">
              {lessons.map((lesson) => (
                <div
                  key={lesson.id}
                  className="rounded-2xl p-4 sm:p-5 bg-[#F5F4F0] dark:bg-[#22262E] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-extrabold text-sm sm:text-base text-[#18181B] dark:text-white">
                        {lesson.title}
                      </h3>
                      <span className="text-xs font-bold text-[#E85D3F]">· {lesson.subject}</span>
                    </div>
                    {lesson.summary && (
                      <p className="text-xs text-[#52525B] dark:text-zinc-300 line-clamp-2 leading-relaxed">
                        {lesson.summary}
                      </p>
                    )}
                    <p className="text-[11px] text-[#6B6A66] dark:text-zinc-400 tabular-nums">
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
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#18181B] hover:bg-[#27272A] dark:bg-[#E85D3F] dark:hover:bg-[#d94e30] text-white text-xs font-extrabold whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    مشاهدة الشرح
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RESULTS TAB — Real submission history */}
      {activeTab === 'results' && (
        <div className="bg-white dark:bg-[#181B21] border border-black/[0.05] dark:border-white/[0.08] rounded-[28px] p-5 sm:p-7 space-y-5 shadow-[0_12px_36px_rgba(24,24,27,0.05)]">
          <div className="flex items-center justify-between pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5">
              <Award className="w-5 h-5 text-[#E85D3F]" />
              <h2 className="text-lg font-extrabold text-[#18181B] dark:text-white">
                سجل نتائجي ({mySubmissions.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => loadMySubmissions(studentProfile.uid)}
              className="text-xs font-bold text-[#E85D3F] hover:underline flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              تحديث
            </button>
          </div>

          {loadingResults ? (
            <div className="flex items-center justify-center py-8">
              <div className="w-7 h-7 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : mySubmissions.length === 0 ? (
            <div className="rounded-2xl bg-[#F5F4F0] dark:bg-[#22262E] p-8 text-center text-sm text-[#6B6A66] dark:text-zinc-400">
              لم تقم بحل أي اختبار بعد.
            </div>
          ) : (
            <div className="space-y-3">
              {mySubmissions.map((sub) => {
                const denom = sub.totalPoints > 0 ? sub.totalPoints : 1;
                const pct = Math.round(Math.min(100, Math.max(0, (sub.score / denom) * 100)));
                return (
                  <div
                    key={sub.id}
                    className="rounded-2xl p-4 bg-[#F5F4F0] dark:bg-[#22262E] flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-extrabold text-sm text-[#18181B] dark:text-white truncate">
                        {sub.quizTitle}
                      </h3>
                      <p className="text-[11px] text-[#6B6A66] dark:text-zinc-400 tabular-nums">
                        {sub.completedAt ? formatArabicDateTime(sub.completedAt) : 'قيد الحل'}
                        {sub.quizSubject ? ` · ${sub.quizSubject}` : ''}
                      </p>
                      <p
                        className={`text-[11px] font-bold flex items-center gap-1 ${
                          sub.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : sub.status === 'disqualified'
                              ? 'text-red-500'
                              : 'text-amber-600'
                        }`}
                      >
                        {sub.status === 'completed' ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            مكتمل
                          </>
                        ) : sub.status === 'disqualified' ? (
                          'مستبعد'
                        ) : (
                          'قيد الحل'
                        )}
                      </p>
                    </div>
                    <div className="text-left shrink-0 font-mono tabular-nums">
                      <p className="text-xl font-extrabold text-[#18181B] dark:text-white leading-none">
                        {sub.score}
                        <span className="text-xs text-[#787670] dark:text-zinc-400">
                          /{sub.totalPoints}
                        </span>
                      </p>
                      <p className="text-xs font-extrabold text-[#E85D3F] mt-1">{pct}%</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Floating Dark-Charcoal Pill Bottom Navigation Bar (Mobile — matching reference) */}
      <nav
        aria-label="تنقل الطالب"
        className="md:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-[390px] bg-[#18181B]/95 dark:bg-[#22262E]/95 backdrop-blur-md rounded-full p-1.5 flex items-center justify-between gap-1 shadow-[0_16px_40px_rgba(0,0,0,0.32)] border border-white/[0.08]"
      >
        {navTabs.map((tab) => {
          const active = activeTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[46px] rounded-full flex items-center justify-center gap-1.5 transition-all ${
                active
                  ? 'flex-[1.6] bg-white text-[#18181B] px-4 font-extrabold text-xs shadow-sm'
                  : 'flex-1 text-zinc-400 hover:text-white px-2'
              }`}
              aria-label={tab.label}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#E85D3F]' : ''}`} />
              {active && <span className="whitespace-nowrap">{tab.label}</span>}
            </button>
          );
        })}
      </nav>

      {activeLesson &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex flex-col sm:items-center sm:justify-center bg-[#0B0C0E]/92 backdrop-blur-sm sm:p-6 overflow-hidden"
            style={{
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'env(safe-area-inset-bottom)',
            }}
          >
            <div
              className="hidden sm:block fixed inset-0"
              aria-hidden="true"
              onClick={() => setActiveLesson(null)}
            />
            <div className="relative z-10 w-full max-w-4xl flex-1 sm:flex-initial min-h-0 flex flex-col">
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
        enteredIdentifier={studentProfile.email}
        studentAccount={{
          name: studentProfile.name,
          code: studentProfile.code,
          username: studentProfile.username,
          email: studentProfile.email,
          contactEmail: studentProfile.contactEmail,
          subjectTag: studentProfile.subjectTag,
        }}
      />
    </div>
  );
}
