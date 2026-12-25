import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { HashRouter as Router, Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import heroGlassCampus from './assets/images/hero_glass_campus_1797609602822.jpg';
import examShieldEmblem from './assets/images/exam_shield_emblem_1797609603859.jpg';

const TeacherPortal = lazy(() =>
  import('./components/TeacherPortal').then((m) => ({ default: m.TeacherPortal }))
);
const TeacherLogin = lazy(() =>
  import('./components/TeacherLogin').then((m) => ({ default: m.TeacherLogin }))
);
const StudentPortal = lazy(() =>
  import('./components/StudentPortal').then((m) => ({ default: m.StudentPortal }))
);
const ExamRoom = lazy(() =>
  import('./components/ExamRoom').then((m) => ({ default: m.ExamRoom }))
);
import {
  AnnouncementsInboxButton,
  AnnouncementsProvider,
  TopAnnouncementBanner,
} from './components/AnnouncementsHub';
import { CopyrightModal } from './components/CopyrightModal';
import {
  ensureBackgroundNotificationService,
  getInstalledAppVersion,
  initCapacitorShell,
  isNativeMobileApp,
  openExternalDownload,
  requestNotificationPermission,
  scheduleLocalNotification,
  subscribeNativeAppForeground,
  subscribeNativeBackButton,
  subscribeNotificationAction,
  subscribePushNotificationAction,
  syncBackgroundNotificationConfig,
} from './lib/capacitorBridge';
import { checkLatestAndroidUpdate } from './lib/appUpdates';
import { getApiBaseUrl, initNativeApiBaseUrl } from './lib/api';
import {
  CHANNEL_META,
  IS_BETA,
  getChannelStorageItem,
  setChannelStorageItem,
} from './lib/channel';
import {
  GraduationCap,
  Users,
  Home as HomeIcon,
  Sun,
  Moon,
  ArrowLeft,
  Lock,
  Layers,
  Smartphone,
  Sparkles,
} from 'lucide-react';

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AnnouncementsProvider>
          <Router>
            <AppShell />
          </Router>
        </AnnouncementsProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}

