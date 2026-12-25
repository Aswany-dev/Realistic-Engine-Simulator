import { RELEASE_CONFIG, getOfficialDownloadPrefix, type ReleaseConfig } from './releaseConfig';
import { parseSemver } from './semver';
import type { AuthenticodeStatus, ReleaseAssetInfo, ReleaseInfo } from './updateTypes';

export interface GitHubReleaseApiPayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

export interface ReleaseNotesBlock {
  type: 'heading' | 'bullet' | 'paragraph';
  text: string;
}

export function validateInitialAssetUrl(urlString: string, config: ReleaseConfig = RELEASE_CONFIG): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const expectedPrefix = getOfficialDownloadPrefix(config).toLowerCase();
  return parsed.toString().toLowerCase().startsWith(expectedPrefix);
}

export function validateRedirectUrl(urlString: string, config: ReleaseConfig = RELEASE_CONFIG): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return config.allowedDownloadHosts.some((allowed) => allowed.toLowerCase() === host);
}

export function validateGitHubPageUrl(urlString: string, config: ReleaseConfig = RELEASE_CONFIG): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const expectedPrefix = `https://github.com/${config.githubOwner}/${config.githubRepo}`.toLowerCase();
  return parsed.toString().toLowerCase().startsWith(expectedPrefix);
}

/**
 * Validates and normalizes a relative install file path inside the app directory.
 * Rejects absolute paths, drive letters, UNC paths, traversal (`..`), null bytes,
 * and control characters to prevent arbitrary file writes during delta patching.
 */
export function validateRelativeInstallPath(relPath: string): string | null {
  if (typeof relPath !== 'string' || relPath.length === 0) return null;
  if (relPath.includes('\0') || /[\x01-\x1f]/.test(relPath)) return null;
  if (relPath.startsWith('\\\\') || relPath.startsWith('//')) return null;
  if (/^[a-zA-Z]:/.test(relPath)) return null;

  const normalized = relPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/') || normalized.endsWith('/')) return null;

  const parts = normalized.split('/');
  const cleanParts: string[] = [];
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return null;
    if (part.includes(':')) return null;
    cleanParts.push(part);
  }
  return cleanParts.join('/');
}

/**
 * Parses a standard SHA256SUMS.txt file supporting both double-space text mode
 * (`<hex>  file.exe`) and asterisk binary mode (`<hex> *file.exe`).
 */
export function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    // Strip optional leading directory segments such as "./"
    const fileName = match[2].trim().replace(/^\.\/+/, '').replace(/\\/g, '/').split('/').pop() ?? '';
    if (fileName) {
      map.set(fileName.toLowerCase(), hash);
    }
  }
  return map;
}

function normalizeAsset(raw: unknown): ReleaseAssetInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || typeof obj.browser_download_url !== 'string') return null;
  const size = typeof obj.size === 'number' && Number.isFinite(obj.size) ? Math.max(0, obj.size) : 0;
  const contentType = typeof obj.content_type === 'string' ? obj.content_type : 'application/octet-stream';
  return {
    name: obj.name,
    browserDownloadUrl: obj.browser_download_url,
    size,
    contentType,
  };
}

/**
 * Validates and extracts official Windows release assets from a GitHub Releases API payload.
 * Rejects drafts, prereleases, non-SemVer tags, untrusted URLs, version mismatches, or missing SHA256SUMS.txt.
 * Optionally extracts modular differential update manifest, app-layer archive, and .respatch deltas.
 */
