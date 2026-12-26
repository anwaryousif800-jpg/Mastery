import React, { useRef, useState } from 'react';
import { BookOpen, ExternalLink, Maximize2, Minimize2, X, AlertCircle } from 'lucide-react';
import { buildSafeEmbedUrl, getExternalVideoLabel } from '../lib/videoEmbed';
import { LessonSourceType } from '../types';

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
  const [isFullscreen, setIsFullscreen] = useState(false);

  const embedUrl = buildSafeEmbedUrl(sourceType, externalVideoId, externalVideoUrl);
  const platformLabel = getExternalVideoLabel(sourceType);
  const isDrive = sourceType === 'google_drive';

  async function toggleFullscreen() {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      // Ignore fullscreen denial on restricted WebViews
    }
  }

  return (
    <div
      ref={containerRef}
      className="rounded-3xl overflow-hidden bg-slate-950 text-white border border-white/15 shadow-2xl flex flex-col"
    >
      {/* Top Bar */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-900/95 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold shrink-0 ${
              isDrive
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                : 'bg-red-500/20 text-red-300 border border-red-400/30'
            }`}
          >
            {platformLabel}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 text-[11px] font-bold shrink-0">
            <BookOpen className="w-3 h-3" />
            {subject}
          </span>
          <h3 className="font-extrabold text-sm sm:text-base truncate">{title}</h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden md:inline text-xs text-slate-300">{teacherName}</span>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
            aria-label={isFullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              إغلاق
            </button>
          )}
        </div>
      </div>

      {/* Embedded 16:9 In-App Video Frame */}
      <div className="relative w-full aspect-video bg-black">
        {embedUrl ? (
          <iframe
            src={embedUrl}
            title={title}
            className="absolute inset-0 w-full h-full border-0"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center gap-3 text-slate-300">
            <AlertCircle className="w-10 h-10 text-amber-400" />
            <p className="text-sm font-bold">
              تعذر تحميل رابط الفيديو. تأكد من صحة رابط YouTube أو Google Drive.
            </p>
          </div>
        )}
      </div>

      {/* Summary & Helpful Tip Footer */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-900/90 border-t border-white/10 space-y-2.5">
        {summary && (
          <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">{summary}</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            {isDrive
              ? 'ملاحظة: لو ظهرت رسالة "تحتاج إلى إذن"، يرجى من المعلم ضبط مشاركة الملف في Google Drive على "أي شخص لديه الرابط (عارض)".'
              : 'يتم عرض الفيديو مباشرة داخل التطبيق دون استهلاك مساحة قاعدة البيانات.'}
          </span>
          {externalVideoUrl && (
            <a
              href={externalVideoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 font-bold shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              فتح في {platformLabel}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
