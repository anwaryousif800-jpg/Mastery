const SYNTHETIC_STUDENT_DOMAINS = ['@student.itqan.app', '@itqan.app'];
const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isRealStudentEmail(email?: string): boolean {
  const clean = (email || '').trim().toLowerCase();
  if (!clean || !BASIC_EMAIL_RE.test(clean)) return false;
  return !SYNTHETIC_STUDENT_DOMAINS.some((domain) => clean.endsWith(domain));
}

export function buildStudentLoginEmail(usernameOrEmail: string): string {
  const clean = usernameOrEmail.trim().toLowerCase();
  if (clean.includes('@')) return clean;
  return `${clean.replace(/[^a-z0-9._-]/g, '')}@student.itqan.app`;
}

export function resolveStudentLoginEmail(username: string, contactEmail?: string): string {
  const cleanContact = (contactEmail || '').trim().toLowerCase();
  if (isRealStudentEmail(cleanContact)) return cleanContact;
  const cleanUsername = username.trim().toLowerCase();
  if (isRealStudentEmail(cleanUsername)) return cleanUsername;
  return buildStudentLoginEmail(cleanUsername);
}

export function deriveUsernameFromEmail(email: string): string {
  const localPart = (email || '').split('@')[0] || '';
  const cleaned = localPart
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 100);
  return cleaned.length >= 2 ? cleaned : 'student';
}

