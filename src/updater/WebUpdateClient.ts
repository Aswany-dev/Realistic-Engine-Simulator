import {
  RELEASE_CONFIG,
  getLatestReleaseApiUrl,
  getOfficialRepoLabel,
  getReleasesPageUrl,
} from '../shared/releaseConfig';
import { isNewerVersion } from '../shared/semver';
import { selectWindowsReleaseAssets, type GitHubReleaseApiPayload } from '../shared/updateSecurity';
import type { PostUpdateReport, UpdateStateSnapshot } from '../shared/updateTypes';

export function getInstalledAppVersion(): string {
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '1.0.0';
}

export function createInitialUpdateState(
  autoCheckOnStartup: boolean,
  lastCheckedAt: string | null,
  postponedVersion: string | null
): UpdateStateSnapshot {
  const isDesktop = Boolean(typeof window !== 'undefined' && window.desktopUpdater);
  return {
    status: 'idle',
    currentVersion: getInstalledAppVersion(),
    isDesktop,
    isPortable: false,
    packagingMode: isDesktop ? 'modular' : 'web',
    repository: getOfficialRepoLabel(RELEASE_CONFIG),
    releasesPageUrl: getReleasesPageUrl(RELEASE_CONFIG),
    lastCheckedAt,
    postponedVersion,
    latestRelease: null,
    updatePlan: null,
    progress: null,
    patchProgress: null,
    verification: null,
    downloadedFilePath: null,
    installStage: null,
    errorMessage: null,
    canFallbackToFullInstaller: false,
    postUpdateReport: null,
    autoCheckOnStartup,
  };
}

/**
 * Dual-mode updater facade:
 * - In Windows Electron Desktop builds, delegates to the privileged IPC UpdateManager.
 * - In web browser previews, checks the exact same official GitHub Releases API endpoint
 *   and offers verified HTTPS download links to the official Windows installer / portable EXE.
 */
export class RendererUpdateClient {
  private webState: UpdateStateSnapshot;
  private listeners = new Set<(state: UpdateStateSnapshot) => void>();
  private unsubscribeIpc: (() => void) | null = null;

  constructor(autoCheckOnStartup: boolean, lastCheckedAt: string | null, postponedVersion: string | null) {
    this.webState = createInitialUpdateState(autoCheckOnStartup, lastCheckedAt, postponedVersion);
  }

  get isDesktop(): boolean {
    return typeof window !== 'undefined' && Boolean(window.desktopUpdater);
  }