export function selectWindowsReleaseAssets(
  payload: GitHubReleaseApiPayload,
  isPortableBuild: boolean,
  config: ReleaseConfig = RELEASE_CONFIG
): { ok: true; release: ReleaseInfo } | { ok: false; error: string } {
  if (payload.draft === true || payload.prerelease === true) {
    return { ok: false, error: 'Latest release is a draft or prerelease and was skipped.' };
  }
  if (typeof payload.tag_name !== 'string') {
    return { ok: false, error: 'Release metadata is missing a valid tag name.' };
  }
  const semver = parseSemver(payload.tag_name);
  if (!semver) {
    return { ok: false, error: `Release tag "${payload.tag_name}" is not a valid MAJOR.MINOR.PATCH version.` };
  }
  if (!Array.isArray(payload.assets)) {
    return { ok: false, error: 'Release metadata is missing downloadable assets.' };
  }

  const assets = payload.assets.map(normalizeAsset).filter((a): a is ReleaseAssetInfo => a !== null);

  let setupAsset: ReleaseAssetInfo | null = null;
  let portableAsset: ReleaseAssetInfo | null = null;
  let checksumAsset: ReleaseAssetInfo | null = null;
  let manifestAsset: ReleaseAssetInfo | null = null;
  let appLayerAsset: ReleaseAssetInfo | null = null;
  const deltaAssets: ReleaseAssetInfo[] = [];

  for (const asset of assets) {
    const setupMatch = config.installerAssetPattern.exec(asset.name);
    if (setupMatch && setupMatch[1] === semver.raw) {
      setupAsset = asset;
    }
    const portableMatch = config.portableAssetPattern.exec(asset.name);
    if (portableMatch && portableMatch[1] === semver.raw) {
      portableAsset = asset;
    }
    const manifestMatch = config.manifestAssetPattern.exec(asset.name);
    if (manifestMatch && manifestMatch[1] === semver.raw && validateInitialAssetUrl(asset.browserDownloadUrl, config)) {
      manifestAsset = asset;
    }
    const layerMatch = config.appLayerAssetPattern.exec(asset.name);
    if (layerMatch && layerMatch[1] === semver.raw && validateInitialAssetUrl(asset.browserDownloadUrl, config)) {
      appLayerAsset = asset;
    }
    const deltaMatch = config.deltaAssetPattern.exec(asset.name);
    if (deltaMatch && deltaMatch[2] === semver.raw && validateInitialAssetUrl(asset.browserDownloadUrl, config)) {
      deltaAssets.push(asset);
    }
    if (asset.name.toLowerCase() === config.checksumAssetName.toLowerCase()) {
      checksumAsset = asset;
    }
  }

  const chosenInstaller = isPortableBuild ? portableAsset ?? setupAsset : setupAsset;
  if (!chosenInstaller) {
    return {
      ok: false,
      error: `Release v${semver.raw} does not contain a matching Windows executable (${isPortableBuild ? 'Portable or Setup' : 'Setup'} .exe).`,
    };
  }
  if (!checksumAsset) {
    return {
      ok: false,
      error: `Release v${semver.raw} is missing required cryptographic checksum manifest (${config.checksumAssetName}).`,
    };
  }

  if (!validateInitialAssetUrl(chosenInstaller.browserDownloadUrl, config)) {
    return { ok: false, error: `Blocked untrusted installer download URL: ${chosenInstaller.browserDownloadUrl}` };
  }
  if (!validateInitialAssetUrl(checksumAsset.browserDownloadUrl, config)) {
    return { ok: false, error: `Blocked untrusted checksum download URL: ${checksumAsset.browserDownloadUrl}` };
  }
  if (portableAsset && !validateInitialAssetUrl(portableAsset.browserDownloadUrl, config)) {
    portableAsset = null;
  }

  const htmlUrl =
    typeof payload.html_url === 'string' && validateGitHubPageUrl(payload.html_url, config)
      ? payload.html_url
      : `https://github.com/${config.githubOwner}/${config.githubRepo}/releases/tag/v${semver.raw}`;

  return {
    ok: true,
    release: {
      tagName: payload.tag_name,
      version: semver.raw,
      name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : `Version ${semver.raw}`,
      body: typeof payload.body === 'string' ? payload.body : '',
      htmlUrl,
      publishedAt: typeof payload.published_at === 'string' ? payload.published_at : '',
      isPortableBuild: Boolean(isPortableBuild && portableAsset && chosenInstaller.name === portableAsset.name),
      installerAsset: chosenInstaller,
      portableAsset,
      checksumAsset,
      manifestAsset,
      appLayerAsset,
      deltaAssets,
    },
  };
}

export interface AuthenticodeProbe {
  status: string;
  subject?: string | null;
  thumbprint?: string | null;
  statusMessage?: string | null;
}

export function evaluateAuthenticodeResult(
  probe: AuthenticodeProbe,
  requireSigned: boolean,
  expectedThumbprints: readonly string[] = []
): { ok: boolean; status: AuthenticodeStatus; message: string } {
  const normalizedStatus = probe.status?.trim() ?? 'UnknownError';
  const thumb = probe.thumbprint?.trim().toLowerCase() ?? '';

  if (normalizedStatus === 'Valid') {
    if (expectedThumbprints.length > 0) {
      const allowed = expectedThumbprints.some((t) => t.trim().toLowerCase() === thumb);
      if (!allowed) {
        return {
          ok: false,
          status: 'NotTrusted',
          message: 'Installer digital signature thumbprint does not match the trusted publisher list.',
        };
      }
    }
    return {
      ok: true,
      status: 'Valid',
      message: probe.subject ? `Verified signature: ${probe.subject}` : 'Valid Windows Authenticode signature.',
    };
  }

  if (normalizedStatus === 'NotSigned') {
    if (requireSigned) {
      return {
        ok: false,
        status: 'NotSigned',
        message: 'Unsigned installer rejected by security policy.',
      };
    }
    return {
      ok: true,
      status: 'NotSigned',
      message: 'Unsigned release build (verified via official GitHub HTTPS + SHA-256 checksum).',
    };
  }

  if (normalizedStatus === 'HashMismatch') {
    return {
      ok: false,
      status: 'HashMismatch',
      message: 'Windows Authenticode hash mismatch detected — file may be tampered with.',
    };
  }

  if (normalizedStatus === 'NotTrusted') {
    return {
      ok: false,
      status: 'NotTrusted',
      message: probe.statusMessage || 'Installer digital signature is not trusted.',
    };
  }

  return {
    ok: false,
    status: 'UnknownError',
    message: probe.statusMessage || `Signature verification failed with status "${normalizedStatus}".`,
  };
}

/**
 * Safely converts markdown release notes into structured text blocks (no raw HTML injection).
 */
export function parseReleaseNotesBlocks(markdown: string): ReleaseNotesBlock[] {
  const blocks: ReleaseNotesBlock[] = [];
  const lines = (markdown || '').split(/\r?\n/);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^#{1,4}\s+/.test(line)) {
      blocks.push({ type: 'heading', text: line.replace(/^#{1,4}\s+/, '').trim() });
    } else if (/^[-*+]\s+/.test(line)) {
      blocks.push({ type: 'bullet', text: line.replace(/^[-*+]\s+/, '').trim() });
    } else if (/^\d+\.\s+/.test(line)) {
      blocks.push({ type: 'bullet', text: line.replace(/^\d+\.\s+/, '').trim() });
    } else {
      blocks.push({ type: 'paragraph', text: line });
    }
  }

  if (blocks.length === 0) {
    blocks.push({ type: 'paragraph', text: 'Maintenance improvements and stability updates.' });
  }
  return blocks;
}
