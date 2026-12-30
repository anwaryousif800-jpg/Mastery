import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { SocialLogin } from '@capgo/capacitor-social-login';
import { CHANNEL_META, IS_BETA } from './channel';

interface ItqanPrefsNativePlugin {
  ensureServiceRunning(): Promise<void>;
  checkNow(): Promise<void>;
  isFcmConfigured(): Promise<{ configured?: boolean }>;
  getApiBaseUrl(): Promise<{ apiBaseUrl?: string }>;
  syncConfig(options: {
    apiBaseUrl?: string;
    userRole?: 'student' | 'teacher';
    userUid?: string;
    teacherId?: string;
    studentUid?: string;
    firebaseProjectId?: string;
    firebaseDatabaseId?: string;
    firebaseApiKey?: string;
    idToken?: string;
    refreshToken?: string;
  }): Promise<void>;
  seedSeenIds(options: { studentUid: string; ids: string[]; markInitialized?: boolean }): Promise<void>;
  clearSession(): Promise<void>;
  saveFile(options: {
    filename: string;
    mimeType: string;
    base64Data: string;
    openAfterSave?: boolean;
  }): Promise<{ saved: boolean; filename: string; location: string; uri: string }>;
  setOrientation(options: { mode: 'landscape' | 'portrait' | 'auto' }): Promise<void>;
  setScreenshotBlocked(options: { blocked: boolean; persist?: boolean }): Promise<{ blocked?: boolean; persisted?: boolean }>;
  restoreScreenshotPolicy(): Promise<{ blocked?: boolean }>;
  getScreenshotBlocked(): Promise<{ blocked?: boolean }>;
  setCopyPasteBlocked(options: { blocked: boolean; persist?: boolean }): Promise<{ blocked?: boolean; persisted?: boolean }>;
  restoreCopyPastePolicy(): Promise<{ blocked?: boolean }>;
  getCopyPasteBlocked(): Promise<{ blocked?: boolean }>;
  setSystemBarsTheme(options: { isDark: boolean; color: string }): Promise<{ isDark?: boolean; color?: string }>;
  setExamCallMonitor(options: { active: boolean; appUsesMic?: boolean }): Promise<void>;
  getCallState(options?: { consumeLatch?: boolean }): Promise<{
    inCall?: boolean;
    inCommunication?: boolean;
    inRingtone?: boolean;
    ownMicSilenced?: boolean;
    wasCallDetected?: boolean;
    callKind?: 'voip' | 'cellular' | 'ringing' | '';
    androidMode?: number;
  }>;
}

const ItqanPrefs = registerPlugin<ItqanPrefsNativePlugin>('ItqanPrefs');

export async function getNativeApiBaseUrl(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return '';
  try {
    const res = await ItqanPrefs.getApiBaseUrl();
    const raw = typeof res?.apiBaseUrl === 'string' ? res.apiBaseUrl.trim() : '';
    if (!raw || (!raw.startsWith('https://') && !raw.startsWith('http://'))) return '';
    return raw.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

let socialLoginInitializedFor: string | null = null;

export function isNativeMobileApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getPlatformLabel(): string {
  return Capacitor.getPlatform();
}

export async function initCapacitorShell(isDark: boolean) {
  if (!Capacitor.isNativePlatform()) return;
  const barColor = isDark ? (IS_BETA ? '#1E1B4B' : '#0B0C0E') : '#F5F4F0';
  try {
    await ItqanPrefs.setSystemBarsTheme({ isDark, color: barColor });
  } catch {
    // Ignore when native plugin is unavailable
  }
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: barColor });
  } catch {
    // Ignore when status bar plugin is unavailable
  }
  try {
    await SplashScreen.hide();
  } catch {
    // Ignore when splash plugin is unavailable
  }
}

export function subscribeNativeAppBackground(onBackground: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const listenerPromise = CapApp.addListener('appStateChange', ({ isActive }) => {
    if (!isActive && !removed) {
      onBackground();
    }
  });
  return () => {
    removed = true;
    listenerPromise.then((handle) => handle.remove()).catch(() => {});
  };
}

export function subscribeNativeAppForeground(onForeground: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const listenerPromise = CapApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive && !removed) {
      onForeground();
    }
  });
  return () => {
    removed = true;
    listenerPromise.then((handle) => handle.remove()).catch(() => {});
  };
}

export function subscribeNativeBackButton(onBack: () => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const listenerPromise = CapApp.addListener('backButton', () => {
    if (!removed) {
      onBack();
    }
  });
  return () => {
    removed = true;
    listenerPromise.then((handle) => handle.remove()).catch(() => {});
  };
}

