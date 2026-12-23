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
 * Shuffles an array using a seed for consistency
 */
export function seededShuffle<T>(array: T[], seed: string): T[] {
  const shuffled = [...array];
  let seedNum = 0;
  for (let i = 0; i < seed.length; i++) {
    seedNum += seed.charCodeAt(i);
  }

  const random = () => {
    const x = Math.sin(seedNum++) * 10000;
    return x - Math.floor(x);
  };

  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}
