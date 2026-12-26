export type ExternalVideoSource = 'youtube' | 'google_drive';

export interface ParsedExternalVideo {
  sourceType: ExternalVideoSource;
  videoId: string;
  normalizedUrl: string;
  embedUrl: string;
  thumbnailUrl?: string;
}

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{15,100}$/;

function extractYouTubeId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');

  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0] || '';
    return YOUTUBE_ID_RE.test(id) ? id : null;
  }

  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const vParam = url.searchParams.get('v');
    if (vParam && YOUTUBE_ID_RE.test(vParam)) return vParam;

    const pathParts = url.pathname.split('/').filter(Boolean);
    if (
      pathParts.length >= 2 &&
      ['embed', 'shorts', 'live', 'v'].includes(pathParts[0].toLowerCase()) &&
      YOUTUBE_ID_RE.test(pathParts[1])
    ) {
      return pathParts[1];
    }
  }

  return null;
}

function extractDriveId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host !== 'drive.google.com') return null;

  // Reject folders explicitly with null (folders cannot be embedded as video players)
  if (/^\/drive\/(?:u\/\d+\/)?folders\//i.test(url.pathname)) {
    return null;
  }

  // Standard pattern: /file/d/<FILE_ID>/view | /preview | /edit
  const fileMatch = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{15,100})/);
  if (fileMatch && DRIVE_ID_RE.test(fileMatch[1])) {
    return fileMatch[1];
  }

  // Query param pattern: /open?id=<FILE_ID> or /uc?id=<FILE_ID>
  const idParam = url.searchParams.get('id');
  if (idParam && DRIVE_ID_RE.test(idParam)) {
    return idParam;
  }

  return null;
}

/**
 * Strictly parses a user-entered YouTube or Google Drive link into a safe,
 * canonical HTTPS embed URL. Returns null for any unsupported or unsafe link.
 */
export function parseExternalVideoUrl(rawUrl: string): ParsedExternalVideo | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 500) return null;

  // Add https:// only if user pasted bare domain without scheme
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const ytId = extractYouTubeId(parsed);
  if (ytId) {
    return {
      sourceType: 'youtube',
      videoId: ytId,
      normalizedUrl: `https://www.youtube.com/watch?v=${ytId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1&fs=0&iv_load_policy=3&playsinline=1`,
      thumbnailUrl: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
    };
  }

  const driveId = extractDriveId(parsed);
  if (driveId) {
    return {
      sourceType: 'google_drive',
      videoId: driveId,
      normalizedUrl: `https://drive.google.com/file/d/${driveId}/view`,
      embedUrl: `https://drive.google.com/file/d/${driveId}/preview`,
    };
  }

  return null;
}

export function buildSafeEmbedUrl(
  sourceType?: string,
  videoId?: string,
  fallbackUrl?: string
): string | null {
  if (sourceType === 'youtube' && videoId && YOUTUBE_ID_RE.test(videoId)) {
    return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&fs=0&iv_load_policy=3&playsinline=1`;
  }
  if (sourceType === 'google_drive' && videoId && DRIVE_ID_RE.test(videoId)) {
    return `https://drive.google.com/file/d/${videoId}/preview`;
  }
  if (fallbackUrl) {
    return parseExternalVideoUrl(fallbackUrl)?.embedUrl || null;
  }
  return null;
}

export function getExternalVideoLabel(sourceType?: string): string {
  if (sourceType === 'youtube') return 'YouTube';
  if (sourceType === 'google_drive') return 'Google Drive';
  return 'شرائح ذكية';
}
