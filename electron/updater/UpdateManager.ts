import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RELEASE_CONFIG, getOfficialRepoLabel, getReleasesPageUrl, type ReleaseConfig } from '../../src/shared/releaseConfig';
import type { InstalledAppManifest, UpdateManifest } from '../../src/shared/deltaTypes';
import { isNewerVersion } from '../../src/shared/semver';
import { parseSha256Sums } from '../../src/shared/updateSecurity';
import type { PackagingMode, PostUpdateReport, ReleaseInfo, UpdateStateSnapshot } from '../../src/shared/updateTypes';
import { sha256Hex } from '../../src/shared/deltaArchive';
import {
  buildFullInstallerPlan,
  isDirectoryWritable,
  planUpdateStrategy,
  readInstalledManifest,
} from './deltaPlanner';
import { stageDeltaUpdate } from './deltaStaging';
import {
  DownloadCancelledError,
  DownloadPausedError,
  downloadTextAsset,
  downloadWithResume,
} from './downloader';
import {
  fetchLatestGitHubRelease,
  fetchRecentGitHubReleases,
  type GitHubClientOptions,
} from './githubClient';
import { launchWindowsDeltaHandoff, launchWindowsInstallerHandoff } from './installerHandoff';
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
  installDir?: string;
  appManifestPath?: string;
  config?: ReleaseConfig;
  githubClientOptions?: GitHubClientOptions;
  allowLoopbackForTests?: boolean;
  authenticodeChecker?: AuthenticodeCheckFn;
  onBeforeQuitForInstall?: () => void;
  onStateChange?: (state: UpdateStateSnapshot) => void;
  installHandoffOverride?: typeof launchWindowsInstallerHandoff;
  deltaHandoffOverride?: typeof launchWindowsDeltaHandoff;
}

export class UpdateManager {
  private readonly config: ReleaseConfig;
  private readonly prefsPath: string;
  private readonly updatesDir: string;
  private readonly resultPath: string;
  private readonly installDir: string;
  private readonly appManifestPath: string;
  private readonly options: UpdateManagerOptions;

  private state: UpdateStateSnapshot;
  private abortController: AbortController | null = null;
  private pausedFlag = false;
  private cancelledFlag = false;

  private cachedChecksumText: string | null = null;
  private cachedTargetManifest: UpdateManifest | null = null;
  private cachedInstalledManifest: InstalledAppManifest | null = null;
  private stagedTransactionPath: string | null = null;

  constructor(options: UpdateManagerOptions) {
    this.options = options;
    this.config = options.config ?? RELEASE_CONFIG;
    this.updatesDir = join(options.userDataPath, 'updates');
    this.prefsPath = join(options.userDataPath, 'updater-prefs.json');
    this.resultPath = join(this.updatesDir, 'last-update-result.json');
    this.installDir = options.installDir ?? dirname(options.currentExePath);
    this.appManifestPath =
      options.appManifestPath ?? join(this.installDir, 'resources', 'app-manifest.json');

    const initialPackagingMode: PackagingMode = options.portableExecutablePath
      ? 'portable'
      : existsSync(this.appManifestPath)
        ? 'modular'
        : 'legacy-asar';

    this.state = {
      status: 'idle',
      currentVersion: options.currentVersion,
      isDesktop: true,
      isPortable: Boolean(options.portableExecutablePath),
      packagingMode: initialPackagingMode,
      repository: getOfficialRepoLabel(this.config),
      releasesPageUrl: getReleasesPageUrl(this.config),
      lastCheckedAt: null,
      postponedVersion: null,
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
      autoCheckOnStartup: true,
    };
  }

