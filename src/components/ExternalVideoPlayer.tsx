import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Lock,
  Maximize2,
  Minimize2,
  RotateCw,
  ShieldCheck,
  Smartphone,
  ArrowRight,
} from 'lucide-react';
import { setNativeScreenOrientation } from '../lib/capacitorBridge';
import { buildSafeEmbedUrl, getExternalVideoLabel } from '../lib/videoEmbed';
import { LessonSourceType } from '../types';

interface SafeInAppVideoFrameProps {
  embedUrl: string | null;
  title: string;
  isDrive?: boolean;
  className?: string;
}

/**
 * Sandboxed in-app iframe wrapper used for both playback and teacher preview.
 * Omits allow-popups / allow-top-navigation so YouTube/Drive links inside the
 * player cannot open external tabs or navigate away from the platform.
 */
export function SafeInAppVideoFrame({
  embedUrl,
  title,
  isDrive = false,
  className = '',
}: SafeInAppVideoFrameProps) {
  if (!embedUrl) {
    return (
      <div
        className={`relative w-full h-full bg-black flex flex-col items-center justify-center p-6 text-center gap-3 text-slate-300 ${className}`}
      >
        <AlertCircle className="w-10 h-10 text-amber-400" />
        <p className="text-sm font-bold">
          تعذر تحميل الفيديو. تأكد من صحة رابط YouTube أو Google Drive.
        </p>
      </div>
    );
  }

  return (
    <div dir="ltr" className={`relative w-full h-full bg-black overflow-hidden ${className}`}>
      <iframe
        src={embedUrl}
        title={title}
        className="absolute inset-0 w-full h-full border-0"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-forms"
        allow="autoplay; encrypted-media; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {/* Shield Google Drive's top-right pop-out icon so clicks stay inside the platform */}
      {isDrive && (
        <div
          aria-hidden="true"
          className="absolute top-0 right-0 z-10 w-16 h-14 bg-slate-950/95 flex items-center justify-center pointer-events-auto select-none border-b border-l border-white/10 rounded-bl-xl"
        >
          <Lock className="w-4 h-4 text-slate-400" />
        </div>
      )}
    </div>
  );
}

interface ExternalVideoPlayerProps {
  title: string;
  subject: string;
  teacherName: string;
  summary?: string;
  sourceType?: LessonSourceType;
  externalVideoUrl?: string;
  externalVideoId?: string;
  onClose?: () => void;
}

