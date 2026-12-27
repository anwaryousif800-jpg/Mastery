import { format } from 'date-fns';
import { ar } from 'date-fns/locale';

/**
 * Formats a date in Arabic with 12-hour format and "صباحاً/مساءً"
 */
export const formatArabicDateTime = (date: Date | string | number) => {
  const d = typeof date === 'string' || typeof date === 'number' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '-';
  
  return format(d, 'yyyy/MM/dd hh:mm a', { locale: ar })
    .replace('ص', 'صباحاً')
    .replace('م', 'مساءً')
    .replace('AM', 'صباحاً')
    .replace('PM', 'مساءً');
};

/**
 * Converts a date to a local ISO string compatible with <input type="datetime-local">
 */
export const toLocalISO = (date: Date | string | number) => {
  const d = typeof date === 'string' || typeof date === 'number' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '';
  
  const offset = d.getTimezoneOffset() * 60000;
  return (new Date(d.getTime() - offset)).toISOString().slice(0, 16);
};

/**
 * Formats durationMinutes cleanly in Arabic (supports sub-minute tests like 0.5 => 30 ثانية)
 */
export const formatDurationArabic = (durationMinutes: number): string => {
  const totalSeconds = Math.max(1, Math.round((Number(durationMinutes) || 1) * 60));
  if (totalSeconds < 60) return `${totalSeconds} ثانية`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (secs === 0) return `${mins} دقيقة`;
  return `${mins} دقيقة و ${secs} ثانية`;
};


/**
 * FNV-1a 32-bit hash to turn any string seed into a well-distributed 32-bit integer
 */
function hashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Mulberry32 PRNG for uniform, uncorrelated pseudo-random numbers from a 32-bit seed
 */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Shuffles an array deterministically using a strong hash + PRNG seed.
 * Equal-sum or sequential student codes (e.g. "ST-12" vs "ST-21", "101" vs "102")
 * produce completely independent orders while staying stable for the same seed.
 */
export function seededShuffle<T>(array: T[], seed: string): T[] {
  const shuffled = [...array];
  const random = createMulberry32(hashSeed(String(seed || 'itqan_default_seed')));
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