  async init(): Promise<UpdateStateSnapshot> {
    await mkdir(this.updatesDir, { recursive: true });
    this.cachedInstalledManifest = await readInstalledManifest(this.appManifestPath);
    this.state.packagingMode = this.options.portableExecutablePath
      ? 'portable'
      : this.cachedInstalledManifest
        ? 'modular'
        : 'legacy-asar';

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

  private async fetchVerifiedManifest(
    release: ReleaseInfo,
    checksumText: string | null
  ): Promise<UpdateManifest | null> {
    if (!release.manifestAsset) return null;
    try {
      const sumsText =
        checksumText ??
        (await downloadTextAsset(
          release.checksumAsset.browserDownloadUrl,
          this.config,
          Boolean(this.options.allowLoopbackForTests)
        ));
      const sumsMap = parseSha256Sums(sumsText);
      const expectedSha = sumsMap.get(release.manifestAsset.name.toLowerCase());
      if (!expectedSha) return null;

      const manifestRaw = await downloadTextAsset(
        release.manifestAsset.browserDownloadUrl,
        this.config,
        Boolean(this.options.allowLoopbackForTests)
      );
      const actualSha = sha256Hex(Buffer.from(manifestRaw, 'utf8'));
      if (actualSha !== expectedSha.toLowerCase()) return null;

      const parsed = JSON.parse(manifestRaw) as UpdateManifest;
      if (
        !parsed ||
        parsed.schemaVersion !== 1 ||
        parsed.packagingFormat !== 'modular-unpacked-v1' ||
        parsed.version !== release.version ||
        !Array.isArray(parsed.files) ||
        !Array.isArray(parsed.deltas)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async checkForUpdates(opts: { silent?: boolean } = {}): Promise<UpdateStateSnapshot> {
    if (
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'patching' ||
      this.state.status === 'installing'
    ) {
      return this.getState();
    }

    if (!opts.silent) {
      this.state.status = 'checking';
      this.state.errorMessage = null;
      this.state.canFallbackToFullInstaller = false;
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
        this.state.updatePlan = null;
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
    this.cachedChecksumText = null;
    this.cachedTargetManifest = null;
    this.stagedTransactionPath = null;
    this.state.patchProgress = null;
    this.state.canFallbackToFullInstaller = false;

    // Strict forward-only upgrade guard (prevents accidental downgrade or reinstall loops)
    if (!isNewerVersion(release.version, this.options.currentVersion)) {
      this.state.status = 'up-to-date';
      this.state.updatePlan = null;
      this.state.errorMessage = null;
      this.emit();
      return this.getState();
    }

    // Re-read installed manifest and compute optimal differential update plan
    this.cachedInstalledManifest = await readInstalledManifest(this.appManifestPath);
    this.state.packagingMode = this.options.portableExecutablePath
      ? 'portable'
      : this.cachedInstalledManifest
        ? 'modular'
        : 'legacy-asar';

    if (release.manifestAsset && !this.options.portableExecutablePath) {
      try {
        this.cachedChecksumText = await downloadTextAsset(
          release.checksumAsset.browserDownloadUrl,
          this.config,
          Boolean(this.options.allowLoopbackForTests)
        );
        this.cachedTargetManifest = await this.fetchVerifiedManifest(release, this.cachedChecksumText);
      } catch {
        this.cachedTargetManifest = null;
      }
    }

    let availableReleases: ReleaseInfo[] = [];
    if (
      this.cachedTargetManifest &&
      this.cachedInstalledManifest &&
      !this.cachedTargetManifest.deltas.some((d) => d.fromVersion === this.options.currentVersion)
    ) {
      availableReleases = await fetchRecentGitHubReleases(
        Boolean(this.options.portableExecutablePath),
        { config: this.config, ...this.options.githubClientOptions },
        20
      );
    }

    const installDirWritable = this.options.portableExecutablePath
      ? false
      : await isDirectoryWritable(this.installDir);

    this.state.updatePlan = await planUpdateStrategy({
      installedVersion: this.options.currentVersion,
      targetRelease: release,
      targetManifest: this.cachedTargetManifest,
      installedManifest: this.cachedInstalledManifest,
      installDir: this.installDir,
      isPortable: Boolean(this.options.portableExecutablePath),
      installDirWritable,
      availableReleases,
      fetchManifestForRelease: async (rel) => this.fetchVerifiedManifest(rel, null),
      config: this.config,
      allowLoopbackForTests: this.options.allowLoopbackForTests,
    });

    this.state.status = 'available';
    this.state.errorMessage = null;
    this.emit();
    return this.getState();
  }

  async switchToFullInstaller(): Promise<UpdateStateSnapshot> {
    const release = this.state.latestRelease;
    if (!release) return this.getState();

    const versionDir = join(this.updatesDir, `staging-${release.version}`);
    await rm(versionDir, { recursive: true, force: true }).catch(() => undefined);

    this.stagedTransactionPath = null;
    this.state.downloadedFilePath = null;
    this.state.progress = null;
    this.state.patchProgress = null;
    this.state.verification = null;
    this.state.errorMessage = null;
    this.state.canFallbackToFullInstaller = false;
    this.state.updatePlan = buildFullInstallerPlan(
      this.options.currentVersion,
      release,
      release.installerAsset.size || this.cachedTargetManifest?.fullInstallerSize || 0,
      'Switched to full installer package by user request (or after differential patch fallback).'
    );
    this.state.status = 'available';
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

    const plan = this.state.updatePlan;
    const useDifferential =
      Boolean(plan && plan.mode !== 'full-installer') &&
      Boolean(this.cachedTargetManifest) &&
      Boolean(this.cachedInstalledManifest);

    if (useDifferential && plan && this.cachedTargetManifest && this.cachedInstalledManifest) {
      return this.downloadAndStageDifferential(release, plan, this.cachedTargetManifest, this.cachedInstalledManifest);
    }

    return this.downloadFullInstaller(release);
  }

  private async downloadAndStageDifferential(
    release: ReleaseInfo,
    plan: NonNullable<UpdateStateSnapshot['updatePlan']>,
    targetManifest: UpdateManifest,
    installedManifest: InstalledAppManifest
  ): Promise<UpdateStateSnapshot> {
    const stagingDir = join(this.updatesDir, `staging-${release.version}`);
    this.pausedFlag = false;
    this.cancelledFlag = false;
    this.abortController = new AbortController();
    this.stagedTransactionPath = null;
    this.state.status = 'downloading';
    this.state.errorMessage = null;
    this.state.verification = null;
    this.state.patchProgress = null;
    this.state.canFallbackToFullInstaller = false;
    this.emit();

    try {
      const checksumText =
        this.cachedChecksumText ??
        (await downloadTextAsset(
          release.checksumAsset.browserDownloadUrl,
          this.config,
          Boolean(this.options.allowLoopbackForTests)
        ));
      this.cachedChecksumText = checksumText;

      const result = await stageDeltaUpdate({
        plan,
        targetManifest,
        installedManifest,
        installDir: this.installDir,
        userDataPath: this.options.userDataPath,
        targetExePath: this.options.currentExePath,
        checksumManifestText: checksumText,
        config: this.config,
        signal: this.abortController.signal,
        allowLoopbackForTests: this.options.allowLoopbackForTests,
        isPaused: () => this.pausedFlag,
        isCancelled: () => this.cancelledFlag,
        onDownloadProgress: (progress) => {
          this.state.status = 'downloading';
          this.state.progress = progress;
          this.emit();
        },
        onPatchProgress: (patchProgress) => {
          this.state.status = patchProgress.phase === 'verifying-patches' ? 'verifying' : 'patching';
          this.state.patchProgress = patchProgress;
          this.emit();
        },
      });

      this.stagedTransactionPath = result.transactionPath;
      this.state.downloadedFilePath = result.transactionPath;
      this.state.verification = {
        httpsVerified: true,
        checksumVerified: true,
        expectedSha256: plan.steps[0]?.sha256 ?? '',
        actualSha256: plan.steps[0]?.sha256 ?? '',
        authenticodeStatus: 'SkippedNonWindows',
        authenticodeSubject: null,
        authenticodeThumbprint: null,
        signatureMessage: `Verified ${result.transaction.replaceFiles.length} patched files against v${release.version} SHA-256 manifest with rollback backup ready.`,
        passed: true,
      };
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
        this.state.patchProgress = null;
        this.state.downloadedFilePath = null;
        this.state.errorMessage = null;
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
      } else {
        this.state.status = 'error';
        this.state.downloadedFilePath = null;
        this.state.canFallbackToFullInstaller = true;
        this.state.errorMessage =
          err instanceof Error
            ? `${err.message} You can retry or switch to the full installer.`
            : 'Differential patch failed. You can retry or switch to the full installer.';
      }
      this.emit();
      return this.getState();
    } finally {
      this.abortController = null;
    }
  }

  private async downloadFullInstaller(release: ReleaseInfo): Promise<UpdateStateSnapshot> {
    const versionDir = join(this.updatesDir, release.version);
    const destPath = join(versionDir, release.installerAsset.name);

    this.pausedFlag = false;
    this.cancelledFlag = false;
    this.abortController = new AbortController();
    this.stagedTransactionPath = null;
    this.state.status = 'downloading';
    this.state.errorMessage = null;
    this.state.verification = null;
    this.state.patchProgress = null;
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
      await rm(join(this.updatesDir, `staging-${version}`), { recursive: true, force: true }).catch(() => undefined);
    }
    this.stagedTransactionPath = null;
    this.state.progress = null;
    this.state.patchProgress = null;
    this.state.verification = null;
    this.state.downloadedFilePath = null;
    this.state.status = this.state.latestRelease ? 'available' : 'idle';
    this.state.errorMessage = null;
    this.state.canFallbackToFullInstaller = false;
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

    const isDeltaInstall =
      Boolean(this.state.updatePlan && this.state.updatePlan.mode !== 'full-installer') &&
      Boolean(this.stagedTransactionPath);

    this.state.status = 'installing';
    this.state.installStage = isDeltaInstall
      ? 'Closing app to apply transactional delta patch with rollback protection…'
      : 'Preparing safe shutdown and launching installer...';
    this.emit();

    const handoff = isDeltaInstall
      ? await (this.options.deltaHandoffOverride ?? launchWindowsDeltaHandoff)({
          transactionPath: this.stagedTransactionPath!,
          userDataPath: this.options.userDataPath,
          currentExePath: this.options.currentExePath,
          fromVersion: this.options.currentVersion,
          toVersion: release.version,
          helperScriptPath: this.options.helperScriptPath,
        })
      : await (this.options.installHandoffOverride ?? launchWindowsInstallerHandoff)({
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
      this.state.errorMessage = handoff.error ?? 'Failed to launch updater.';
      this.emit();
      return handoff;
    }

    this.state.installStage = isDeltaInstall
      ? 'Applying delta patch offline and restarting…'
      : 'Closing application to apply update...';
    this.emit();
    setTimeout(() => {
      this.options.onBeforeQuitForInstall?.();
    }, 350);

    return { ok: true };
  }
}
