export function getApiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export function describeUnreachableApiError(serviceName: string, status: number): string {
  const base = getApiBaseUrl();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const isLocalNativeShell =
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin.startsWith('capacitor://');

  if (!base && isLocalNativeShell) {
    return `${serviceName} غير مرتبط بخادم في هذه النسخة من التطبيق (VITE_API_BASE_URL فارغ). اضبط متغير VITE_API_BASE_URL_STAGING / VITE_API_BASE_URL_PROD في GitHub Variables برابط موقعك على Vercel ثم أعد بناء ملف APK.`;
  }

  const target = base || origin || 'الرابط الحالي';
  return `${serviceName} أعاد صفحة HTML بدلاً من استجابة الخادم (${status}) عبر ${target}. تأكد من نشر مجلد api/ai على Vercel وإضافة GEMINI_API_KEY، أو السماح بالكوكيز إذا كنت تستخدم رابط المعاينة.`;
}

