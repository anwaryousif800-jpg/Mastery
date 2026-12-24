import { getChannelStorageItem, setChannelStorageItem } from './channel';

export type NotificationTone = 'chime' | 'bell' | 'pulse' | 'crystal' | 'silent';
export type NotificationAnimation = 'slide' | 'bounce' | 'glow' | 'fade';

export interface NotificationPreferences {
  tone: NotificationTone;
  volume: number; // 0 - 100
  animation: NotificationAnimation;
  vibrate: boolean;
  showTopBanner: boolean;
  durationSec: 4 | 7 | 12 | 0; // 0 = sticky until dismissed
}

const PREFS_KEY = 'itqan_notification_prefs';
const READ_ANNOUNCEMENTS_KEY = 'itqan_read_announcements';
const SEEN_ANNOUNCEMENTS_KEY = 'itqan_seen_banner_announcements';

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  tone: 'chime',
  volume: 75,
  animation: 'slide',
  vibrate: true,
  showTopBanner: true,
  durationSec: 7,
};

export const TONE_OPTIONS: Array<{ id: NotificationTone; label: string; description: string }> = [
  { id: 'chime', label: 'رنين ناعم', description: 'نغمة هادئة ومتوازنة مناسبة للتنبيهات اليومية' },
  { id: 'bell', label: 'جرس واضح', description: 'صوت جرس مدرسي واضح للتنبيهات المهمة' },
  { id: 'pulse', label: 'نبض سريع', description: 'نغمتان متتاليتان تلفت الانتباه فوراً' },
  { id: 'crystal', label: 'كريستال صافي', description: 'نغمة عالية ونقية بأسلوب عصري' },
  { id: 'silent', label: 'صامت', description: 'بدون أي صوت — عرض مرئي فقط' },
];

export const ANIMATION_OPTIONS: Array<{
  id: NotificationAnimation;
  label: string;
  description: string;
  className: string;
}> = [
  {
    id: 'slide',
    label: 'انزلاق علوي',
    description: 'ينزل البانر بسلاسة من أعلى الشاشة',
    className: 'notif-anim-slide',
  },
  {
    id: 'bounce',
    label: 'قفزة خفيفة',
    description: 'دخول حيوي بمرونة لطيفة للفت الانتباه',
    className: 'notif-anim-bounce',
  },
  {
    id: 'glow',
    label: 'نبض ضوئي',
    description: 'دخول هادئ مع هالة ضوئية حول البطاقة',
    className: 'notif-anim-glow',
  },
  {
    id: 'fade',
    label: 'تلاشي هادئ',
    description: 'ظهور سلس وبسيط بدون حركة زائدة',
    className: 'notif-anim-fade',
  },
];

export function loadNotificationPrefs(): NotificationPreferences {
  try {
    const raw = getChannelStorageItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_NOTIFICATION_PREFS };
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    const tone = TONE_OPTIONS.some((t) => t.id === parsed.tone)
      ? (parsed.tone as NotificationTone)
      : DEFAULT_NOTIFICATION_PREFS.tone;
    const animation = ANIMATION_OPTIONS.some((a) => a.id === parsed.animation)
      ? (parsed.animation as NotificationAnimation)
      : DEFAULT_NOTIFICATION_PREFS.animation;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(100, Math.round(parsed.volume)))
        : DEFAULT_NOTIFICATION_PREFS.volume;
    const durationSec =
      parsed.durationSec === 4 ||
      parsed.durationSec === 7 ||
      parsed.durationSec === 12 ||
      parsed.durationSec === 0
        ? parsed.durationSec
        : DEFAULT_NOTIFICATION_PREFS.durationSec;

    return {
      tone,
      volume,
      animation,
      vibrate: typeof parsed.vibrate === 'boolean' ? parsed.vibrate : DEFAULT_NOTIFICATION_PREFS.vibrate,
      showTopBanner:
        typeof parsed.showTopBanner === 'boolean'
          ? parsed.showTopBanner
          : DEFAULT_NOTIFICATION_PREFS.showTopBanner,
      durationSec,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

export function saveNotificationPrefs(prefs: NotificationPreferences): void {
  setChannelStorageItem(PREFS_KEY, JSON.stringify(prefs));
  try {
    window.dispatchEvent(new CustomEvent('itqan:notif-prefs-changed', { detail: prefs }));
  } catch {
    // Ignore environments without CustomEvent
  }
}

export function getAnimationClassName(animation: NotificationAnimation): string {
  return ANIMATION_OPTIONS.find((a) => a.id === animation)?.className || 'notif-anim-slide';
}

export function loadReadAnnouncementIds(): Set<string> {
  try {
    const raw = getChannelStorageItem(READ_ANNOUNCEMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function saveReadAnnouncementIds(ids: Set<string>): void {
  setChannelStorageItem(READ_ANNOUNCEMENTS_KEY, JSON.stringify(Array.from(ids).slice(-200)));
}

export function loadSeenBannerAnnouncementIds(): Set<string> {
  try {
    const raw = getChannelStorageItem(SEEN_ANNOUNCEMENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function saveSeenBannerAnnouncementIds(ids: Set<string>): void {
  setChannelStorageItem(SEEN_ANNOUNCEMENTS_KEY, JSON.stringify(Array.from(ids).slice(-200)));
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  wave: OscillatorType
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.03);
}

export function playNotificationFeedback(
  prefs: Pick<NotificationPreferences, 'tone' | 'volume' | 'vibrate'>,
  urgent = false
): void {
  if (prefs.vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(urgent ? [120, 60, 120, 60, 180] : [80, 40, 80]);
    } catch {
      // Ignore vibration errors
    }
  }

  if (prefs.tone === 'silent' || prefs.volume <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = (Math.max(0, Math.min(100, prefs.volume)) / 100) * 0.25;
  try {
    switch (prefs.tone) {
      case 'chime':
        scheduleTone(ctx, 587.33, 0, 0.22, vol, 'sine');
        scheduleTone(ctx, 880, 0.12, 0.35, vol * 0.9, 'sine');
        break;
      case 'bell':
        scheduleTone(ctx, 783.99, 0, 0.45, vol, 'triangle');
        scheduleTone(ctx, 1567.98, 0, 0.25, vol * 0.45, 'sine');
        if (urgent) scheduleTone(ctx, 783.99, 0.28, 0.4, vol, 'triangle');
        break;
      case 'pulse':
        scheduleTone(ctx, 660, 0, 0.11, vol, 'square');
        scheduleTone(ctx, 880, 0.14, 0.14, vol, 'square');
        if (urgent) scheduleTone(ctx, 1046.5, 0.29, 0.18, vol, 'square');
        break;
      case 'crystal':
        scheduleTone(ctx, 1046.5, 0, 0.2, vol * 0.85, 'sine');
        scheduleTone(ctx, 1318.5, 0.08, 0.25, vol * 0.75, 'sine');
        scheduleTone(ctx, 1567.98, 0.16, 0.4, vol * 0.65, 'sine');
        break;
      default:
        break;
    }
  } catch {
    // Ignore autoplay/audio restriction errors
  }
}
