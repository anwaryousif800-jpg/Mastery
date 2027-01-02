import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { HashRouter as Router, Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HomePage } from './components/HomePage';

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
  setNativeCopyPasteBlocked,
  setNativeScreenshotBlocked,
  subscribeNativeAppForeground,
  subscribeNativeBackButton,
  subscribeNotificationAction,
  subscribePushNotificationAction,
  syncBackgroundNotificationConfig,
} from './lib/capacitorBridge';
import { setGlobalCopyPastePolicy } from './lib/copyPasteGuard';
import { fetchTeacherSettings } from './lib/firestoreService';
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
  ArrowRight,
  Sun,
  Moon,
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
  const isStudentPortalView = location.pathname.startsWith('/student');
  const isLoggedInStudentPortal =
    isStudentPortalView && role === 'student' && Boolean(studentProfile);
  const isHomeView = location.pathname === '/';

  useEffect(() => {
    if (role === 'teacher' && teacherProfile?.uid && !isExamView) {
      fetchTeacherSettings(teacherProfile.uid)
        .then((s) => {
          void setNativeScreenshotBlocked(Boolean(s.defaultPreventScreenshot), true);
          void setNativeCopyPasteBlocked(Boolean(s.defaultPreventCopyPaste), true);
          setGlobalCopyPastePolicy(Boolean(s.defaultPreventCopyPaste));
        })
        .catch(() => {});
    }
  }, [role, teacherProfile?.uid, isExamView]);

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
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', isDark ? '#0B0C0E' : '#F5F4F0');
    }
    const iosStatusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (iosStatusMeta) {
      iosStatusMeta.setAttribute('content', isDark ? 'black-translucent' : 'default');
    }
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
      if (document.body.dataset.itqanModalOpen === 'true') return; // Active modal closes itself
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
    <div
      className={`min-h-screen w-full max-w-full overflow-x-clip rtl flex flex-col bg-[#F5F4F0] dark:bg-[#0B0C0E] ${
        isStudentPortalView ? 'pb-24 md:pb-0' : 'pb-20 md:pb-0'
      }`}
      dir="rtl"
    >
      {!isExamView && (
        <header
          className="sticky top-0 z-50 w-full border-b border-black/[0.06] dark:border-white/[0.08] bg-[#F5F4F0] dark:bg-[#0B0C0E]"
          style={{ paddingTop: 'env(safe-area-inset-top)' }}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[68px] flex items-center justify-between gap-3 sm:gap-6 min-w-0">
            <div
              onClick={handleSecretLogoTap}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter') navigate('/');
              }}
              onDoubleClick={() => navigate('/')}
              className="text-lg sm:text-xl font-extrabold tracking-tight text-[#141416] dark:text-white whitespace-nowrap min-w-0 shrink flex items-center gap-2.5 select-none cursor-pointer"
            >
              <span
                className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${
                  isTeacherArea
                    ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E]'
                    : 'bg-[#141416] text-white dark:bg-[#E85D3F] dark:text-white'
                }`}
              >
                <GraduationCap className="w-[19px] h-[19px] stroke-[2]" />
              </span>
              <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2 leading-tight min-w-0">
                <span>إتقان</span>
                {IS_BETA && (
                  <span className="w-fit text-[10px] sm:text-xs font-bold tracking-wide text-amber-600 dark:text-amber-300 whitespace-nowrap">
                    <span className="sm:hidden">BETA</span>
                    <span className="hidden sm:inline">بروفا · BETA</span>
                  </span>
                )}
              </div>
            </div>

            <nav className="hidden md:flex items-center gap-7 text-sm font-bold text-[#626269] dark:text-[#9FA5B2]">
              <Link
                to="/"
                className={`whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors ${
                  isHomeView
                    ? 'border-[#E85D3F] text-[#141416] dark:text-white'
                    : 'border-transparent hover:text-[#141416] dark:hover:text-white'
                }`}
              >
                الرئيسية
              </Link>
              <Link
                to="/student"
                className={`whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors ${
                  isStudentPortalView
                    ? 'border-[#E85D3F] text-[#141416] dark:text-white'
                    : 'border-transparent hover:text-[#141416] dark:hover:text-white'
                }`}
              >
                بوابة الطالب
              </Link>
              {role === 'teacher' && (
                <Link
                  to="/teacher"
                  className={`whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors ${
                    isTeacherArea
                      ? 'border-[#B8F25A] text-[#141416] dark:text-white'
                      : 'border-transparent hover:text-[#141416] dark:hover:text-white'
                  }`}
                >
                  لوحة الإدارة
                </Link>
              )}
            </nav>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <AnnouncementsInboxButton />
              <button
                type="button"
                onClick={() => setIsDark((prev) => !prev)}
                aria-label="تبديل المظهر"
                className="h-9 w-9 sm:h-10 sm:w-10 shrink-0 rounded-full bg-white/80 dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.10] flex items-center justify-center text-[#141416] dark:text-slate-200 hover:border-[#E85D3F]/50 hover:text-[#E85D3F] transition-colors"
              >
                {isDark ? <Sun className="w-4 h-4 stroke-[2]" /> : <Moon className="w-4 h-4 stroke-[2]" />}
              </button>
              <Link
                to={primaryActionPath}
                className={`h-9 sm:h-10 inline-flex items-center px-3.5 sm:px-5 rounded-full text-xs sm:text-sm font-extrabold transition-colors whitespace-nowrap shrink-0 max-w-[118px] sm:max-w-[170px] truncate ${
                  isTeacherArea
                    ? 'bg-[#0B0C0E] text-[#B8F25A] dark:bg-[#B8F25A] dark:text-[#0B0C0E] hover:opacity-90'
                    : 'bg-[#141416] hover:bg-[#26262B] dark:bg-[#E85D3F] dark:hover:bg-[#d44c2f] text-white'
                }`}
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
              <div className="w-10 h-10 border-4 border-[#E85D3F] border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<HomePage role={role} />} />
            <Route path="/teacher/login" element={<TeacherLogin />} />
            <Route path="/teacher/*" element={<TeacherPortal />} />
            <Route path="/student" element={<StudentPortal />} />
            <Route path="/exam/:quizId" element={<ExamRoom />} />
          </Routes>
        </Suspense>
      </main>

      {!isExamView && (
        <footer
          className={`max-w-7xl w-full mx-auto px-4 sm:px-6 border-t border-black/[0.06] dark:border-white/[0.08] mt-6 ${
            isStudentPortalView ? 'pb-28 md:pb-8' : 'pb-20 md:pb-8'
          } pt-6 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1.5 text-xs font-semibold text-[#686870] dark:text-[#8E95A5]`}
        >
          <span>إتقان</span>
          <span aria-hidden="true">·</span>
          <span>
            تطوير <strong className="text-[#141416] dark:text-slate-200" dir="ltr">JoTech</strong> —{' '}
            <strong className="text-[#141416] dark:text-slate-200">م. يوسف أنور فتحي</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span dir="ltr">© {Math.max(2026, new Date().getFullYear())} JoTech</span>
          <span>جميع الحقوق محفوظة</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setShowCopyright(true)}
            className="underline decoration-dotted underline-offset-4 hover:text-[#E85D3F] transition-colors"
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

      {!isExamView && !isLoggedInStudentPortal && (
        <nav
          aria-label="التنقل السريع"
          className="md:hidden fixed left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-[380px] bg-[#141416]/95 dark:bg-[#1A1D24]/95 backdrop-blur-md rounded-full p-1.5 flex items-center justify-between gap-1 shadow-[0_16px_40px_rgba(0,0,0,0.28)] border border-white/[0.08]"
          style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {!isHomeView && (
            <button
              type="button"
              onClick={() => {
                if (window.history.length > 1) {
                  navigate(-1);
                } else {
                  navigate('/');
                }
              }}
              aria-label="رجوع"
              className="min-h-[44px] px-3.5 rounded-full flex items-center justify-center gap-1.5 text-xs font-extrabold text-white bg-white/10 hover:bg-white/20 transition-colors shrink-0"
            >
              <ArrowRight className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">رجوع</span>
            </button>
          )}
          <Link
            to="/"
            className={`flex-1 min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-extrabold transition-colors ${
              isHomeView
                ? 'bg-white text-[#141416] shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            <HomeIcon className={`w-4 h-4 shrink-0 ${isHomeView ? 'text-[#E85D3F]' : ''}`} />
            <span className="whitespace-nowrap">الرئيسية</span>
          </Link>
          <Link
            to={role === 'teacher' ? '/teacher' : '/student'}
            className={`flex-1 min-h-[44px] px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-extrabold transition-colors ${
              isStudentPortalView || isTeacherArea
                ? 'bg-white text-[#141416] shadow-sm'
                : 'text-zinc-300 hover:text-white'
            }`}
          >
            <Users className={`w-4 h-4 shrink-0 ${isStudentPortalView || isTeacherArea ? 'text-[#E85D3F]' : ''}`} />
            <span className="whitespace-nowrap">
              {role === 'teacher' ? 'لوحة الإدارة' : 'بوابة الطالب'}
            </span>
          </Link>
        </nav>
      )}
    </div>
  );
}
