import type { PatchProgress, UpdatePlan } from './deltaTypes';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'patching'
  | 'ready-to-install'
  | 'installing'
  | 'error'
  | 'no-releases';

export type AuthenticodeStatus =
  | 'Valid'
  | 'NotSigned'
  | 'HashMismatch'
  | 'NotTrusted'
  | 'UnknownError'
  | 'SkippedNonWindows';

export interface ReleaseAssetInfo {
  name: string;
  browserDownloadUrl: string;
  size: number;
  contentType: string;
}

export interface ReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string;
  isPortableBuild: boolean;
  installerAsset: ReleaseAssetInfo;
  portableAsset: ReleaseAssetInfo | null;
  checksumAsset: ReleaseAssetInfo;
  manifestAsset: ReleaseAssetInfo | null;
  appLayerAsset: ReleaseAssetInfo | null;
  deltaAssets: ReleaseAssetInfo[];
}

export interface DownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  bytesPerSecond: number;
  etaSeconds: number | null;
}

export interface VerificationResult {
  httpsVerified: boolean;
  checksumVerified: boolean;
  expectedSha256: string;
  actualSha256: string;
  authenticodeStatus: AuthenticodeStatus;
  authenticodeSubject: string | null;
  authenticodeThumbprint: string | null;
  signatureMessage: string;
  passed: boolean;
}

export interface PostUpdateReport {
  status: 'success' | 'failed';
  fromVersion: string;
  toVersion: string;
  message: string;
  completedAt: string;
  mode?: 'delta' | 'nsis' | 'portable';
  rolledBack?: boolean;
  downloadedBytes?: number;
  fullSizeBytes?: number;
  savedPercent?: number;
}

export type PackagingMode = 'modular' | 'portable' | 'legacy-asar' | 'web';

export interface UpdateStateSnapshot {
  status: UpdateStatus;
  currentVersion: string;
  isDesktop: boolean;
  isPortable: boolean;
  packagingMode: PackagingMode;
  repository: string;
  releasesPageUrl: string;
  lastCheckedAt: string | null;
  postponedVersion: string | null;
  latestRelease: ReleaseInfo | null;
  updatePlan: UpdatePlan | null;
  progress: DownloadProgress | null;
  patchProgress: PatchProgress | null;
  verification: VerificationResult | null;
  downloadedFilePath: string | null;
  installStage: string | null;
  errorMessage: string | null;
  canFallbackToFullInstaller: boolean;
  postUpdateReport: PostUpdateReport | null;
  autoCheckOnStartup: boolean;
}

export interface AppRuntimeInfo {
  version: string;
  isDesktop: boolean;
  isPortable: boolean;
  platform: string;
  arch: string;
  userDataPath: string | null;
}

export interface DesktopUpdaterBridge {
  getAppInfo: () => Promise<AppRuntimeInfo>;
  getState: () => Promise<UpdateStateSnapshot>;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<UpdateStateSnapshot>;
  downloadUpdate: () => Promise<UpdateStateSnapshot>;
  pauseDownload: () => Promise<UpdateStateSnapshot>;
  resumeDownload: () => Promise<UpdateStateSnapshot>;
  cancelDownload: () => Promise<UpdateStateSnapshot>;
  switchToFullInstaller: () => Promise<UpdateStateSnapshot>;
  installUpdate: () => Promise<{ ok: boolean; error?: string }>;
  postponeUpdate: (version: string) => Promise<UpdateStateSnapshot>;
  setAutoCheck: (enabled: boolean) => Promise<UpdateStateSnapshot>;
  consumePostUpdateReport: () => Promise<PostUpdateReport | null>;
  openReleasePage: (url?: string) => Promise<boolean>;
  onStateChange: (callback: (state: UpdateStateSnapshot) => void) => () => void;
  onOpenModal?: (callback: () => void) => () => void;
}

declare global {
  interface Window {
    desktopUpdater?: DesktopUpdaterBridge;
  }
}
