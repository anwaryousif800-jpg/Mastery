import { AppRelease } from '../types';
import { fetchAndroidRelease } from './firestoreService';
import { getInstalledAppVersion } from './capacitorBridge';
import { isUpdateAvailable } from './proctoring';

const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const GITHUB_RELEASES_REPO = 'anwaryousif800-jpg/Mastery';

export interface AvailableAppUpdate {
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  installedVersionName: string;
  installedVersionCode: number;
  channel: 'production' | 'staging';
  source: 'server' | 'github' | 'firestore';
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

function parseReleaseVersion(tagName: string, assetName: string) {
  const buildFromTag = tagName.match(/(?:build[.\-_]|-)(\d+)$/i);
  const buildFromAsset = assetName.match(/-(\d+)\.apk$/i);
  const versionFromTag = tagName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
  const versionCode = Number(buildFromTag?.[1] || buildFromAsset?.[1] || 0);
  const versionName = versionFromTag?.[1] || tagName.replace(/^staging-/i, '').replace(/^v/i, '');
  return {
    versionCode: Number.isFinite(versionCode) && versionCode > 0 ? versionCode : 1,
    versionName: versionName.slice(0, 32) || '1.0.0',
  };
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

export async function fetchPublicGitHubLatestRelease(
  channel: 'production' | 'staging' = 'production'
): Promise<ServerLatestReleaseResponse | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GITHUB_RELEASES_REPO}/releases?per_page=15`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
        },
      }
    );
    if (!res.ok) return null;
    const releases = (await res.json()) as Array<{
      tag_name?: string;
      body?: string;
      draft?: boolean;
      prerelease?: boolean;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    }>;
    if (!Array.isArray(releases)) return null;
    const match = releases.find((rel) => {
      if (rel.draft) return false;
      if (channel === 'staging' ? !rel.prerelease : rel.prerelease) return false;
      return (
        Array.isArray(rel.assets) &&
        rel.assets.some((a) => (a.name || '').toLowerCase().endsWith('.apk') && a.browser_download_url)
      );
    });
    if (!match || !match.assets) return null;
    const apk = match.assets.find(
      (a) => (a.name || '').toLowerCase().endsWith('.apk') && a.browser_download_url
    );
    if (!apk || !apk.browser_download_url) return null;
    const { versionCode, versionName } = parseReleaseVersion(match.tag_name || '', apk.name || '');
    const rawNotes = String(match.body || '').trim();
    const forceUpdate = rawNotes.includes('[FORCE_UPDATE]');
    const cleanNotes = rawNotes.replace(/\[FORCE_UPDATE\]/g, '').trim().slice(0, 1000);
    return {
      available: true,
      channel,
      latestVersionCode: versionCode,
      latestVersionName: versionName,
      releaseNotes: cleanNotes || `تحديث جديد لمنصة إتقان (${versionName}).`,
      forceUpdate,
      downloadUrl: apk.browser_download_url,
    };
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

  let resolvedRel = serverRel;
  let relSource: 'server' | 'github' = 'server';

  // Fallback directly to GitHub Releases API (works automatically when repo is Public)
  if (!resolvedRel?.available) {
    const publicRel = await fetchPublicGitHubLatestRelease(channel);
    if (publicRel?.available) {
      resolvedRel = publicRel;
      relSource = 'github';
    }
  }

  let best: AvailableAppUpdate | null = null;

  if (
    resolvedRel?.available &&
    resolvedRel.latestVersionCode &&
    resolvedRel.downloadUrl &&
    isUpdateAvailable(installed.versionCode, resolvedRel.latestVersionCode)
  ) {
    const fullUrl = resolvedRel.downloadUrl.startsWith('/')
      ? `${API_BASE || window.location.origin}${resolvedRel.downloadUrl}`
      : resolvedRel.downloadUrl;
    best = {
      latestVersionCode: resolvedRel.latestVersionCode,
      latestVersionName: resolvedRel.latestVersionName || String(resolvedRel.latestVersionCode),
      apkDownloadUrl: fullUrl,
      releaseNotes: resolvedRel.releaseNotes || '',
      forceUpdate: Boolean(resolvedRel.forceUpdate),
      installedVersionName: installed.versionName,
      installedVersionCode: installed.versionCode,
      channel,
      source: relSource,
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
