import { getNativeApiBaseUrl, isNativeMobileApp } from './capacitorBridge';

const DEFAULT_NATIVE_API_BASE_URL = 'https://mastery-steel.vercel.app';
let cachedNativeApiBaseUrl = '';
let nativeLookupPromise: Promise<string> | null = null;

function normalizeBaseUrl(raw: string | undefined): string {
  const cleaned = (raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (!cleaned.startsWith('https://') && !cleaned.startsWith('http://')) return '';
  return cleaned;
}

export function isLocalNativeShell(): boolean {
  if (isNativeMobileApp()) return true;
  if (typeof window === 'undefined') return false;
  const origin = window.location.origin;
  return (
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin.startsWith('capacitor://')
  );
}

export function initNativeApiBaseUrl(): Promise<string> {
  const buildTime = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);
  if (buildTime) return Promise.resolve(buildTime);
  if (!isNativeMobileApp()) return Promise.resolve('');
  if (cachedNativeApiBaseUrl) return Promise.resolve(cachedNativeApiBaseUrl);
  if (!nativeLookupPromise) {
    nativeLookupPromise = getNativeApiBaseUrl()
      .then((url) => {
        const normalized = normalizeBaseUrl(url);
        if (normalized && !normalized.includes('ais-pre-')) {
          cachedNativeApiBaseUrl = normalized;
        } else {
          cachedNativeApiBaseUrl = DEFAULT_NATIVE_API_BASE_URL;
        }
        return cachedNativeApiBaseUrl;
      })
      .finally(() => {
        nativeLookupPromise = null;
      });
  }
  return nativeLookupPromise;
}

export function getApiBaseUrl(): string {
  const buildTime = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);
  if (buildTime) return buildTime;
  if (isLocalNativeShell()) {
    return cachedNativeApiBaseUrl || DEFAULT_NATIVE_API_BASE_URL;
  }
  return '';
}

export function apiUrl(path: string): string {
  const base = getApiBaseUrl();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
}

export async function resolveApiUrl(path: string): Promise<string> {
  if (!getApiBaseUrl() && isNativeMobileApp()) {
    await initNativeApiBaseUrl();
  }
  return apiUrl(path);
}

export function describeUnreachableApiError(serviceName: string, status: number): string {
  const base = getApiBaseUrl();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  if (!base && isLocalNativeShell()) {
    return `${serviceName} غير مرتبط بخادم في هذه النسخة من التطبيق (VITE_API_BASE_URL فارغ). اضبط متغير VITE_API_BASE_URL_STAGING / VITE_API_BASE_URL_PROD في GitHub Variables برابط موقعك على Vercel ثم أعد بناء ملف APK.`;
  }

  const target = base || origin || 'الرابط الحالي';
  if (status === 404 && target.includes('ais-pre-')) {
    return `${serviceName} يحاول الاتصال بالرابط ${target} لكنه غير منشور بعد (404). اضغط Publish في AI Studio أو اضبط رابط موقعك على Vercel في VITE_API_BASE_URL_STAGING / VITE_API_BASE_URL_PROD.`;
  }
  return `${serviceName} أعاد صفحة HTML أو غير متاح (${status}) عبر ${target}. تأكد من نشر مجلد api/ai على Vercel وتفعيل مفتاح الذكاء الاصطناعي في إعدادات الخادم، أو السماح بالكوكيز إذا كنت تستخدم رابط المعاينة.`;
}

export function describeNetworkApiError(serviceName: string): string {
  const base = getApiBaseUrl();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const target = base || origin || 'الرابط الحالي';
  if (target.includes('ais-pre-')) {
    return `تعذر الاتصال بـ ${serviceName} على الرابط ${target} لأنه غير منشور حالياً (404) أو لا يسمح بالاتصال الخارجي. انشر التطبيق (Publish) في AI Studio أو ضع رابط موقعك على Vercel في متغير VITE_API_BASE_URL_STAGING / VITE_API_BASE_URL_PROD.`;
  }
  return `تعذر الاتصال بـ ${serviceName} عبر ${target}. تحقق من الإنترنت، وتأكد أن رابط الخادم منشور ويقبل الطلبات من التطبيق.`;
}

