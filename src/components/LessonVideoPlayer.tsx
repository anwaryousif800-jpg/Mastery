import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  ChevronRight,
  ChevronLeft,
  Volume2,
  VolumeX,
  Download,
  Maximize2,
  Minimize2,
  Loader2,
  Sparkles,
  BookOpen,
  RotateCcw,
  Briefcase,
  Image as ImageIcon,
  ArrowRight,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { resolveApiUrl } from '../lib/api';
import { saveExportedFile } from '../lib/fileDownload';
import { sceneSvgToDataUrl } from '../lib/sceneSvg';
import { LessonAccent, LessonSlide, LessonVoice } from '../types';
import {
  LessonDiagram,
  SlideThemeIcon,
  drawLessonDiagramOnCanvas,
  hasSlideDiagram,
} from './LessonDiagram';

interface LessonVideoPlayerProps {
  title: string;
  subject: string;
  teacherName: string;
  voice: LessonVoice;
  slides: LessonSlide[];
  onClose?: () => void;
}

const ACCENT_THEMES: Record<
  LessonAccent,
  {
    bgGradient: string;
    border: string;
    badge: string;
    dot: string;
    keyBg: string;
    canvasFrom: string;
    canvasTo: string;
    canvasAccent: string;
  }
> = {
  sky: {
    bgGradient: 'from-slate-950 via-[#15181F] to-slate-900',
    border: 'border-[#E85D3F]/30',
    badge: 'bg-[#E85D3F]/20 text-[#FFD0C4] border-[#E85D3F]/30',
    dot: 'bg-[#F07154]',
    keyBg: 'bg-[#E85D3F]/15 border-[#E85D3F]/30 text-[#FFE6DF]',
    canvasFrom: '#0c192c',
    canvasTo: '#082f49',
    canvasAccent: '#38bdf8',
  },
  teal: {
    bgGradient: 'from-slate-950 via-[#15181F] to-slate-900',
    border: 'border-[#E85D3F]/30',
    badge: 'bg-[#E85D3F]/15 dark:bg-[#B8F25A]/18 text-[#C9462B] dark:text-[#B8F25A] border-[#E85D3F]/30',
    dot: 'bg-[#FF8A2B]',
    keyBg: 'bg-[#E85D3F]/12 dark:bg-[#B8F25A]/15 border-[#E85D3F]/25 text-[#141416] dark:text-[#EEFCD0]',
    canvasFrom: '#0b1c1f',
    canvasTo: '#115e59',
    canvasAccent: '#2dd4bf',
  },
  indigo: {
    bgGradient: 'from-slate-950 via-indigo-950 to-slate-900',
    border: 'border-indigo-400/30',
    badge: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/30',
    dot: 'bg-indigo-400',
    keyBg: 'bg-indigo-500/15 border-indigo-400/30 text-indigo-100',
    canvasFrom: '#11122e',
    canvasTo: '#1e1b4b',
    canvasAccent: '#818cf8',
  },
  amber: {
    bgGradient: 'from-slate-950 via-amber-950/90 to-slate-900',
    border: 'border-amber-400/30',
    badge: 'bg-amber-500/20 text-amber-200 border-amber-400/30',
    dot: 'bg-amber-400',
    keyBg: 'bg-amber-500/15 border-amber-400/30 text-amber-100',
    canvasFrom: '#1f1608',
    canvasTo: '#451a03',
    canvasAccent: '#fbbf24',
  },
  emerald: {
    bgGradient: 'from-slate-950 via-emerald-950 to-slate-900',
    border: 'border-emerald-400/30',
    badge: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
    dot: 'bg-emerald-400',
    keyBg: 'bg-emerald-500/15 border-emerald-400/30 text-emerald-100',
    canvasFrom: '#071f17',
    canvasTo: '#064e3b',
    canvasAccent: '#34d399',
  },
  rose: {
    bgGradient: 'from-slate-950 via-rose-950 to-slate-900',
    border: 'border-rose-400/30',
    badge: 'bg-rose-500/20 text-rose-200 border-rose-400/30',
    dot: 'bg-rose-400',
    keyBg: 'bg-rose-500/15 border-rose-400/30 text-rose-100',
    canvasFrom: '#230d16',
    canvasTo: '#4c0519',
    canvasAccent: '#fb7185',
  },
};

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function wrapArabicText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadSceneImage(sceneSvg?: string): Promise<HTMLImageElement | null> {
  if (!sceneSvg) return Promise.resolve(null);
  const url = sceneSvgToDataUrl(sceneSvg);
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function renderSlideToCanvas(
  ctx: CanvasRenderingContext2D,
  slide: LessonSlide,
  slideIdx: number,
  totalSlides: number,
  lessonTitle: string,
  subject: string,
  teacherName: string,
  progress: number,
  sceneImage: HTMLImageElement | null = null
) {
  const W = 1280;
  const H = 720;
  const theme = ACCENT_THEMES[slide.visualAccent] || ACCENT_THEMES.sky;

  ctx.save();
  ctx.direction = 'rtl';

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.canvasFrom);
  grad.addColorStop(1, theme.canvasTo);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle geometric glow orbs
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = theme.canvasAccent;
  ctx.beginPath();
  ctx.arc(220, 140, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(1100, 620, 260, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Header strip
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.font = 'bold 24px "Cairo", "Tajawal", sans-serif';
  ctx.fillText(`إتقان · ${subject} · ${teacherName}`, W - 64, 62);

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.canvasAccent;
  ctx.font = 'bold 22px "Cairo", "Tajawal", sans-serif';
  ctx.fillText(`${slideIdx + 1} / ${totalSlides}`, 64, 62);

  // Divider line
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(64, 86, W - 128, 2);

  const showDiagram = hasSlideDiagram(slide);
  const showVisualPanel = showDiagram || Boolean(sceneImage);
  const contentRight = W - 64;
  const contentLeft = showVisualPanel ? 560 : 64;
  const contentWidth = contentRight - contentLeft;

  // Slide title (animated fade/slide in)
  const titleAlpha = Math.min(1, progress / 0.14);
  ctx.save();
  ctx.globalAlpha = titleAlpha;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = showVisualPanel
    ? '800 36px "Cairo", "Tajawal", sans-serif'
    : '800 44px "Cairo", "Tajawal", sans-serif';
  const titleLines = wrapArabicText(ctx, slide.title, contentWidth - 10).slice(0, 2);
  let y = 148 + (1 - titleAlpha) * 14;
  for (const line of titleLines) {
    ctx.fillText(line, contentRight, y);
    y += showVisualPanel ? 48 : 58;
  }
  ctx.restore();

  // Bullet points (progressive kinetic reveal)
  let bulletY = Math.max(showDiagram ? 232 : 255, y + 18);
  const bullets = slide.bulletPoints.slice(0, 4);
  bullets.forEach((bullet, bIdx) => {
    const startThreshold = 0.08 + bIdx * (0.48 / Math.max(1, bullets.length));
    const localAlpha = Math.max(0, Math.min(1, (progress - startThreshold) / 0.14));
    if (localAlpha <= 0.02) return;

    ctx.save();
    ctx.globalAlpha = localAlpha;
    const offset = (1 - localAlpha) * 16;
    ctx.fillStyle = theme.canvasAccent;
    ctx.beginPath();
    ctx.arc(contentRight - 10, bulletY - 10 + offset, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'right';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = showDiagram
      ? '600 22px "Cairo", "Tajawal", sans-serif'
      : '600 28px "Cairo", "Tajawal", sans-serif';
    const bLines = wrapArabicText(ctx, bullet, contentWidth - 36).slice(0, 2);
    for (const line of bLines) {
      ctx.fillText(line, contentRight - 28, bulletY + offset);
      bulletY += showDiagram ? 32 : 40;
    }
    bulletY += showDiagram ? 10 : 16;
    ctx.restore();
  });

  // Left Visual panel (RTL): AI-generated real-world scene and/or animated diagram
  if (sceneImage) {
    const imgAlpha = Math.max(0.15, Math.min(1, progress / 0.18));
    const panelX = 56;
    const panelW = 480;
    const panelY = showDiagram ? 114 : 185;
    const panelH = showDiagram ? 270 : 300;
    ctx.save();
    ctx.globalAlpha = imgAlpha;
    drawRoundedRect(ctx, panelX, panelY, panelW, panelH, 20);
    ctx.clip();
    const zoom = 1 + progress * 0.06;
    const drawW = panelW * zoom;
    const drawH = panelH * zoom;
    const dx = panelX - (drawW - panelW) / 2;
    const dy = panelY - (drawH - panelH) / 2;
    ctx.drawImage(sceneImage, dx, dy, drawW, drawH);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = imgAlpha;
    drawRoundedRect(ctx, panelX, panelY, panelW, panelH, 20);
    ctx.strokeStyle = theme.canvasAccent;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Small caption badge
    drawRoundedRect(ctx, panelX + panelW - 146, panelY + 12, 134, 28, 14);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px "Cairo", "Tajawal", sans-serif';
    ctx.fillText('مشهد واقعي', panelX + panelW - 79, panelY + 31);
    ctx.restore();

    if (showDiagram) {
      drawLessonDiagramOnCanvas(ctx, slide, theme.canvasAccent, 56, 398, 480, 212, progress);
    }
  } else if (showDiagram) {
    drawLessonDiagramOnCanvas(ctx, slide, theme.canvasAccent, 56, 114, 480, 496, progress);
  }

  // Real-world / workplace scenario card OR key concept card
  const hasScenario = Boolean(slide.realWorldScenario?.situation);
  if (hasScenario) {
    const scAlpha = Math.max(0, Math.min(1, (progress - 0.30) / 0.18));
    if (scAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = scAlpha;
      const cardY = 446;
      const cardH = 164;
      drawRoundedRect(ctx, contentLeft, cardY, contentWidth, cardH, 20);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillStyle = '#fcd34d';
      ctx.font = '800 18px "Cairo", "Tajawal", sans-serif';
      const ctxLabel = slide.realWorldScenario?.context
        ? `موقف من أرض الواقع · ${slide.realWorldScenario.context}`
        : 'موقف من أرض الواقع وبيئة العمل';
      ctx.fillText(ctxLabel.slice(0, 46), contentRight - 20, cardY + 30);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 18px "Cairo", "Tajawal", sans-serif';
      const sLines = wrapArabicText(ctx, slide.realWorldScenario!.situation, contentWidth - 40).slice(0, 3);
      let sy = cardY + 60;
      for (const line of sLines) {
        ctx.fillText(line, contentRight - 20, sy);
        sy += 26;
      }

      if (slide.realWorldScenario?.outcome) {
        ctx.fillStyle = '#6ee7b7';
        ctx.font = '700 16px "Cairo", "Tajawal", sans-serif';
        ctx.fillText(
          `النتيجة: ${slide.realWorldScenario.outcome}`.slice(0, 62),
          contentRight - 20,
          cardY + cardH - 18
        );
      }
      ctx.restore();
    }
  } else if (slide.keyConcept) {
    const keyAlpha = Math.max(0, Math.min(1, (progress - 0.35) / 0.18));
    if (keyAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = keyAlpha;
      const cardY = 505;
      const cardH = 104;
      drawRoundedRect(ctx, contentLeft, cardY, contentWidth, cardH, 20);
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.fill();
      ctx.strokeStyle = theme.canvasAccent;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillStyle = theme.canvasAccent;
      ctx.font = '800 21px "Cairo", "Tajawal", sans-serif';
      ctx.fillText('فكرة محورية', contentRight - 24, cardY + 34);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 22px "Cairo", "Tajawal", sans-serif';
      const kLines = wrapArabicText(ctx, slide.keyConcept, contentWidth - 48).slice(0, 2);
      let ky = cardY + 68;
      for (const line of kLines) {
        ctx.fillText(line, contentRight - 24, ky);
        ky += 30;
      }
      ctx.restore();
    }
  }

  // Subtitle strip
  ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
  ctx.fillRect(0, H - 82, W, 82);

  // Subtle lesson footer progress
  const overallProgress = (slideIdx + progress) / Math.max(1, totalSlides);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(0, H - 82, W, 4);
  ctx.fillStyle = theme.canvasAccent;
  ctx.fillRect(W - W * overallProgress, H - 82, W * overallProgress, 4);

  // Dynamic subtitle chunk
  const words = slide.narrationScript.split(/\s+/).filter(Boolean);
  const chunkSize = 12;
  const totalChunks = Math.max(1, Math.ceil(words.length / chunkSize));
  const chunkIdx = Math.min(totalChunks - 1, Math.floor(progress * totalChunks));
  const caption = words.slice(chunkIdx * chunkSize, (chunkIdx + 1) * chunkSize).join(' ');

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 24px "Cairo", "Tajawal", sans-serif';
  ctx.fillText(caption || lessonTitle, W / 2, H - 32);

  ctx.restore();
}

export function LessonVideoPlayer({
  title,
  subject,
  teacherName,
  voice,
  slides,
  onClose,
}: LessonVideoPlayerProps) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [slideProgress, setSlideProgress] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [audioFallbackNotice, setAudioFallbackNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const [visualTab, setVisualTab] = useState<'scene' | 'diagram'>('scene');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCacheRef = useRef<Map<string, { blobUrl: string; base64: string }>>(new Map());
  const timerRef = useRef<number | null>(null);
  const speechFallbackRef = useRef(false);
  const playSessionRef = useRef(0);

  const safeSlides = slides.length > 0 ? slides : [];
  const currentSlide = safeSlides[slideIdx] || safeSlides[0];
  const currentSceneUrl = currentSlide?.sceneSvg ? sceneSvgToDataUrl(currentSlide.sceneSvg) : '';
  const showDiagramTab = hasSlideDiagram(currentSlide);
  const hasVisualPanel = Boolean(currentSceneUrl) || showDiagramTab;
  const activeVisualTab: 'scene' | 'diagram' =
    currentSceneUrl && showDiagramTab ? visualTab : currentSceneUrl ? 'scene' : 'diagram';
  const theme = ACCENT_THEMES[currentSlide?.visualAccent || 'sky'] || ACCENT_THEMES.sky;

  const stopPlayback = useCallback(() => {
    playSessionRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.ontimeupdate = null;
    }
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors
      }
    }
    speechFallbackRef.current = false;
    setLoadingAudio(false);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      audioCacheRef.current.forEach((entry) => {
        try {
          URL.revokeObjectURL(entry.blobUrl);
        } catch {
          // Ignore
        }
      });
      audioCacheRef.current.clear();
    };
  }, [stopPlayback]);

  // Reset slide index if slides list shrinks
  useEffect(() => {
    if (slideIdx >= safeSlides.length) {
      setSlideIdx(0);
      setSlideProgress(0);
    }
  }, [safeSlides.length, slideIdx]);

  const fetchSlideAudio = useCallback(
    async (text: string): Promise<{ blobUrl: string; base64: string } | null> => {
      const cleanText = text.trim();
      if (!cleanText) return null;
      const cacheKey = `${voice}:${cleanText}`;
      const existing = audioCacheRef.current.get(cacheKey);
      if (existing) return existing;

      try {
        const user = auth.currentUser;
        if (!user) return null;
        const idToken = await user.getIdToken();
        const apiEndpoint = await resolveApiUrl('/api/ai/lesson-tts');
        const resp = await fetch(apiEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ text: cleanText, voice }),
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as { audioBase64?: string; mimeType?: string };
        if (!data.audioBase64) return null;
        const ab = base64ToArrayBuffer(data.audioBase64);
        const blob = new Blob([ab], { type: data.mimeType || 'audio/wav' });
        const blobUrl = URL.createObjectURL(blob);
        const entry = { blobUrl, base64: data.audioBase64 };
        audioCacheRef.current.set(cacheKey, entry);
        return entry;
      } catch {
        return null;
      }
    },
    [voice]
  );

  const playSlide = useCallback(
    async (index: number) => {
      stopPlayback();
      const target = safeSlides[index];
      if (!target) return;

      const session = playSessionRef.current;
      setSlideProgress(0);
      setAudioFallbackNotice('');
      setLoadingAudio(true);

      const advanceNext = () => {
        if (playSessionRef.current !== session) return;
        setSlideProgress(1);
        if (index + 1 < safeSlides.length) {
          setSlideIdx(index + 1);
        } else {
          setPlaying(false);
        }
      };

      const audioData = await fetchSlideAudio(target.narrationScript);
      if (playSessionRef.current !== session) return;
      setLoadingAudio(false);

      // Preload next slide quietly
      if (index + 1 < safeSlides.length) {
        void fetchSlideAudio(safeSlides[index + 1].narrationScript);
      }

      if (audioData) {
        if (!audioRef.current) {
          audioRef.current = new Audio();
        }
        const audio = audioRef.current;
        audio.src = audioData.blobUrl;
        audio.muted = muted;
        audio.playbackRate = speed;
        audio.ontimeupdate = () => {
          if (playSessionRef.current !== session) return;
          if (audio.duration && Number.isFinite(audio.duration)) {
            setSlideProgress(Math.min(1, audio.currentTime / audio.duration));
          }
        };
        audio.onended = advanceNext;
        try {
          await audio.play();
          return;
        } catch {
          // Fall through to browser fallback
        }
      }

      // Graceful fallback: Web Speech Arabic narration + timed progress
      setAudioFallbackNotice('تم تشغيل الشرح التلقائي الاحتياطي مؤقتاً');
      const durationMs = Math.max(6000, ((target.suggestedDurationSec || 14) * 1000) / speed);
      const startedAt = Date.now();

      if (!muted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utter = new SpeechSynthesisUtterance(target.narrationScript);
          utter.lang = 'ar-EG';
          utter.rate = Math.max(0.7, Math.min(1.5, speed));
          speechFallbackRef.current = true;
          utter.onend = () => {
            if (playSessionRef.current === session && speechFallbackRef.current) {
              if (timerRef.current) {
                window.clearInterval(timerRef.current);
                timerRef.current = null;
              }
              advanceNext();
            }
          };
          window.speechSynthesis.speak(utter);
        } catch {
          // Timer-only fallback
        }
      }

      timerRef.current = window.setInterval(() => {
        if (playSessionRef.current !== session) return;
        const pct = Math.min(1, (Date.now() - startedAt) / durationMs);
        setSlideProgress(pct);
        if (pct >= 1) {
          if (timerRef.current) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
          }
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            try {
              window.speechSynthesis.cancel();
            } catch {
              // Ignore
            }
          }
          advanceNext();
        }
      }, 100);
    },
    [fetchSlideAudio, muted, safeSlides, speed, stopPlayback]
  );

  // Trigger audio whenever playing changes or slideIdx advances while playing
  useEffect(() => {
    if (playing) {
      void playSlide(slideIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, slideIdx]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  const handleTogglePlay = () => {
    if (playing) {
      stopPlayback();
      setPlaying(false);
    } else {
      setPlaying(true);
    }
  };

  const handleGoToSlide = (targetIdx: number) => {
    const clamped = Math.max(0, Math.min(safeSlides.length - 1, targetIdx));
    stopPlayback();
    setSlideIdx(clamped);
    setSlideProgress(0);
    if (playing) {
      setTimeout(() => void playSlide(clamped), 30);
    }
  };

  const handleReplay = () => {
    stopPlayback();
    setSlideIdx(0);
    setSlideProgress(0);
    setPlaying(true);
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await containerRef.current.requestFullscreen();
        setFullscreen(true);
      } else {
        await document.exitFullscreen();
        setFullscreen(false);
      }
    } catch {
      // Ignore fullscreen denial on mobile WebViews
    }
  };

  useEffect(() => {
    const onFsChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopPlayback();
        setPlaying(false);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, stopPlayback]);

  // Export animated RTL Arabic video (.webm) using Canvas + AudioContext + MediaRecorder
  const handleExportVideo = async () => {
    if (exporting || safeSlides.length === 0) return;
    if (typeof MediaRecorder === 'undefined') {
      setExportStatus('متصفحك الحالي لا يدعم تصدير الفيديو المباشر. يمكنك تشغيل الدرس مباشرة.');
      return;
    }

    stopPlayback();
    setPlaying(false);
    setExporting(true);
    setExportProgress(2);
    setExportStatus('جاري تجهيز الصوت العربي لكل شريحة...');

    let audioCtx: AudioContext | null = null;
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      audioCtx = AudioContextCtor ? new AudioContextCtor() : null;
      const decodedBuffers: Array<AudioBuffer | null> = [];

      for (let i = 0; i < safeSlides.length; i++) {
        setExportStatus(`جاري توليد صوت الشريحة ${i + 1} من ${safeSlides.length}...`);
        setExportProgress(Math.round(5 + ((i + 1) / safeSlides.length) * 35));
        const audioData = await fetchSlideAudio(safeSlides[i].narrationScript);
        if (audioData && audioCtx) {
          try {
            const ab = base64ToArrayBuffer(audioData.base64);
            const buf = await audioCtx.decodeAudioData(ab.slice(0));
            decodedBuffers.push(buf);
          } catch {
            decodedBuffers.push(null);
          }
        } else {
          decodedBuffers.push(null);
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('CANVAS_UNSUPPORTED');

      const canvasStream = canvas.captureStream(30);
      let combinedStream: MediaStream = canvasStream;
      let audioDest: MediaStreamAudioDestinationNode | null = null;

      if (audioCtx) {
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        audioDest = audioCtx.createMediaStreamDestination();
        combinedStream = new MediaStream([
          ...canvasStream.getVideoTracks(),
          ...audioDest.stream.getAudioTracks(),
        ]);
      }

      const preferredTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || 'video/webm';
      const recorder = new MediaRecorder(combinedStream, {
        mimeType,
        videoBitsPerSecond: 2_500_000,
      });

      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const recordingDone = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
        recorder.onerror = () => reject(new Error('RECORDER_ERROR'));
      });

      recorder.start(250);

      const preloadedSceneImages = await Promise.all(
        safeSlides.map((s) => loadSceneImage(s.sceneSvg))
      );

      for (let i = 0; i < safeSlides.length; i++) {
        const s = safeSlides[i];
        const buf = decodedBuffers[i];
        const sceneImg = preloadedSceneImages[i] || null;
        const slideDurationMs = buf
          ? Math.max(2500, Math.ceil(buf.duration * 1000) + 450)
          : Math.max(6000, (s.suggestedDurationSec || 12) * 1000);

        setExportStatus(`جاري تسجيل الفيديو (${i + 1}/${safeSlides.length})...`);

        if (buf && audioCtx && audioDest) {
          const src = audioCtx.createBufferSource();
          src.buffer = buf;
          src.connect(audioDest);
          src.start();
        }

        const startTs = performance.now();
        await new Promise<void>((resolve) => {
          const tick = () => {
            const elapsed = performance.now() - startTs;
            const localProgress = Math.min(1, elapsed / slideDurationMs);
            renderSlideToCanvas(
              ctx,
              s,
              i,
              safeSlides.length,
              title,
              subject,
              teacherName,
              localProgress,
              sceneImg
            );
            setExportProgress(
              Math.min(98, Math.round(40 + ((i + localProgress) / safeSlides.length) * 58))
            );
            if (elapsed >= slideDurationMs) {
              resolve();
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        });
      }

      recorder.stop();
      const videoBlob = await recordingDone;
      const safeName = title.replace(/[^\u0600-\u06FFa-zA-Z0-9_\-\s]/g, '').trim().slice(0, 48) || 'lesson';
      const saved = await saveExportedFile({
        filename: `${safeName}.webm`,
        mimeType: 'video/webm',
        blob: videoBlob,
      });

      setExportProgress(100);
      setExportStatus(saved.message || 'تم تحميل الفيديو التعليمي بنجاح!');
    } catch {
      setExportStatus('تعذر تصدير ملف الفيديو على هذا الجهاز. يمكنك تشغيل الدرس مباشرة بصوت عربي.');
    } finally {
      if (audioCtx) {
        await audioCtx.close().catch(() => {});
      }
      setExporting(false);
    }
  };

  if (!currentSlide) return null;

  // Compute active subtitle slice synced to progress
  const scriptWords = currentSlide.narrationScript.split(/\s+/).filter(Boolean);
  const captionChunkSize = 14;
  const totalCaptionChunks = Math.max(1, Math.ceil(scriptWords.length / captionChunkSize));
  const captionIdx = Math.min(
    totalCaptionChunks - 1,
    Math.floor(slideProgress * totalCaptionChunks)
  );
  const activeCaption = scriptWords
    .slice(captionIdx * captionChunkSize, (captionIdx + 1) * captionChunkSize)
    .join(' ');

  const overallPercent =
    safeSlides.length > 0 ? ((slideIdx + slideProgress) / safeSlides.length) * 100 : 0;

  return (
    <div
      ref={containerRef}
      dir="rtl"
      className={`w-full h-full sm:h-auto sm:max-h-[90dvh] rounded-none sm:rounded-3xl overflow-hidden border-0 sm:border ${theme.border} bg-gradient-to-br ${theme.bgGradient} text-white shadow-2xl flex flex-col`}
    >
      {/* Pinned Top Bar with Prominent Back Button */}
      <div className="shrink-0 z-20 flex items-center justify-between gap-2 px-3.5 sm:px-5 py-3 border-b border-white/12 bg-[#0B0C0E]/92 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={() => {
                stopPlayback();
                setPlaying(false);
                onClose();
              }}
              aria-label="رجوع"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full bg-white text-[#141416] hover:bg-[#ECEAE3] text-xs font-extrabold shrink-0 shadow-sm transition-colors"
            >
              <ArrowRight className="w-4 h-4 shrink-0" />
              <span>رجوع</span>
            </button>
          )}
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${theme.badge} shrink-0`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            {subject}
          </span>
          <h3 className="font-extrabold text-xs sm:text-base truncate">{title}</h3>
        </div>
        <div className="flex items-center gap-2 shrink-0 text-xs text-slate-300">
          <span className="hidden md:inline">{teacherName}</span>
          <span className="font-mono tabular-nums px-2.5 py-1 rounded-full bg-white/10 text-white font-bold text-[11px]">
            {slideIdx + 1} / {safeSlides.length}
          </span>
        </div>
      </div>

      {/* Scrollable Animated Slide Stage */}
      <div className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-8 flex flex-col justify-between">
        {/* Decorative background light */}
        <div
          className={`pointer-events-none absolute -top-20 -left-20 w-72 h-72 rounded-full opacity-15 blur-3xl ${theme.dot}`}
        />
        <div
          className={`pointer-events-none absolute -bottom-24 -right-16 w-80 h-80 rounded-full opacity-10 blur-3xl ${theme.dot}`}
        />

        <div
          className={`relative z-10 my-auto grid gap-5 items-start ${
            hasVisualPanel ? 'lg:grid-cols-12' : 'grid-cols-1'
          }`}
          key={slideIdx}
        >
          {/* Main Explanation Column */}
          <div className={hasVisualPanel ? 'lg:col-span-7 space-y-4' : 'space-y-5'}>
            <div className="flex items-center gap-2 text-xs font-bold text-slate-300 flex-wrap">
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                style={{ backgroundColor: `${theme.canvasAccent}24`, color: theme.canvasAccent }}
              >
                <SlideThemeIcon icon={currentSlide.visualIcon} className="w-4 h-4" />
              </span>
              <span className={`w-2 h-2 rounded-full ${theme.dot} ${playing ? 'animate-pulse' : ''}`} />
              <span>الشريحة {slideIdx + 1}</span>
              {loadingAudio && (
                <span className="inline-flex items-center gap-1 text-[#FF8A6E] ms-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  جاري تجهيز الصوت العربي...
                </span>
              )}
            </div>

            <h2 className="text-2xl sm:text-3xl font-extrabold leading-snug text-white">
              {currentSlide.title}
            </h2>

            <ul className="space-y-2.5 pt-1">
              {currentSlide.bulletPoints.map((bullet, bIdx) => {
                const revealPoint =
                  !playing ||
                  slideProgress >=
                    0.05 + bIdx * (0.45 / Math.max(1, currentSlide.bulletPoints.length));
                return (
                  <li
                    key={bIdx}
                    className={`flex items-start gap-3 text-sm sm:text-base font-semibold text-slate-100 transition-all duration-500 ${
                      revealPoint ? 'opacity-100 translate-y-0' : 'opacity-25 translate-y-2'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${theme.dot} mt-2 shrink-0`} />
                    <span className="leading-relaxed">{bullet}</span>
                  </li>
                );
              })}
            </ul>

            {currentSlide.realWorldScenario?.situation && (
              <div
                className={`mt-3 rounded-2xl p-4 border border-amber-400/40 bg-amber-500/12 space-y-2 transition-all duration-500 ${
                  !playing || slideProgress >= 0.25
                    ? 'opacity-100 translate-y-0'
                    : 'opacity-25 translate-y-2'
                }`}
              >
                <div className="flex items-center gap-2 text-amber-300 text-xs font-extrabold">
                  <Briefcase className="w-4 h-4 shrink-0" />
                  <span>موقف من أرض الواقع</span>
                  {currentSlide.realWorldScenario.context && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[10px]">
                      {currentSlide.realWorldScenario.context}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm font-semibold text-slate-100 leading-relaxed">
                  {currentSlide.realWorldScenario.situation}
                </p>
                {currentSlide.realWorldScenario.outcome && (
                  <p className="text-[11.5px] font-bold text-emerald-300 pt-1 border-t border-amber-300/20">
                    النتيجة العملية: {currentSlide.realWorldScenario.outcome}
                  </p>
                )}
              </div>
            )}

            {currentSlide.keyConcept && (
              <div className={`mt-2 rounded-2xl p-3.5 border ${theme.keyBg} flex items-start gap-3`}>
                <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-[10.5px] font-extrabold opacity-85">فكرة محورية</p>
                  <p className="text-xs sm:text-sm font-bold leading-relaxed">
                    {currentSlide.keyConcept}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* AI Real-World Scene & Animated Illustrative Diagram Column */}
          {hasVisualPanel && (
            <div className="lg:col-span-5 space-y-2.5">
              {currentSceneUrl && showDiagramTab && (
                <div className="inline-flex items-center gap-1 rounded-xl bg-white/10 p-1 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setVisualTab('scene')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-colors ${
                      activeVisualTab === 'scene'
                        ? 'bg-white text-slate-900'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    مشهد واقعي
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisualTab('diagram')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg transition-colors ${
                      activeVisualTab === 'diagram'
                        ? 'bg-white text-slate-900'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    رسم توضيحي
                  </button>
                </div>
              )}

              {activeVisualTab === 'scene' && currentSceneUrl ? (
                <div
                  className="relative aspect-video w-full rounded-2xl overflow-hidden border bg-slate-950/60 shadow-lg"
                  style={{ borderColor: `${theme.canvasAccent}66` }}
                >
                  <img
                    src={currentSceneUrl}
                    alt={currentSlide.realWorldScenario?.context || currentSlide.title}
                    className="w-full h-full object-cover transition-transform duration-1000 ease-out"
                    style={{
                      transform: playing
                        ? `scale(${(1 + slideProgress * 0.06).toFixed(3)})`
                        : 'scale(1)',
                    }}
                  />
                  <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-slate-950/75 border border-white/15 text-[10.5px] font-extrabold text-white inline-flex items-center gap-1.5 backdrop-blur-sm">
                    <ImageIcon className="w-3 h-3 text-[#FF8A6E]" />
                    {currentSlide.realWorldScenario?.context || 'مشهد واقعي مولّد'}
                  </div>
                </div>
              ) : (
                showDiagramTab && (
                  <LessonDiagram
                    slide={currentSlide}
                    accentHex={theme.canvasAccent}
                    progress={slideProgress}
                    playing={playing}
                  />
                )
              )}
            </div>
          )}
        </div>

        {/* Subtitle Overlay */}
        <div className="relative z-10 mt-6 rounded-2xl bg-black/50 backdrop-blur-sm border border-white/10 px-4 py-3 text-center">
          <p className="text-sm sm:text-base font-bold text-slate-100 leading-relaxed min-h-[24px]">
            {playing && activeCaption ? activeCaption : currentSlide.narrationScript}
          </p>
          {audioFallbackNotice && (
            <p className="text-[11px] text-amber-300 mt-1">{audioFallbackNotice}</p>
          )}
        </div>
      </div>

      {/* Progress Track */}
      <div className="shrink-0 px-4 sm:px-5 pt-2 bg-[#0B0C0E]/90">
        <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
          <div
            className={`h-full transition-all duration-150 ${theme.dot}`}
            style={{ width: `${Math.min(100, Math.max(0, overallPercent))}%` }}
          />
        </div>

        {/* Slide selector dots */}
        <div className="flex items-center justify-center gap-1.5 pt-2.5 pb-1 flex-wrap">
          {safeSlides.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => handleGoToSlide(idx)}
              aria-label={`الانتقال إلى الشريحة ${idx + 1}`}
              className={`h-2 rounded-full transition-all ${
                idx === slideIdx
                  ? `w-7 ${theme.dot}`
                  : idx < slideIdx
                    ? 'w-2.5 bg-white/55 hover:bg-white/80'
                    : 'w-2.5 bg-white/25 hover:bg-white/50'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Pinned Controls Bar */}
      <div className="shrink-0 px-4 sm:px-5 py-3 bg-[#0B0C0E]/95 border-t border-white/10 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-slate-900 hover:bg-[#ECEAE3] text-xs font-extrabold transition-colors"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{playing ? 'إيقاف مؤقت' : 'تشغيل الشرح'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleGoToSlide(slideIdx - 1)}
            disabled={slideIdx === 0}
            aria-label="الشريحة السابقة"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleGoToSlide(slideIdx + 1)}
            disabled={slideIdx >= safeSlides.length - 1}
            aria-label="الشريحة التالية"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleReplay}
            aria-label="إعادة التشغيل من البداية"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="سرعة التشغيل"
            className="px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/15 text-xs font-bold text-white outline-none"
          >
            <option value={0.75} className="text-slate-900">0.75x</option>
            <option value={1} className="text-slate-900">1x</option>
            <option value={1.25} className="text-slate-900">1.25x</option>
            <option value={1.5} className="text-slate-900">1.5x</option>
          </select>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-300" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleExportVideo}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold disabled:opacity-50 transition-colors"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? `${exportProgress}%` : 'تحميل الفيديو (.webm)'}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {exportStatus && (
        <div className="px-5 py-2.5 bg-slate-950/90 border-t border-white/10 text-xs font-bold text-emerald-300 text-center">
          {exportStatus}
        </div>
      )}
    </div>
  );
}
