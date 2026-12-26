export type AppChannel = 'production' | 'beta';

export const COLLECTION_NAMES = [
  'approved_teachers',
  'teachers',
  'students',
  'question_bank',
  'quizzes',
  'submissions',
  'settings',
  'notifications',
  'app_releases',
  'announcements',
  'lessons',
  'recovery_requests',
] as const;

export type BaseCollectionName = (typeof COLLECTION_NAMES)[number];

export interface ChannelMetadata {
  channel: AppChannel;
  isBeta: boolean;
  appId: string;
  windowsAppId: string;
  appName: string;
  badgeLabel: string;
  releaseTagPrefix: string;
  prerelease: boolean;
  fcmTopic: string;
  notificationChannelId: string;
  collectionPrefix: string;
  storageSuffix: string;
}

export function resolveAppChannel(rawChannel?: string, legacyEnv?: string): AppChannel {
  const normalizedChannel = (rawChannel || '').trim().toLowerCase();
  if (
    normalizedChannel === 'beta' ||
    normalizedChannel === 'staging' ||
    normalizedChannel === 'preview'
  ) {
    return 'beta';
  }
  if (normalizedChannel === 'production' || normalizedChannel === 'prod') {
    return 'production';
  }

  const normalizedLegacy = (legacyEnv || '').trim().toLowerCase();
  if (
    normalizedLegacy === 'beta' ||
    normalizedLegacy === 'staging' ||
    normalizedLegacy === 'preview'
  ) {
    return 'beta';
  }
  return 'production';
}

export function getCollectionName(baseName: BaseCollectionName, channel: AppChannel): string {
  return channel === 'beta' ? `beta_${baseName}` : baseName;
}

export function getStorageKey(baseKey: string, channel: AppChannel): string {
  return channel === 'beta' ? `${baseKey}_beta` : baseKey;
}

export function getChannelMetadata(channel: AppChannel): ChannelMetadata {
  if (channel === 'beta') {
    return {
      channel: 'beta',
      isBeta: true,
      appId: 'com.itqan.exams.beta',
      windowsAppId: 'com.itqan.exams.beta',
      appName: 'إتقان بروفا',
      badgeLabel: 'بروفا BETA',
      releaseTagPrefix: 'beta-v',
      prerelease: true,
      fcmTopic: 'itqan_beta_updates',
      notificationChannelId: 'itqan_beta_updates',
      collectionPrefix: 'beta_',
      storageSuffix: '_beta',
    };
  }
  return {
    channel: 'production',
    isBeta: false,
    appId: 'com.itqan.exams',
    windowsAppId: 'com.itqan.exams',
    appName: 'إتقان',
    badgeLabel: '',
    releaseTagPrefix: 'v',
    prerelease: false,
    fcmTopic: 'itqan_updates',
    notificationChannelId: 'itqan_updates',
    collectionPrefix: '',
    storageSuffix: '',
  };
}

function getBuildEnvChannel(): string | undefined {
  try {
    return import.meta.env.VITE_APP_CHANNEL;
  } catch {
    return undefined;
  }
}

function getBuildEnvLegacy(): string | undefined {
  try {
    return import.meta.env.VITE_APP_ENV;
  } catch {
    return undefined;
  }
}

function getBuildEnvMode(): string | undefined {
  try {
    return import.meta.env.MODE;
  } catch {
    return undefined;
  }
}

export const APP_CHANNEL: AppChannel = resolveAppChannel(
  getBuildEnvChannel(),
  getBuildEnvLegacy() || getBuildEnvMode()
);

export const IS_BETA = APP_CHANNEL === 'beta';

export const CHANNEL_META: ChannelMetadata = getChannelMetadata(APP_CHANNEL);

export function colName(baseName: BaseCollectionName): string {
  return getCollectionName(baseName, APP_CHANNEL);
}

export function storageKey(baseKey: string): string {
  return getStorageKey(baseKey, APP_CHANNEL);
}

export function getChannelStorageItem(baseKey: string): string | null {
  try {
    return localStorage.getItem(storageKey(baseKey));
  } catch {
    return null;
  }
}

export function setChannelStorageItem(baseKey: string, value: string): void {
  try {
    localStorage.setItem(storageKey(baseKey), value);
  } catch {
    // Ignore storage quota errors
  }
}

export function removeChannelStorageItem(baseKey: string): void {
  try {
    localStorage.removeItem(storageKey(baseKey));
  } catch {
    // Ignore storage errors
  }
}

export function getChannelSessionItem(baseKey: string): string | null {
  try {
    return sessionStorage.getItem(storageKey(baseKey));
  } catch {
    return null;
  }
}

export function setChannelSessionItem(baseKey: string, value: string): void {
  try {
    sessionStorage.setItem(storageKey(baseKey), value);
  } catch {
    // Ignore storage quota errors
  }
}

export function removeChannelSessionItem(baseKey: string): void {
  try {
    sessionStorage.removeItem(storageKey(baseKey));
  } catch {
    // Ignore storage errors
  }
}
