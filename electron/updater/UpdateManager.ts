import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RELEASE_CONFIG, getOfficialRepoLabel, getReleasesPageUrl, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { isNewerVersion } from '../../src/shared/semver';
import type { PostUpdateReport, UpdateStateSnapshot } from '../../src/shared/updateTypes';
import {
  DownloadCancelledError,
  DownloadPausedError,
  downloadTextAsset,
  downloadWithResume,
} from './downloader';
import { fetchLatestGitHubRelease, type GitHubClientOptions } from './githubClient';
import { launchWindowsInstallerHandoff } from './installerHandoff';
import { verifyDownloadedInstaller, type AuthenticodeCheckFn } from './verifier';

interface PersistedUpdaterPrefs {
  autoCheckOnStartup: boolean;
  lastCheckedAt: string | null;
  postponedVersion: string | null;
}

export interface UpdateManagerOptions {
  currentVersion: string;
  userDataPath: string;
  currentExePath: string;
  portableExecutablePath: string | null;
  helperScriptPath: string;
  config?: ReleaseConfig;
  githubClientOptions?: GitHubClientOptions;
  allowLoopbackForTests?: boolean;
  authenticodeChecker?: AuthenticodeCheckFn;
  onBeforeQuitForInstall?: () => void;
  onStateChange?: (state: UpdateStateSnapshot) => void;
  installHandoffOverride?: typeof launchWindowsInstallerHandoff;
}

export class UpdateManager {
  private readonly config: ReleaseConfig;
  private readonly prefsPath: string;
  private readonly updatesDir: string;
  private readonly resultPath: string;
  private readonly options: UpdateManagerOptions;

  private state: UpdateStateSnapshot;
  private abortController: AbortController | null = null;
  private pausedFlag = false;
  private cancelledFlag = false;

  constructor(options: UpdateManagerOptions) {
    this.options = options;
    this.config = options.config ?? RELEASE_CONFIG;
    this.updatesDir = join(options.userDataPath, 'updates');
    this.prefsPath = join(options.userDataPath, 'updater-prefs.json');
    this.resultPath = join(this.updatesDir, 'last-update-result.json');

    this.state = {
      status: 'idle',
      currentVersion: options.currentVersion,
      isDesktop: true,
      isPortable: Boolean(options.portableExecutablePath),
      repository: getOfficialRepoLabel(this.config),
      releasesPageUrl: getReleasesPageUrl(this.config),
      lastCheckedAt: null,
      postponedVersion: null,
      latestRelease: null,
      progress: null,
      verification: null,
      downloadedFilePath: null,
      installStage: null,
      errorMessage: null,
      postUpdateReport: null,
      autoCheckOnStartup: true,
    };
  }

  async init(): Promise<UpdateStateSnapshot> {
    await mkdir(this.updatesDir, { recursive: true });
    try {
      const raw = await readFile(this.prefsPath, 'utf8');
      const prefs = JSON.parse(raw) as Partial<PersistedUpdaterPrefs>;
      this.state.autoCheckOnStartup =
        typeof prefs.autoCheckOnStartup === 'boolean' ? prefs.autoCheckOnStartup : true;
      this.state.lastCheckedAt = typeof prefs.lastCheckedAt === 'string' ? prefs.lastCheckedAt : null;
      this.state.postponedVersion = typeof prefs.postponedVersion === 'string' ? prefs.postponedVersion : null;
    } catch {
      // Fresh install defaults
    }

    try {
      const rawReport = await readFile(this.resultPath, 'utf8');
      const report = JSON.parse(rawReport) as PostUpdateReport;
      if (report && (report.status === 'success' || report.status === 'failed')) {
        this.state.postUpdateReport = report;
      }
    } catch {
      // No pending post-update report
    }

    this.emit();
    return this.getState();
  }

  getState(): UpdateStateSnapshot {
    return { ...this.state };
  }