let pendingPermissionRequest: Promise<boolean> | null = null;

export async function requestNotificationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    if (pendingPermissionRequest) return pendingPermissionRequest;
    pendingPermissionRequest = (async () => {
      try {
        const current = await LocalNotifications.checkPermissions();
        if (current.display === 'granted') return true;
        const requested = await LocalNotifications.requestPermissions();
        return requested.display === 'granted';
      } catch {
        return false;
      } finally {
        pendingPermissionRequest = null;
      }
    })();
    return pendingPermissionRequest;
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    try {
      const result = await Notification.requestPermission();
      return result === 'granted';
    } catch {
      return false;
    }
  }
  return false;
}

export function subscribeNotificationAction(
  onAction: (extra?: Record<string, unknown>) => void
): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const listenerPromise = LocalNotifications.addListener(
    'localNotificationActionPerformed',
    (event) => {
      if (!removed) {
        const extra = (event?.notification?.extra || undefined) as Record<string, unknown> | undefined;
        onAction(extra);
      }
    }
  );
  return () => {
    removed = true;
    listenerPromise.then((handle) => handle.remove()).catch(() => {});
  };
}

export function subscribePushNotificationAction(
  onAction: (data?: Record<string, unknown>) => void,
  options?: { channelId?: string; channelName?: string }
): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let removed = false;
  const channelId = options?.channelId || CHANNEL_META.notificationChannelId;
  const channelName =
    options?.channelName || (IS_BETA ? 'تحديثات وتنبيهات إتقان بروفا' : 'تحديثات وتنبيهات إتقان');

  const actionListenerPromise = PushNotifications.addListener(
    'pushNotificationActionPerformed',
    (event) => {
      if (!removed) {
        const data = (event?.notification?.data || undefined) as Record<string, unknown> | undefined;
        onAction(data);
      }
    }
  ).catch(() => null);

  // Android suppresses FCM notification banners when the app is in foreground;
  // re-emit them as high-importance local alerts on the isolated app channel.
  const receivedListenerPromise = PushNotifications.addListener(
    'pushNotificationReceived',
    (notification) => {
      if (removed) return;
      const data = (notification?.data || {}) as Record<string, unknown>;
      const title = String(
        notification?.title ||
          data.title ||
          (IS_BETA ? 'إشعار جديد من إتقان بروفا' : 'إشعار جديد من منصة إتقان')
      );
      const body = String(notification?.body || data.body || '');
      if (!body && !title) return;
      const seed = `${title}:${body}:${Date.now()}`;
      const numericId = Math.abs(
        seed.split('').reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 17)
      );
      scheduleLocalNotification({
        id: numericId || 950001,
        title,
        body,
        extra: data,
        channelId,
      }).catch(() => {});
    }
  ).catch(() => null);

  // Ensure high-importance notification channel exists and register for FCM push delivery
  PushNotifications.createChannel({
    id: channelId,
    name: channelName,
    description: 'إشعارات التحديث التلقائي للتطبيق والتنبيهات الهامة',
    importance: 5,
    visibility: 1,
    vibration: true,
  }).catch(() => {});

  // Wait for a single shared permission flow so Local & Push never trigger colliding OS dialogs
  requestNotificationPermission()
    .then(async (allowed) => {
      if (!allowed) {
        const status = await PushNotifications.checkPermissions().catch(() => null);
        if (status?.receive !== 'granted') return;
      }
      // CRITICAL: PushNotifications.register() calls FirebaseMessaging.getInstance()
      // without a native try/catch, and Capacitor rethrows RuntimeException on the
      // plugin thread — crashing the app instantly when google-services.json is absent.
      let fcmReady = false;
      try {
        const check = await ItqanPrefs.isFcmConfigured();
        fcmReady = Boolean(check?.configured);
      } catch {
        fcmReady = false;
      }
      if (fcmReady && !removed) {
        await PushNotifications.register().catch(() => {});
      }
    })
    .catch(() => {});

  return () => {
    removed = true;
    actionListenerPromise.then((handle) => handle?.remove()).catch(() => {});
    receivedListenerPromise.then((handle) => handle?.remove()).catch(() => {});
  };
}

const createdLocalChannels = new Set<string>();