interface ScreenOrientationWithLock {
  lock?: (orientation: 'landscape' | 'portrait' | 'natural' | 'any') => Promise<void>;
  unlock?: () => void;
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function isViewportCurrentlyLandscape(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth > window.innerHeight;
}

export function ExternalVideoPlayer({
  title,
  subject,
  teacherName,
  summary,
  sourceType,
  externalVideoUrl,
  externalVideoId,
  onClose,
}: ExternalVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const changedOrientationRef = useRef(false);
  const releaseTimerRef = useRef<number | null>(null);
  const userForcedLandscapeRef = useRef(false);

  const [isExpanded, setIsExpanded] = useState(false);
  const [isLandscapeMode, setIsLandscapeMode] = useState(false);
  const [cssRotated, setCssRotated] = useState(false);
  const [isDeviceLandscape, setIsDeviceLandscape] = useState<boolean>(() =>
    isViewportCurrentlyLandscape()
  );

  const embedUrl = buildSafeEmbedUrl(sourceType, externalVideoId, externalVideoUrl);
  const platformLabel = getExternalVideoLabel(sourceType);
  const isDrive = sourceType === 'google_drive';

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current !== null) {
      window.clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
  }, []);

  const restorePortraitOrientation = useCallback(async () => {
    clearReleaseTimer();
    setCssRotated(false);
    setIsLandscapeMode(false);
    userForcedLandscapeRef.current = false;

    if (!changedOrientationRef.current) return;
    changedOrientationRef.current = false;

    const nativeOk = await setNativeScreenOrientation('portrait');
    const orientation = (typeof screen !== 'undefined'
      ? screen.orientation
      : undefined) as ScreenOrientationWithLock | undefined;

    if (!nativeOk && orientation?.lock) {
      try {
        await orientation.lock('portrait');
      } catch {
        // Ignore on desktop / browsers that disallow lock
      }
    }

    // Release lock after snapping back to portrait so normal auto-rotate continues working
    releaseTimerRef.current = window.setTimeout(() => {
      void setNativeScreenOrientation('auto');
      try {
        orientation?.unlock?.();
      } catch {
        // Ignore unlock errors
      }
      releaseTimerRef.current = null;
    }, 500);
  }, [clearReleaseTimer]);

  const exitFullscreenIfActive = useCallback(async () => {
    try {
      if (document.fullscreenElement && document.fullscreenElement === containerRef.current) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore exit fullscreen errors on restricted WebViews
    }
  }, []);

  const enterFullscreenIfSupported = useCallback(async () => {
    const el = containerRef.current;
    if (!el || !el.requestFullscreen) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      }
    } catch {
      // Fallback CSS expanded overlay still fills viewport smoothly
    }
  }, []);

  const toggleExpand = useCallback(async () => {
    if (isExpanded) {
      setIsExpanded(false);
      await exitFullscreenIfActive();
      if (isLandscapeMode || cssRotated) {
        await restorePortraitOrientation();
      }
    } else {
      setIsExpanded(true);
      await enterFullscreenIfSupported();
    }
  }, [
    cssRotated,
    enterFullscreenIfSupported,
    exitFullscreenIfActive,
    isExpanded,
    isLandscapeMode,
    restorePortraitOrientation,
  ]);

  const toggleLandscapeMode = useCallback(async () => {
    if (isLandscapeMode || cssRotated) {
      setIsExpanded(false);
      await exitFullscreenIfActive();
      await restorePortraitOrientation();
      return;
    }

    clearReleaseTimer();
    userForcedLandscapeRef.current = true;
    changedOrientationRef.current = true;
    setIsExpanded(true);
    setIsLandscapeMode(true);

    // Request fullscreen first (Android Chrome requires fullscreen before orientation.lock succeeds)
    await enterFullscreenIfSupported();

    let locked = await setNativeScreenOrientation('landscape');

    if (!locked) {
      const orientation = (typeof screen !== 'undefined'
        ? screen.orientation
        : undefined) as ScreenOrientationWithLock | undefined;
      if (orientation?.lock) {
        try {
          await orientation.lock('landscape');
          locked = true;
        } catch {
          locked = false;
        }
      }
    }

    // Wait one tick to check if viewport actually rotated; if still portrait on mobile, rotate via CSS
    window.setTimeout(() => {
      const nowLandscape = isViewportCurrentlyLandscape();
      if (nowLandscape) {
        setCssRotated(false);
      } else if (!locked && isTouchDevice() && userForcedLandscapeRef.current) {
        setCssRotated(true);
      } else if (userForcedLandscapeRef.current && isTouchDevice()) {
        // Double-check shortly after on slower Android WebViews
        window.setTimeout(() => {
          if (!isViewportCurrentlyLandscape() && userForcedLandscapeRef.current) {
            setCssRotated(true);
          }
        }, 250);
      }
    }, 120);
  }, [
    clearReleaseTimer,
    cssRotated,
    enterFullscreenIfSupported,
    exitFullscreenIfActive,
    isLandscapeMode,
    restorePortraitOrientation,
  ]);

  const handleClose = useCallback(async () => {
    setIsExpanded(false);
    await exitFullscreenIfActive();
    await restorePortraitOrientation();
    onClose?.();
  }, [exitFullscreenIfActive, onClose, restorePortraitOrientation]);

  // Listen for browser fullscreen exit (e.g. hardware Back / Esc)
  useEffect(() => {
    const onFsChange = () => {
      const isActive = document.fullscreenElement === containerRef.current;
      if (!isActive && !userForcedLandscapeRef.current && !cssRotated) {
        setIsExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [cssRotated]);

  // Respond smoothly when user physically tilts phone left/right
  useEffect(() => {
    const handleViewportChange = () => {
      const land = isViewportCurrentlyLandscape();
      setIsDeviceLandscape(land);
      if (land) {
        // Physical rotation succeeded — never double-rotate with CSS
        setCssRotated(false);
      } else if (!userForcedLandscapeRef.current) {
        setCssRotated(false);
        setIsLandscapeMode(false);
      }
    };

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
    };
  }, []);

  // Desktop keyboard shortcut: F toggles expand (like YouTube), Escape exits
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleExpand();
      } else if (e.key === 'Escape' && (isExpanded || isLandscapeMode || cssRotated)) {
        e.preventDefault();
        setIsExpanded(false);
        void exitFullscreenIfActive();
        void restorePortraitOrientation();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cssRotated,
    exitFullscreenIfActive,
    isExpanded,
    isLandscapeMode,
    restorePortraitOrientation,
    toggleExpand,
  ]);

  // Always restore orientation and exit fullscreen when player unmounts
  useEffect(() => {
    return () => {
      clearReleaseTimer();
      if (changedOrientationRef.current) {
        void setNativeScreenOrientation('portrait');
        const orientation = (typeof screen !== 'undefined'
          ? screen.orientation
          : undefined) as ScreenOrientationWithLock | undefined;
        try {
          orientation?.unlock?.();
        } catch {
          // Ignore unlock errors
        }
        window.setTimeout(() => {
          void setNativeScreenOrientation('auto');
        }, 450);
      }
      if (document.fullscreenElement === containerRef.current) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [clearReleaseTimer]);

  const showExpanded = isExpanded || isLandscapeMode || cssRotated;
  const activeLandscapeLabel = isLandscapeMode || cssRotated || (showExpanded && isDeviceLandscape);

  const containerClass = cssRotated
    ? 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 w-[100dvh] h-[100dvw] z-[120] bg-black text-white flex flex-col overflow-hidden rounded-none border-0 shadow-none'
    : showExpanded
      ? 'fixed inset-0 w-screen h-[100dvh] z-[120] bg-black text-white flex flex-col overflow-hidden rounded-none border-0 shadow-none'
      : 'rounded-3xl overflow-hidden bg-slate-950 text-white border border-white/15 shadow-2xl flex flex-col';

  return (
    <div ref={containerRef} className={containerClass}>
      {/* Top Bar */}
      <div
        className={`bg-[#0B0C0E]/95 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 ${
          showExpanded ? 'px-3 py-2' : 'px-3.5 sm:px-5 py-3'
        }`}
        style={showExpanded ? { paddingTop: 'max(0.5rem, env(safe-area-inset-top))' } : undefined}
      >
        <div className="flex items-center gap-2 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={() => void handleClose()}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full bg-white text-[#141416] hover:bg-[#ECEAE3] text-[11px] sm:text-xs font-extrabold shrink-0 transition-colors"
              aria-label="رجوع"
            >
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              <span>رجوع</span>
            </button>
          )}
          <span
            className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-extrabold shrink-0 ${
              isDrive
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                : 'bg-red-500/20 text-red-300 border border-red-400/30'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            {platformLabel}
          </span>
          {!showExpanded && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E85D3F]/15 text-[#FF8A6E] text-[11px] font-bold shrink-0">
              <BookOpen className="w-3 h-3" />
              {subject}
            </span>
          )}
          <h3 className="font-extrabold text-xs sm:text-sm md:text-base truncate">{title}</h3>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!showExpanded && (
            <span className="hidden lg:inline text-xs text-slate-300 ml-1">{teacherName}</span>
          )}

          {/* Landscape / Portrait toggle button */}
          <button
            type="button"
            onClick={() => void toggleLandscapeMode()}
            title={
              activeLandscapeLabel
                ? 'العودة إلى الوضع الرأسي الطبيعي'
                : 'تكبير وتدوير الشاشة أفقياً (يمين / شمال)'
            }
            aria-label={activeLandscapeLabel ? 'العودة للوضع الرأسي' : 'عرض أفقي'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-extrabold transition-colors ${
              activeLandscapeLabel
                ? 'bg-[#E85D3F] hover:bg-[#F07154] text-slate-950'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {activeLandscapeLabel ? (
              <>
                <Smartphone className="w-3.5 h-3.5" />
                <span>رأسي</span>
              </>
            ) : (
              <>
                <RotateCw className="w-3.5 h-3.5" />
                <span>أفقي</span>
              </>
            )}
          </button>

          {/* Expand / Collapse button (matches YouTube F shortcut) */}
          <button
            type="button"
            onClick={() => void toggleExpand()}
            title={showExpanded ? 'تصغير الفيديو (F)' : 'تكبير الفيديو لملء الشاشة (F)'}
            aria-label={showExpanded ? 'تصغير الفيديو' : 'تكبير الفيديو'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] sm:text-xs font-bold transition-colors"
          >
            {showExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">تصغير</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">تكبير</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Embedded In-App Video Frame (No External Links / No Popups) */}
      <div className={showExpanded ? 'relative flex-1 w-full bg-black min-h-0' : 'relative w-full aspect-video bg-black'}>
        <SafeInAppVideoFrame embedUrl={embedUrl} title={title} isDrive={isDrive} />
      </div>

      {/* Summary Footer (Hidden while expanded/landscape to maximize video area) */}
      {!showExpanded && (
        <div className="px-4 sm:px-5 py-3 bg-slate-900/90 border-t border-white/10 space-y-2">
          {summary && (
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{summary}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {isDrive
                ? 'عرض حصري داخل المنصة فقط. لو ظهرت رسالة إذن، يرجى من المعلم ضبط المشاركة على "أي شخص لديه الرابط — عارض".'
                : 'عرض حصري داخل المنصة فقط — يمكنك الضغط على "أفقي" أو زر (F) للتكبير والتصغير.'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