  private async savePrefs(): Promise<void> {
    const prefs: PersistedUpdaterPrefs = {
      autoCheckOnStartup: this.state.autoCheckOnStartup,
      lastCheckedAt: this.state.lastCheckedAt,
      postponedVersion: this.state.postponedVersion,
    };
    await mkdir(this.options.userDataPath, { recursive: true });
    await writeFile(this.prefsPath, JSON.stringify(prefs, null, 2), 'utf8');
  }

  private emit(): void {
    this.options.onStateChange?.(this.getState());
  }

  async setAutoCheck(enabled: boolean): Promise<UpdateStateSnapshot> {
    this.state.autoCheckOnStartup = Boolean(enabled);
    await this.savePrefs();
    this.emit();
    return this.getState();
  }

  async postponeUpdate(version: string): Promise<UpdateStateSnapshot> {
    this.state.postponedVersion = version;
    await this.savePrefs();
    this.emit();
    return this.getState();
  }

  async consumePostUpdateReport(): Promise<PostUpdateReport | null> {
    const current = this.state.postUpdateReport;
    this.state.postUpdateReport = null;
    await unlink(this.resultPath).catch(() => undefined);
    this.emit();
    return current;
  }

  async checkForUpdates(opts: { silent?: boolean } = {}): Promise<UpdateStateSnapshot> {
    if (this.state.status === 'downloading' || this.state.status === 'verifying' || this.state.status === 'installing') {
      return this.getState();
    }

    if (!opts.silent) {
      this.state.status = 'checking';
      this.state.errorMessage = null;
      this.emit();
    }

    const result = await fetchLatestGitHubRelease(Boolean(this.options.portableExecutablePath), {
      config: this.config,
      ...this.options.githubClientOptions,
    });

    this.state.lastCheckedAt = new Date().toISOString();
    await this.savePrefs();

    if (!result.ok) {
      if (result.code === 'NO_RELEASES') {
        this.state.status = 'no-releases';
        this.state.latestRelease = null;
        this.state.errorMessage = opts.silent ? null : result.message;
      } else {
        this.state.status = opts.silent ? 'idle' : 'error';
        this.state.errorMessage = opts.silent ? null : result.message;
      }
      this.emit();
      return this.getState();
    }

    const release = result.release;
    this.state.latestRelease = release;

    // Strict forward-only upgrade guard (prevents accidental downgrade or reinstall loops)
    if (isNewerVersion(release.version, this.options.currentVersion)) {
      this.state.status = 'available';
      this.state.errorMessage = null;
    } else {
      this.state.status = 'up-to-date';
      this.state.errorMessage = null;
    }

    this.emit();
    return this.getState();
  }

  async downloadUpdate(): Promise<UpdateStateSnapshot> {
    const release = this.state.latestRelease;
    if (!release) {
      this.state.status = 'error';
      this.state.errorMessage = 'No release selected. Check for updates first.';
      this.emit();
      return this.getState();
    }

    if (!isNewerVersion(release.version, this.options.currentVersion)) {
      this.state.status = 'up-to-date';
      this.state.errorMessage = `Blocked downgrade attempt (v${release.version} is not newer than installed v${this.options.currentVersion}).`;
      this.emit();
      return this.getState();
    }

    const versionDir = join(this.updatesDir, release.version);
    const destPath = join(versionDir, release.installerAsset.name);

    this.pausedFlag = false;
    this.cancelledFlag = false;
    this.abortController = new AbortController();
    this.state.status = 'downloading';
    this.state.errorMessage = null;
    this.state.verification = null;
    this.emit();

    try {
      const filePath = await downloadWithResume({
        url: release.installerAsset.browserDownloadUrl,
        destPath,
        expectedSize: release.installerAsset.size,
        config: this.config,
        signal: this.abortController.signal,
        allowLoopbackForTests: this.options.allowLoopbackForTests,
        isPaused: () => this.pausedFlag,
        isCancelled: () => this.cancelledFlag,
        onProgress: (progress) => {
          this.state.progress = progress;
          this.emit();
        },
      });

      this.state.status = 'verifying';
      this.state.downloadedFilePath = filePath;
      this.emit();

      const checksumManifest = await downloadTextAsset(
        release.checksumAsset.browserDownloadUrl,
        this.config,
        Boolean(this.options.allowLoopbackForTests)
      );

      const verification = await verifyDownloadedInstaller(
        filePath,
        release.installerAsset.name,
        checksumManifest,
        this.config,
        this.options.authenticodeChecker
      );

      this.state.verification = verification;
      if (!verification.passed) {
        this.state.status = 'error';
        this.state.downloadedFilePath = null;
        this.state.errorMessage = verification.signatureMessage;
        this.emit();
        return this.getState();
      }

      this.state.status = 'ready-to-install';
      this.state.errorMessage = null;
      this.emit();
      return this.getState();
    } catch (err) {
      if (err instanceof DownloadPausedError) {
        this.state.status = 'paused';
        this.state.errorMessage = null;
      } else if (err instanceof DownloadCancelledError) {
        this.state.status = 'available';
        this.state.progress = null;
        this.state.downloadedFilePath = null;
        this.state.errorMessage = null;
        await rm(versionDir, { recursive: true, force: true }).catch(() => undefined);
      } else {
        this.state.status = 'error';
        this.state.errorMessage = err instanceof Error ? err.message : 'Download failed.';
      }
      this.emit();
      return this.getState();
    } finally {
      this.abortController = null;
    }
  }