  subscribe(listener: (state: UpdateStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    if (this.isDesktop && !this.unsubscribeIpc) {
      this.unsubscribeIpc = window.desktopUpdater!.onStateChange((next) => {
        this.webState = next;
        this.emit();
      });
    }
    listener({ ...this.webState });
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0 && this.unsubscribeIpc) {
        this.unsubscribeIpc();
        this.unsubscribeIpc = null;
      }
    };
  }

  private emit(): void {
    const snap = { ...this.webState };
    for (const fn of this.listeners) fn(snap);
  }

  async getState(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.getState();
      this.webState = next;
      this.emit();
      return next;
    }
    return { ...this.webState };
  }

  async checkForUpdates(opts: { silent?: boolean } = {}): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.checkForUpdates(opts);
      this.webState = next;
      this.emit();
      return next;
    }

    if (!opts.silent) {
      this.webState = { ...this.webState, status: 'checking', errorMessage: null };
      this.emit();
    }

    const apiUrl = getLatestReleaseApiUrl(RELEASE_CONFIG);
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), RELEASE_CONFIG.requestTimeoutMs);
      let response: Response;
      try {
        response = await fetch(apiUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      const checkedAt = new Date().toISOString();
      if (response.status === 404) {
        this.webState = {
          ...this.webState,
          status: 'no-releases',
          lastCheckedAt: checkedAt,
          latestRelease: null,
          errorMessage: opts.silent ? null : 'No published GitHub releases are available yet.',
        };
        this.emit();
        return { ...this.webState };
      }
      if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
        this.webState = {
          ...this.webState,
          status: opts.silent ? 'idle' : 'error',
          lastCheckedAt: checkedAt,
          errorMessage: opts.silent ? null : 'GitHub API rate limit reached. Please try again later.',
        };
        this.emit();
        return { ...this.webState };
      }
      if (!response.ok) {
        this.webState = {
          ...this.webState,
          status: opts.silent ? 'idle' : 'error',
          lastCheckedAt: checkedAt,
          errorMessage: opts.silent ? null : `GitHub Releases returned HTTP ${response.status}.`,
        };
        this.emit();
        return { ...this.webState };
      }

      const payload = (await response.json()) as GitHubReleaseApiPayload;
      const selected = selectWindowsReleaseAssets(payload, false, RELEASE_CONFIG);
      if (!selected.ok) {
        this.webState = {
          ...this.webState,
          status: opts.silent ? 'idle' : 'error',
          lastCheckedAt: checkedAt,
          errorMessage: opts.silent ? null : selected.error,
        };
        this.emit();
        return { ...this.webState };
      }

      const hasUpdate = isNewerVersion(selected.release.version, this.webState.currentVersion);
      const fullBytes = selected.release.installerAsset.size;
      const appLayerBytes = selected.release.appLayerAsset?.size ?? 0;
      const webUpdatePlan = hasUpdate
        ? {
            mode: 'full-installer' as const,
            fromVersion: this.webState.currentVersion,
            toVersion: selected.release.version,
            downloadBytes: fullBytes,
            fullDownloadBytes: fullBytes,
            savedBytes: 0,
            savedPercent: 0,
            changedFiles: 0,
            addedFiles: 0,
            deletedFiles: 0,
            unchangedFiles: 0,
            versionChain: [this.webState.currentVersion, selected.release.version],
            fallbackReason:
              appLayerBytes > 0
                ? `Browser preview downloads the full Windows Setup installer for first-time installation. Once installed, the desktop app applies compact differential updates (modular app layer is ${(appLayerBytes / 1024).toFixed(0)} KB).`
                : 'Browser preview downloads the Windows Setup installer directly. Once installed, the desktop app receives compact differential delta patches for future releases.',
            steps: [
              {
                fromVersion: this.webState.currentVersion,
                toVersion: selected.release.version,
                assetName: selected.release.installerAsset.name,
                downloadUrl: selected.release.installerAsset.browserDownloadUrl,
                size: fullBytes,
                sha256: '',
                kind: 'full-installer' as const,
              },
            ],
            changedModules: ['Full Installer Package'],
          }
        : null;

      this.webState = {
        ...this.webState,
        status: hasUpdate ? 'available' : 'up-to-date',
        lastCheckedAt: checkedAt,
        latestRelease: selected.release,
        updatePlan: webUpdatePlan,
        errorMessage: null,
        canFallbackToFullInstaller: false,
      };
      this.emit();
      return { ...this.webState };
    } catch {
      this.webState = {
        ...this.webState,
        status: opts.silent ? 'idle' : 'error',
        lastCheckedAt: new Date().toISOString(),
        errorMessage: opts.silent
          ? null
          : 'Unable to reach GitHub Releases. Verify your internet connection and try again.',
      };
      this.emit();
      return { ...this.webState };
    }
  }

  async downloadUpdate(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.downloadUpdate();
      this.webState = next;
      this.emit();
      return next;
    }
    // Browser fallback opens the official GitHub HTTPS asset URL directly.
    const url = this.webState.latestRelease?.installerAsset.browserDownloadUrl;
    if (url && typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    return { ...this.webState };
  }

  async pauseDownload(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      return window.desktopUpdater!.pauseDownload();
    }
    return { ...this.webState };
  }

  async resumeDownload(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      return window.desktopUpdater!.resumeDownload();
    }
    return this.downloadUpdate();
  }

  async cancelDownload(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      return window.desktopUpdater!.cancelDownload();
    }
    return { ...this.webState };
  }

  async switchToFullInstaller(): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.switchToFullInstaller();
      this.webState = next;
      this.emit();
      return next;
    }
    return { ...this.webState };
  }

  async installUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.isDesktop) {
      return window.desktopUpdater!.installUpdate();
    }
    return {
      ok: false,
      error: 'Automatic in-place installation runs in the Windows desktop app. Download the Setup .exe from GitHub Releases.',
    };
  }

  async postponeUpdate(version: string): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.postponeUpdate(version);
      this.webState = next;
      this.emit();
      return next;
    }
    this.webState = { ...this.webState, postponedVersion: version };
    this.emit();
    return { ...this.webState };
  }

  async setAutoCheck(enabled: boolean): Promise<UpdateStateSnapshot> {
    if (this.isDesktop) {
      const next = await window.desktopUpdater!.setAutoCheck(enabled);
      this.webState = next;
      this.emit();
      return next;
    }
    this.webState = { ...this.webState, autoCheckOnStartup: enabled };
    this.emit();
    return { ...this.webState };
  }

  async consumePostUpdateReport(): Promise<PostUpdateReport | null> {
    if (this.isDesktop) {
      const report = await window.desktopUpdater!.consumePostUpdateReport();
      this.webState = { ...this.webState, postUpdateReport: null };
      this.emit();
      return report;
    }
    return null;
  }

  async openReleasePage(url?: string): Promise<void> {
    if (this.isDesktop) {
      await window.desktopUpdater!.openReleasePage(url);
      return;
    }
    const target = url ?? this.webState.releasesPageUrl;
    if (typeof window !== 'undefined' && target.startsWith('https://')) {
      window.open(target, '_blank', 'noopener,noreferrer');
    }
  }
}
