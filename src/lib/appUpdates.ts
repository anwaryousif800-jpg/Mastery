import { AppRelease } from '../types';
import { fetchAndroidRelease } from './firestoreService';
import { getInstalledAppVersion } from './capacitorBridge';
import { isUpdateAvailable } from './proctoring';

const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export interface AvailableAppUpdate {
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  installedVersionName: string;
  installedVersionCode: number;
  channel: 'production' | 'staging';
  source: 'server' | 'firestore';
}

export interface ServerLatestReleaseResponse {
  available: boolean;
  latestVersionCode?: number;
  latestVersionName?: string;
  downloadUrl?: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
  channel?: 'production' | 'staging';
  reason?: string;
}

export async function fetchServerLatestRelease(
  channel: 'production' | 'staging' = 'production'
): Promise<ServerLatestReleaseResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/app-update/latest?channel=${channel}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as ServerLatestReleaseResponse;
    return data;
  } catch {
    return null;
  }
}

export async function checkLatestAndroidUpdate(
  includeFirestore = true
): Promise<AvailableAppUpdate | null> {
  const installed = await getInstalledAppVersion();
  const channel: 'production' | 'staging' = installed.appId.endsWith('.staging')
    ? 'staging'
    : 'production';

  const [serverRel, firestoreRel] = await Promise.all([
    fetchServerLatestRelease(channel),
    includeFirestore && channel === 'production'
      ? fetchAndroidRelease().catch(() => null as AppRelease | null)
      : Promise.resolve(null),
  ]);

  let best: AvailableAppUpdate | null = null;

  if (
    serverRel?.available &&
    serverRel.latestVersionCode &&
    serverRel.downloadUrl &&
    isUpdateAvailable(installed.versionCode, serverRel.latestVersionCode)
  ) {
    const fullUrl = serverRel.downloadUrl.startsWith('/')
      ? `${API_BASE || window.location.origin}${serverRel.downloadUrl}`
      : serverRel.downloadUrl;
    best = {
      latestVersionCode: serverRel.latestVersionCode,
      latestVersionName: serverRel.latestVersionName || String(serverRel.latestVersionCode),
      apkDownloadUrl: fullUrl,
      releaseNotes: serverRel.releaseNotes || '',
      forceUpdate: Boolean(serverRel.forceUpdate),
      installedVersionName: installed.versionName,
      installedVersionCode: installed.versionCode,
      channel,
      source: 'server',
    };
  }

  if (
    firestoreRel &&
    isUpdateAvailable(installed.versionCode, firestoreRel.latestVersionCode) &&
    (!best || firestoreRel.latestVersionCode >= best.latestVersionCode)
  ) {
    best = {
      latestVersionCode: firestoreRel.latestVersionCode,
      latestVersionName: firestoreRel.latestVersionName,
      apkDownloadUrl: firestoreRel.apkDownloadUrl,
      releaseNotes: firestoreRel.releaseNotes,
      forceUpdate: Boolean(firestoreRel.forceUpdate),
      installedVersionName: installed.versionName,
      installedVersionCode: installed.versionCode,
      channel,
      source: 'firestore',
    };
  }

  return best;
}