export async function scheduleLocalNotification(params: {
  id: number;
  title: string;
  body: string;
  extra?: Record<string, unknown>;
  channelId?: string;
}): Promise<boolean> {
  const safeId = Math.abs(Math.floor(params.id)) % 2_000_000_000 || Math.floor(Date.now() % 1_000_000);
  if (Capacitor.isNativePlatform()) {
    try {
      const allowed = await requestNotificationPermission();
      if (!allowed) return false;
      const targetChannel = params.channelId || CHANNEL_META.notificationChannelId;
      if (!createdLocalChannels.has(targetChannel)) {
        try {
          await LocalNotifications.createChannel({
            id: targetChannel,
            name: IS_BETA ? 'تحديثات وتنبيهات إتقان بروفا' : 'تحديثات وتنبيهات إتقان',
            description: 'إشعارات التحديث التلقائي للتطبيق والتنبيهات الهامة',
            importance: 5,
            visibility: 1,
            vibration: true,
          });
          createdLocalChannels.add(targetChannel);
        } catch {
          // Ignore on platforms/versions where channel creation is unsupported
        }
      }
      await LocalNotifications.schedule({
        notifications: [
          {
            id: safeId,
            title: params.title,
            body: params.body,
            channelId: targetChannel,
            extra: params.extra,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const notif = new Notification(params.title, { body: params.body });
      const downloadUrl =
        params.extra && typeof params.extra.downloadUrl === 'string'
          ? params.extra.downloadUrl
          : '';
      if (downloadUrl) {
        notif.onclick = () => {
          openExternalDownload(downloadUrl).catch(() => {});
        };
      }
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function openExternalDownload(url: string): Promise<void> {
  const cleanUrl = (url || '').trim();
  if (!cleanUrl || (!cleanUrl.startsWith('https://') && !cleanUrl.startsWith('http://') && !cleanUrl.startsWith('/'))) {
    return;
  }
  const absoluteUrl = cleanUrl.startsWith('/')
    ? `${window.location.origin}${cleanUrl}`
    : cleanUrl;

  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({ url: absoluteUrl });
      return;
    } catch {
      // Fallback below
    }
  }
  const link = document.createElement('a');
  link.href = absoluteUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function nativeGoogleSignIn(webClientId: string): Promise<{
  idToken: string;
  accessToken?: string;
}> {
  if (!webClientId) {
    throw new Error('إعداد معرّف عميل Google غير مكتمل في التطبيق.');
  }
  if (socialLoginInitializedFor !== webClientId) {
    await SocialLogin.initialize({
      google: {
        webClientId,
        mode: 'online',
      },
    });
    socialLoginInitializedFor = webClientId;
  }

  let res;
  try {
    res = await SocialLogin.login({
      provider: 'google',
      options: {},
    });
  } catch (firstErr: unknown) {
    const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr || '');
    const isStaleReauth =
      firstMsg.includes('[16]') ||
      firstMsg.toLowerCase().includes('reauth failed') ||
      firstMsg.toLowerCase().includes('no credentials');
    if (!isStaleReauth) {
      throw firstErr;
    }
    // Clear any stale Credential Manager session and retry once with explicit account chooser
    try {
      await SocialLogin.logout({ provider: 'google' });
    } catch {
      // Ignore logout failure before retry
    }
    res = await SocialLogin.login({
      provider: 'google',
      options: {
        style: 'bottom',
        filterByAuthorizedAccounts: false,
        autoSelectEnabled: false,
        forcePrompt: true,
      },
    });
  }

  if (res.result.responseType !== 'online' || !res.result.idToken) {
    throw new Error('تعذر الحصول على رمز التحقق من حساب Google على الهاتف.');
  }

  return {
    idToken: res.result.idToken,
    accessToken: res.result.accessToken?.token || undefined,
  };
}

export async function nativeGoogleSignOut(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SocialLogin.logout({ provider: 'google' });
  } catch {
    // Ignore logout errors if user wasn't signed in via native Google
  }
}

export async function ensureBackgroundNotificationService(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.ensureServiceRunning();
  } catch {
    // Ignore on older APKs without native plugin
  }
}

export async function triggerBackgroundNotificationCheckNow(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.checkNow();
  } catch {
    // Ignore on older APKs without native plugin
  }
}

export async function syncBackgroundNotificationConfig(params: {
  apiBaseUrl?: string;
  userRole?: 'student' | 'teacher';
  userUid?: string;
  teacherId?: string;
  studentUid?: string;
  firebaseProjectId?: string;
  firebaseDatabaseId?: string;
  firebaseApiKey?: string;
  idToken?: string;
  refreshToken?: string;
}): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.syncConfig(params);
  } catch {
    // Ignore on older APKs without native plugin
  }
}