function AppShell() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = getChannelStorageItem('itqan_theme');
    return saved ? saved === 'dark' : true;
  });
  const [appVersion, setAppVersion] = useState<{ versionName: string; versionCode: number }>({
    versionName: String(import.meta.env.VITE_APP_VERSION_NAME || '1.0.0'),
    versionCode: Number(import.meta.env.VITE_APP_VERSION_CODE || 1),
  });
  const [showCopyright, setShowCopyright] = useState(false);
  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);
  const lastUpdateCheckRef = useRef(0);
  const location = useLocation();
  const navigate = useNavigate();
  const { role, teacherProfile, studentProfile } = useAuth();

  const isExamView = location.pathname.startsWith('/exam/');
  const isTeacherArea = location.pathname.startsWith('/teacher');

  useEffect(() => {
    let active = true;
    getInstalledAppVersion()
      .then((info) => {
        if (active) {
          setAppVersion({ versionName: info.versionName, versionCode: info.versionCode });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    setChannelStorageItem('itqan_theme', isDark ? 'dark' : 'light');
    initCapacitorShell(isDark);
  }, [isDark]);

  // Secret keyboard shortcut (Ctrl+Shift+L or Ctrl+Shift+T) to open hidden teacher login
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === 'l' || key === 't') {
          e.preventDefault();
          navigate(role === 'teacher' ? '/teacher' : '/teacher/login');
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, role]);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  useEffect(() => {
    return subscribeNativeBackButton(() => {
      if (isExamView) return; // Block accidental hardware back during active exam
      if (location.pathname !== '/') {
        navigate(-1);
      }
    });
  }, [isExamView, location.pathname, navigate]);

  // Native Android: real system/push notification tap-to-download & automatic update check (no in-app top banner)
  useEffect(() => {
    const handleNotificationData = (data?: Record<string, unknown>) => {
      if (data?.type === 'app_update' && typeof data.downloadUrl === 'string') {
        openExternalDownload(data.downloadUrl).catch(() => {});
      }
    };

    const unsubscribeLocalAction = subscribeNotificationAction(handleNotificationData);
    const unsubscribePushAction = subscribePushNotificationAction(handleNotificationData, {
      channelId: CHANNEL_META.notificationChannelId,
      channelName: IS_BETA ? 'تحديثات وتنبيهات إتقان بروفا' : 'تحديثات وتنبيهات إتقان',
    });

    if (!isNativeMobileApp()) {
      return () => {
        unsubscribeLocalAction();
        unsubscribePushAction();
      };
    }

    let cancelled = false;
    const runUpdateCheck = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastUpdateCheckRef.current < 60_000) return;
      lastUpdateCheckRef.current = now;

      await requestNotificationPermission().catch(() => false);
      await initNativeApiBaseUrl();
      const apiBaseUrl = getApiBaseUrl();
      if (apiBaseUrl) {
        await syncBackgroundNotificationConfig({ apiBaseUrl });
      } else {
        await ensureBackgroundNotificationService();
      }
      const update = await checkLatestAndroidUpdate(false).catch(() => null);
      if (cancelled || !update) return;

      const seenKey = `itqan_notified_apk_v_${update.channel}`;
      const lastNotified = Number(getChannelStorageItem(seenKey) || 0);
      if (update.latestVersionCode > lastNotified) {
        const sent = await scheduleLocalNotification({
          id: 880000 + update.latestVersionCode,
          title: IS_BETA
            ? `تحديث جديد لنسخة البروفا (${update.latestVersionName})`
            : `تحديث جديد لتطبيق إتقان (${update.latestVersionName})`,
          body: update.releaseNotes || 'اضغط هنا لتحميل أحدث نسخة من التطبيق وتثبيتها.',
          extra: { type: 'app_update', downloadUrl: update.apkDownloadUrl },
          channelId: CHANNEL_META.notificationChannelId,
        });
        if (sent) {
          setChannelStorageItem(seenKey, String(update.latestVersionCode));
        }
      }
    };

    runUpdateCheck(true);
    const unsubscribeForeground = subscribeNativeAppForeground(() => {
      runUpdateCheck(false);
    });

    return () => {
      cancelled = true;
      unsubscribeLocalAction();
      unsubscribePushAction();
      unsubscribeForeground();
    };
  }, []);

  // Secret 5-tap trigger on brand logo opens the hidden teacher login
  function handleSecretLogoTap() {
    tapCountRef.current += 1;
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      navigate(role === 'teacher' ? '/teacher' : '/teacher/login');
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapCountRef.current = 0;
    }, 2500);
  }

  const primaryActionPath = role === 'teacher' ? '/teacher' : '/student';
  const primaryActionLabel =
    role === 'teacher'
      ? teacherProfile?.name || 'لوحة التحكم'
      : role === 'student'
        ? studentProfile?.name || 'بوابة الطالب'
        : 'دخول الطالب';

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip ambient-canvas rtl flex flex-col pb-20 md:pb-0" dir="rtl">
      {!isExamView && (
        <header className="sticky top-0 z-50 w-full border-b border-slate-200/70 dark:border-white/[0.10] bg-white/70 dark:bg-[#070B14]/75 backdrop-blur-xl">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-6 min-w-0">
            <div
              onClick={handleSecretLogoTap}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') navigate('/');
              }}
              onDoubleClick={() => navigate('/')}
              className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap min-w-0 shrink flex items-center gap-2 sm:gap-2.5 select-none cursor-pointer"
            >
              <span className="w-9 h-9 shrink-0 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-sm shadow-sky-600/30">
                <GraduationCap className="w-5 h-5" />
              </span>
              <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2 leading-tight min-w-0">
                <span>إتقان</span>
                {IS_BETA && (
                  <span className="w-fit px-1.5 sm:px-2 py-[2px] sm:py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-600 dark:text-amber-300 text-[9px] sm:text-[11px] font-bold tracking-wide leading-none whitespace-nowrap">
                    <span className="sm:hidden">BETA</span>
                    <span className="hidden sm:inline">بروفا · BETA</span>
                  </span>
                )}
              </div>
            </div>

            <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-600 dark:text-slate-300">
              <Link
                to="/"
                className={`whitespace-nowrap shrink-0 hover:text-sky-600 dark:hover:text-sky-400 transition-colors py-1 border-b-2 ${
                  location.pathname === '/'
                    ? 'border-sky-500 text-slate-900 dark:text-white'
                    : 'border-transparent'
                }`}
              >
                الرئيسية
              </Link>
              <Link
                to="/student"
                className={`whitespace-nowrap shrink-0 hover:text-sky-600 dark:hover:text-sky-400 transition-colors py-1 border-b-2 ${
                  location.pathname.startsWith('/student')
                    ? 'border-sky-500 text-slate-900 dark:text-white'
                    : 'border-transparent'
                }`}
              >
                بوابة الطالب
              </Link>
              {role === 'teacher' && (
                <Link
                  to="/teacher"
                  className={`whitespace-nowrap shrink-0 hover:text-sky-600 dark:hover:text-sky-400 transition-colors py-1 border-b-2 ${
                    isTeacherArea
                      ? 'border-sky-500 text-slate-900 dark:text-white'
                      : 'border-transparent'
                  }`}
                >
                  لوحة الإدارة
                </Link>
              )}
            </nav>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <AnnouncementsInboxButton />
              <button
                type="button"
                onClick={() => setIsDark((prev) => !prev)}
                aria-label="تبديل المظهر"
                className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-xl glass-surface flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
              <Link
                to={primaryActionPath}
                className="px-2.5 sm:px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 max-w-[108px] sm:max-w-[160px] truncate"
              >
                {primaryActionLabel}
              </Link>
            </div>
          </div>
        </header>
      )}

      {!isExamView && <TopAnnouncementBanner />}

      <main className="flex-1 max-w-7xl w-full min-w-0 mx-auto px-3.5 sm:px-6 py-5 md:py-10">
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-24">
              <div className="w-10 h-10 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/teacher/login" element={<TeacherLogin />} />
            <Route path="/teacher/*" element={<TeacherPortal />} />
            <Route path="/student" element={<StudentPortal />} />
            <Route path="/exam/:quizId" element={<ExamRoom />} />
          </Routes>
        </Suspense>
      </main>

      {!isExamView && (
        <footer className="max-w-7xl w-full mx-auto px-4 sm:px-6 pb-20 md:pb-6 pt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <span>إتقان</span>
          <span aria-hidden="true">·</span>
          <span>
            تطوير شركة <strong className="text-slate-700 dark:text-slate-200" dir="ltr">JoTech</strong> —{' '}
            <strong className="text-slate-700 dark:text-slate-200">م. يوسف أنور فتحي</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span dir="ltr">© {Math.max(2026, new Date().getFullYear())} JoTech</span>
          <span>جميع الحقوق محفوظة</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setShowCopyright(true)}
            className="underline decoration-dotted underline-offset-4 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
          >
            الحقوق والملكية الفكرية
          </button>
          {isNativeMobileApp() && (
            <>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="font-mono tabular-nums">
                v{appVersion.versionName} ({appVersion.versionCode})
              </span>
            </>
          )}
          {IS_BETA && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-600 dark:text-amber-400">نسخة تجريبية (بروفا · BETA)</span>
            </>
          )}
        </footer>
      )}

      <CopyrightModal open={showCopyright} onClose={() => setShowCopyright(false)} />

      {!isExamView && (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/85 dark:bg-[#0B1120]/90 backdrop-blur-xl border-t border-slate-200/80 dark:border-white/[0.10] h-16 px-4 grid grid-cols-2 items-center">
          <Link
            to="/"
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
              location.pathname === '/'
                ? 'text-sky-600 dark:text-sky-400 font-bold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <HomeIcon className="w-5 h-5" />
            <span className="text-[11px] whitespace-nowrap">الرئيسية</span>
          </Link>
          <Link
            to={role === 'teacher' ? '/teacher' : '/student'}
            className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
              location.pathname.startsWith('/student') || isTeacherArea
                ? 'text-sky-600 dark:text-sky-400 font-bold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="w-5 h-5" />
            <span className="text-[11px] whitespace-nowrap">
              {role === 'teacher' ? 'لوحة الإدارة' : 'بوابة الطالب'}
            </span>
          </Link>
        </nav>
      )}
    </div>
  );
}

