export function normalizePhoneNumber(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : digits;
}

export function isValidOptionalPhone(raw: string): boolean {
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) return true;
  return /^\+?[0-9]{8,15}$/.test(normalized);
}

export function isValidEmailAddress(raw: string): boolean {
  const clean = String(raw || '').trim();
  return clean.length >= 3 && clean.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

export function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0 || atIndex === clean.length - 1) return '***';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  const visibleLocal = local.length <= 2 ? local.charAt(0) : local.slice(0, 2);
  return `${visibleLocal}***@${domain}`;
}

export function maskPhoneNumber(phone: string): string {
  const normalized = normalizePhoneNumber(phone);
  if (normalized.length < 4) return '***';
  const tail = normalized.slice(-3);
  const prefix = normalized.startsWith('+') ? normalized.slice(0, 3) : normalized.slice(0, 2);
  return `${prefix}****${tail}`;
}

export function isValidOtpCode(raw: string): boolean {
  return /^\d{6}$/.test(String(raw || '').trim());
}

export function isValidResetPassword(raw: string): boolean {
  const value = String(raw || '');
  return value.length >= 6 && value.length <= 128;
}
