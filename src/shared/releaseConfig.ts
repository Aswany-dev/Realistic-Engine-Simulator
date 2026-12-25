export interface ReleaseConfig {
  appName: string;
  appId: string;
  publisher: string;
  githubOwner: string;
  githubRepo: string;
  installerAssetPattern: RegExp;
  portableAssetPattern: RegExp;
  checksumAssetName: string;
  allowedDownloadHosts: readonly string[];
  /**
   * When true, unsigned Windows installers are rejected.
   * Keep false until a trusted Authenticode certificate is configured in CI secrets;
   * even when false, tampered or untrusted signatures are ALWAYS rejected.
   */
  requireSignedInstaller: boolean;
  /** Optional lowercase SHA-1 certificate thumbprint allowlist for signed builds. */
  expectedSignerThumbprints: readonly string[];
  requestTimeoutMs: number;
  maxRedirects: number;
  maxRetries: number;
  userAgent: string;
}

/**
 * Single source of truth for repository coordinates, release asset patterns,
 * and update security policy. Change githubOwner / githubRepo here only.
 */
export const RELEASE_CONFIG: ReleaseConfig = {
  appName: 'Realistic Engine Simulator',
  appId: 'com.aswanydev.realistic-engine-simulator',
  publisher: 'Aswany-dev',
  githubOwner: 'Aswany-dev',
  githubRepo: 'Realistic-Engine-Simulator',
  installerAssetPattern: /^Realistic-Engine-Simulator-Setup-(\d+\.\d+\.\d+)\.exe$/i,
  portableAssetPattern: /^Realistic-Engine-Simulator-Portable-(\d+\.\d+\.\d+)\.exe$/i,
  checksumAssetName: 'SHA256SUMS.txt',
  allowedDownloadHosts: [
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
  ],
  requireSignedInstaller: false,
  expectedSignerThumbprints: [],
  requestTimeoutMs: 15_000,
  maxRedirects: 6,
  maxRetries: 3,
  userAgent: 'Realistic-Engine-Simulator-Updater/1.0',
};

export function getLatestReleaseApiUrl(config: ReleaseConfig = RELEASE_CONFIG): string {
  return `https://api.github.com/repos/${encodeURIComponent(config.githubOwner)}/${encodeURIComponent(config.githubRepo)}/releases/latest`;
}

export function getReleasesPageUrl(config: ReleaseConfig = RELEASE_CONFIG): string {
  return `https://github.com/${encodeURIComponent(config.githubOwner)}/${encodeURIComponent(config.githubRepo)}/releases`;
}

export function getOfficialRepoLabel(config: ReleaseConfig = RELEASE_CONFIG): string {
  return `${config.githubOwner}/${config.githubRepo}`;
}

export function getOfficialDownloadPrefix(config: ReleaseConfig = RELEASE_CONFIG): string {
  return `https://github.com/${config.githubOwner}/${config.githubRepo}/releases/download/`;
}