function Home() {
  return (
    <div className="space-y-12">
      {/* Hero Split — Public Student-Facing Only (Teacher Portal is hidden) */}
      <section className="glass-panel rounded-3xl overflow-hidden grid lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-8 sm:p-12 flex flex-col justify-between gap-8">
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-sky-600 dark:text-sky-400">
              <span>منصة إتقان للاختبارات الإلكترونية</span>
              <span aria-hidden="true">·</span>
              <span>ويب وتطبيق أندرويد</span>
            </div>
            <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight text-slate-900 dark:text-white [text-wrap:balance]">
              اختبارات إلكترونية آمنة بتصميم زجاجي ومراقبة ذكية
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              سجّل دخولك ببياناتك المعتمدة للوصول المباشر إلى اختباراتك المجدولة مع دعم ذكي فوري لحل أي مشكلة في تسجيل الدخول، وحماية متقدمة على المتصفح وتطبيق الهاتف.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/student"
              className="inline-flex items-center justify-center gap-2 px-8 py-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold transition-colors whitespace-nowrap min-h-[52px]"
            >
              <span>دخول الطالب للاختبار</span>
              <ArrowLeft className="w-4 h-4" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5 relative min-h-[260px] lg:min-h-full bg-slate-900">
          <img
            src={heroGlassCampus}
            alt="منصة إتقان للاختبارات الإلكترونية"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#070B14]/85 via-[#070B14]/25 to-transparent flex items-end p-6">
            <div className="flex items-center gap-4 text-white">
              <img
                src={examShieldEmblem}
                alt="شعار الحماية"
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-xl object-cover border border-white/20 shrink-0"
              />
              <div>
                <p className="text-sm font-bold">حماية شاملة للنزاهة التعليمية</p>
                <p className="text-xs text-slate-300">منع التصوير والتبديل بين التبويبات وتخزين سحابي آمن</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Public Student Card */}
      <section>
        <Link
          to="/student"
          className="glass-panel rounded-3xl p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6 hover:border-sky-500/40 transition-colors group"
        >
          <div className="flex items-start sm:items-center gap-5">
            <div className="w-14 h-14 rounded-2xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
              <Users className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">بوابة الطالب</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                سجل الدخول باسم المستخدم أو البريد المرتبط وكلمة المرور المضافة من معلمك، واستعن بالمساعد الذكي إذا واجهتك أي صعوبة في الدخول.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm font-bold text-teal-600 dark:text-teal-400 whitespace-nowrap shrink-0">
            <span>الانتقال إلى بوابة الطالب</span>
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
          </div>
        </Link>
      </section>

      {/* Architecture Highlights */}
      <section className="grid sm:grid-cols-4 gap-5">
        <div className="glass-surface rounded-2xl p-6 space-y-2">
          <Lock className="w-5 h-5 text-sky-500" />
          <h3 className="font-bold text-slate-900 dark:text-white">أمان متقدم وصلاحيات دقيقة</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            دخول محمي وعزل كامل للبيانات مع قواعد تحقق صارمة في Firestore.
          </p>
        </div>
        <div className="glass-surface rounded-2xl p-6 space-y-2">
          <Sparkles className="w-5 h-5 text-teal-500" />
          <h3 className="font-bold text-slate-900 dark:text-white">مساعد ذكاء اصطناعي</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            دعم فوري للطلاب عند تعثر تسجيل الدخول لتسهيل الوصول للاختبار.
          </p>
        </div>
        <div className="glass-surface rounded-2xl p-6 space-y-2">
          <Layers className="w-5 h-5 text-indigo-500" />
          <h3 className="font-bold text-slate-900 dark:text-white">تصميم زجاجي عصري</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            واجهة متوازنة للوضع الليلي والنهاري بتباين واضح وسرعة استجابة عالية.
          </p>
        </div>
        <div className="glass-surface rounded-2xl p-6 space-y-2">
          <Smartphone className="w-5 h-5 text-sky-500" />
          <h3 className="font-bold text-slate-900 dark:text-white">ويب وأندرويد (APK)</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            يعمل كموقع متكامل وتطبيق أندرويد مع حماية ضد مغادرة نافذة الامتحان.
          </p>
        </div>
      </section>
    </div>
  );
}