export async function seedBackgroundSeenNotificationIds(
  studentUid: string,
  ids: string[],
  markInitialized = true
): Promise<void> {
  if (!Capacitor.isNativePlatform() || !studentUid) return;
  try {
    await ItqanPrefs.seedSeenIds({ studentUid, ids, markInitialized });
  } catch {
    // Ignore on older APKs without native plugin
  }
}

export async function clearBackgroundNotificationSession(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.clearSession();
  } catch {
    // Ignore on older APKs without native plugin
  }
}

export async function saveNativeExportFile(options: {
  filename: string;
  mimeType: string;
  base64Data: string;
  openAfterSave?: boolean;
}): Promise<{ saved: boolean; filename: string; location: string; uri: string }> {
  return ItqanPrefs.saveFile(options);
}

export async function setNativeScreenOrientation(
  mode: 'landscape' | 'portrait' | 'auto'
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    await ItqanPrefs.setOrientation({ mode });
    return true;
  } catch {
    return false;
  }
}

export async function setNativeScreenshotBlocked(
  blocked: boolean,
  persist = true
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    await ItqanPrefs.setScreenshotBlocked({ blocked, persist });
    return true;
  } catch {
    return false;
  }
}

export async function restoreNativeScreenshotPolicy(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.restoreScreenshotPolicy();
  } catch {
    // Ignore on older APKs without dynamic screenshot control
  }
}

export async function getNativeScreenshotBlocked(): Promise<boolean | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await ItqanPrefs.getScreenshotBlocked();
    return typeof res?.blocked === 'boolean' ? res.blocked : null;
  } catch {
    return null;
  }
}

export async function setNativeCopyPasteBlocked(
  blocked: boolean,
  persist = true
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    await ItqanPrefs.setCopyPasteBlocked({ blocked, persist });
    return true;
  } catch {
    return false;
  }
}

export async function restoreNativeCopyPastePolicy(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.restoreCopyPastePolicy();
  } catch {
    // Ignore on older APKs without dynamic copy/paste control
  }
}

export async function getNativeCopyPasteBlocked(): Promise<boolean | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await ItqanPrefs.getCopyPasteBlocked();
    return typeof res?.blocked === 'boolean' ? res.blocked : null;
  } catch {
    return null;
  }
}

export interface NativeCallState {
  inCall: boolean;
  inCommunication: boolean;
  inRingtone: boolean;
  ownMicSilenced: boolean;
  wasCallDetected: boolean;
  callKind: 'voip' | 'cellular' | 'ringing' | '';
  androidMode: number;
}

export async function setNativeExamCallMonitor(
  active: boolean,
  appUsesMic = false
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ItqanPrefs.setExamCallMonitor({ active, appUsesMic });
  } catch {
    // Ignore on older APKs without native call monitor support
  }
}

export async function getNativeCallState(consumeLatch = false): Promise<NativeCallState | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await ItqanPrefs.getCallState({ consumeLatch });
    const rawKind = res?.callKind;
    const callKind: NativeCallState['callKind'] =
      rawKind === 'voip' || rawKind === 'cellular' || rawKind === 'ringing' ? rawKind : '';
    return {
      inCall: Boolean(res?.inCall),
      inCommunication: Boolean(res?.inCommunication),
      inRingtone: Boolean(res?.inRingtone),
      ownMicSilenced: Boolean(res?.ownMicSilenced),
      wasCallDetected: Boolean(res?.wasCallDetected),
      callKind,
      androidMode: typeof res?.androidMode === 'number' ? res.androidMode : 0,
    };
  } catch {
    return null;
  }
}

export async function getInstalledAppVersion(): Promise<{
  versionCode: number;
  versionName: string;
  appId: string;
  isNative: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return {
      versionCode: Number(import.meta.env.VITE_APP_VERSION_CODE || 1),
      versionName: String(import.meta.env.VITE_APP_VERSION_NAME || '1.0.0'),
      appId: CHANNEL_META.appId,
      isNative: false,
    };
  }
  try {
    const info = await CapApp.getInfo();
    const numericBuild = parseInt(String(info.build || '1').replace(/[^0-9]/g, ''), 10);
    return {
      versionCode: Number.isFinite(numericBuild) && numericBuild > 0 ? numericBuild : 1,
      versionName: info.version || '1.0.0',
      appId: info.id || CHANNEL_META.appId,
      isNative: true,
    };
  } catch {
    return {
      versionCode: Number(import.meta.env.VITE_APP_VERSION_CODE || 1),
      versionName: String(import.meta.env.VITE_APP_VERSION_NAME || '1.0.0'),
      appId: CHANNEL_META.appId,
      isNative: true,
    };
  }
}