  async pauseDownload(): Promise<UpdateStateSnapshot> {
    if (this.state.status === 'downloading') {
      this.pausedFlag = true;
      this.abortController?.abort();
    }
    return this.getState();
  }

  async resumeDownload(): Promise<UpdateStateSnapshot> {
    if (this.state.status === 'paused' || this.state.status === 'error') {
      return this.downloadUpdate();
    }
    return this.getState();
  }

  async cancelDownload(): Promise<UpdateStateSnapshot> {
    if (this.state.status === 'downloading') {
      this.cancelledFlag = true;
      this.abortController?.abort();
      return this.getState();
    }

    const version = this.state.latestRelease?.version;
    if (version) {
      await rm(join(this.updatesDir, version), { recursive: true, force: true }).catch(() => undefined);
    }
    this.state.progress = null;
    this.state.verification = null;
    this.state.downloadedFilePath = null;
    this.state.status = this.state.latestRelease ? 'available' : 'idle';
    this.state.errorMessage = null;
    this.emit();
    return this.getState();
  }

  async installUpdate(): Promise<{ ok: boolean; error?: string }> {
    const release = this.state.latestRelease;
    if (
      this.state.status !== 'ready-to-install' ||
      !release ||
      !this.state.downloadedFilePath ||
      !this.state.verification?.passed
    ) {
      return { ok: false, error: 'No verified update package is ready to install.' };
    }

    if (!isNewerVersion(release.version, this.options.currentVersion)) {
      return { ok: false, error: 'Refused to install an older or equal version.' };
    }

    this.state.status = 'installing';
    this.state.installStage = 'Preparing safe shutdown and launching installer...';
    this.emit();

    const launcher = this.options.installHandoffOverride ?? launchWindowsInstallerHandoff;
    const handoff = await launcher({
      installerPath: this.state.downloadedFilePath,
      userDataPath: this.options.userDataPath,
      currentExePath: this.options.currentExePath,
      portableExecutablePath: this.options.portableExecutablePath,
      fromVersion: this.options.currentVersion,
      toVersion: release.version,
      helperScriptPath: this.options.helperScriptPath,
    });

    if (!handoff.ok) {
      this.state.status = 'ready-to-install';
      this.state.installStage = null;
      this.state.errorMessage = handoff.error ?? 'Failed to launch installer.';
      this.emit();
      return handoff;
    }

    this.state.installStage = 'Closing application to apply update...';
    this.emit();
    setTimeout(() => {
      this.options.onBeforeQuitForInstall?.();
    }, 350);

    return { ok: true };
  }
}
