import { AppRelease } from '../types';
import { fetchAndroidRelease } from './firestoreService';
import { getInstalledAppVersion } from './capacitorBridge';
import { isUpdateAvailable } from './proctoring';
import { getApiBaseUrl, resolveApiUrl } from './api';
import { AppChannel, IS_BETA } from './channel';

const GITHUB_RELEASES_REPO = 'anwaryousif800-jpg/Mastery';

export interface AvailableAppUpdate {
  latestVersionCode: number;
  latestVersionName: string;
  apkDownloadUrl: string;
  releaseNotes: string;
  forceUpdate: boolean;
  installedVersionName: string;
  installedVersionCode: number;
  channel: AppChannel;
  source: 'server' | 'github' | 'firestore';
}

export interface ServerLatestReleaseResponse {
  available: boolean;
  latestVersionCode?: number;
  latestVersionName?: string;
  downloadUrl?: string;
  releaseNotes?: string;
  forceUpdate?: boolean;
  channel?: AppChannel;
  reason?: string;
}

function parseReleaseVersion(tagName: string, assetName: string) {
  const buildFromTag = tagName.match(/(?:build[.\-_]|-)(\d+)$/i);
  const buildFromAsset = assetName.match(/-(\d+)\.apk$/i);
  const versionFromTag = tagName.match(/v?(\d+\.\d+(?:\.\d+)?)/i);
  const versionCode = Number(buildFromTag?.[1] || buildFromAsset?.[1] || 0);
  const versionName =
    versionFromTag?.[1] ||
    tagName.replace(/^(?:beta|staging)-/i, '').replace(/^v/i, '');
  return {
    versionCode: Number.isFinite(versionCode) && versionCode > 0 ? versionCode : 1,
    versionName: versionName.slice(0, 32) || '1.0.0',
  };
}

export async function fetchServerLatestRelease(
  channel: AppChannel = 'production'
): Promise<ServerLatestReleaseResponse | null> {
  try {
    const url = await resolveApiUrl(`/api/app-update/latest?channel=${channel}`);
    const res = await fetch(url, {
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
  channel: AppChannel = 'production'
): Promise<ServerLatestReleaseResponse | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${GITHUB_RELEASES_REPO}/releases?per_page=30`,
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

    let bestRelease: ServerLatestReleaseResponse | null = null;
    for (const rel of releases) {
      if (rel.draft) continue;
      const tag = rel.tag_name || '';
      const isBetaRelease = Boolean(rel.prerelease) || /^(?:beta|staging)-/i.test(tag);
      if (channel === 'beta' ? !isBetaRelease : isBetaRelease) continue;
      const apk = rel.assets?.find(
        (a) => (a.name || '').toLowerCase().endsWith('.apk') && a.browser_download_url
      );
      if (!apk || !apk.browser_download_url) continue;
      const { versionCode, versionName } = parseReleaseVersion(tag, apk.name || '');
      if (!bestRelease || versionCode > (bestRelease.latestVersionCode || 0)) {
        const rawNotes = String(rel.body || '').trim();
        const forceUpdate = rawNotes.includes('[FORCE_UPDATE]');
        const cleanNotes = rawNotes.replace(/\[FORCE_UPDATE\]/g, '').trim().slice(0, 1000);
        bestRelease = {
          available: true,
          channel,
          latestVersionCode: versionCode,
          latestVersionName: versionName,
          releaseNotes: cleanNotes || `تحديث جديد لمنصة إتقان (${versionName}).`,
          forceUpdate,
          downloadUrl: apk.browser_download_url,
        };
      }
    }
    return bestRelease;
  } catch {
    return null;
  }
}

export async function checkLatestAndroidUpdate(
  includeFirestore = true
): Promise<AvailableAppUpdate | null> {
  const installed = await getInstalledAppVersion();
  const channel: AppChannel =
    installed.appId.endsWith('.beta') || installed.appId.endsWith('.staging') || IS_BETA
      ? 'beta'
      : 'production';

  const [publicRel, firestoreRel] = await Promise.all([
    fetchPublicGitHubLatestRelease(channel),
    includeFirestore
      ? fetchAndroidRelease().catch(() => null as AppRelease | null)
      : Promise.resolve(null),
  ]);

  let resolvedRel = publicRel;
  let relSource: 'server' | 'github' = 'github';

  // Fallback to server proxy when direct GitHub fetch is unavailable (e.g., private repo with token)
  if (!resolvedRel?.available) {
    const serverRel = await fetchServerLatestRelease(channel);
    if (serverRel?.available) {
      resolvedRel = serverRel;
      relSource = 'server';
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
      ? `${getApiBaseUrl() || window.location.origin}${resolvedRel.downloadUrl}`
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
