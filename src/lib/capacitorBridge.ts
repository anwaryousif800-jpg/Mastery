import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { LocalNotifications } from '@capacitor/local-notifications';

export function isNativeMobileApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getPlatformLabel(): string {
  return Capacitor.getPlatform();
}

export async function initCapacitorShell(isDark: boolean) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: isDark ? '#070B14' : '#F1F5F9' });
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

export async function requestNotificationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const current = await LocalNotifications.checkPermissions();
      if (current.display === 'granted') return true;
      const requested = await LocalNotifications.requestPermissions();
      return requested.display === 'granted';
    } catch {
      return false;
    }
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

export async function scheduleLocalNotification(params: {
  id: number;
  title: string;
  body: string;
}): Promise<void> {
  const safeId = Math.abs(Math.floor(params.id)) % 2_000_000_000 || Math.floor(Date.now() % 1_000_000);
  if (Capacitor.isNativePlatform()) {
    try {
      const allowed = await requestNotificationPermission();
      if (!allowed) return;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: safeId,
            title: params.title,
            body: params.body,
            schedule: { at: new Date(Date.now() + 250) },
          },
        ],
      });
    } catch {
      // Ignore native notification failures gracefully
    }
    return;
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification(params.title, { body: params.body });
    } catch {
      // Ignore browser notification restrictions gracefully
    }
  }
}

export async function getInstalledAppVersion(): Promise<{
  versionCode: number;
  versionName: string;
  isNative: boolean;
}> {
  if (!Capacitor.isNativePlatform()) {
    return {
      versionCode: Number(import.meta.env.VITE_APP_VERSION_CODE || 1),
      versionName: String(import.meta.env.VITE_APP_VERSION_NAME || '1.0'),
      isNative: false,
    };
  }
  try {
    const info = await CapApp.getInfo();
    const numericBuild = parseInt(String(info.build || '1').replace(/[^0-9]/g, ''), 10);
    return {
      versionCode: Number.isFinite(numericBuild) && numericBuild > 0 ? numericBuild : 1,
      versionName: info.version || '1.0',
      isNative: true,
    };
  } catch {
    return {
      versionCode: Number(import.meta.env.VITE_APP_VERSION_CODE || 1),
      versionName: String(import.meta.env.VITE_APP_VERSION_NAME || '1.0'),
      isNative: true,
    };
  }
}
