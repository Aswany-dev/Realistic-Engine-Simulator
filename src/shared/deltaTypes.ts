export type ModuleCategory =
  | 'runtime'
  | 'electron-main'
  | 'ui-vendor'
  | 'ui-bundle'
  | 'dsp-worklet'
  | 'engine-configs'
  | 'audio-library'
  | 'updater'
  | 'metadata';

export interface ManifestFileEntry {
  path: string;
  size: number;
  sha256: string;
  category: ModuleCategory;
  fileVersion: string;
  assetName?: string;
  assetSize?: number;
  assetSha256?: string;
  downloadUrl?: string;
}

export interface DeltaPatchEntry {
  path: string;
  op: 'patch' | 'add' | 'replace' | 'delete';
  category: ModuleCategory;
  encoding: 'resdelta-zstd' | 'raw-zstd' | 'delete';
  sourceSha256?: string;
  targetSha256?: string;
  sourceSize?: number;
  targetSize?: number;
  offset: number;
  length: number;
  payloadSha256?: string;
}

export interface DeltaPackageDescriptor {
  fromVersion: string;
  toVersion: string;
  assetName: string;
  downloadUrl: string;
  size: number;
  sha256: string;
  changedFileCount: number;
  addedFileCount: number;
  deletedFileCount: number;
  unchangedFileCount: number;
  entries: DeltaPatchEntry[];
}

export interface AppLayerDescriptor {
  name: string;
  downloadUrl: string;
  size: number;
  sha256: string;
}

export interface UpdateManifest {
  schemaVersion: 1;
  appId: string;
  version: string;
  tagName: string;
  platform: 'win32';
  arch: 'x64';
  packagingFormat: 'modular-unpacked-v1';
  generatedAt: string;
  totalInstallSize: number;
  fullInstallerSize: number;
  fullInstallerAsset: string;
  fullInstallerUrl: string;
  fullInstallerSha256: string;
  audioLibraryVersion: string;
  appLayerAsset?: AppLayerDescriptor;
  files: ManifestFileEntry[];
  deltas: DeltaPackageDescriptor[];
}

export interface InstalledAppManifest {
  schemaVersion: 1;
  appId: string;
  version: string;
  platform: 'win32';
  arch: 'x64';
  packagingFormat: 'modular-unpacked-v1';
  generatedAt: string;
  audioLibraryVersion: string;
  totalInstallSize: number;
  files: ManifestFileEntry[];
}

export type UpdateStrategyMode = 'delta-direct' | 'delta-chain' | 'file-sync' | 'full-installer';

export interface UpdatePlanStep {
  fromVersion: string;
  toVersion: string;
  assetName: string;
  downloadUrl: string;
  size: number;
  sha256: string;
  kind: 'delta-package' | 'app-layer' | 'file-asset' | 'full-installer';
  targetRelativePath?: string;
}

export interface UpdatePlan {
  mode: UpdateStrategyMode;
  fromVersion: string;
  toVersion: string;
  downloadBytes: number;
  fullDownloadBytes: number;
  savedBytes: number;
  savedPercent: number;
  changedFiles: number;
  addedFiles: number;
  deletedFiles: number;
  unchangedFiles: number;
  versionChain: string[];
  fallbackReason: string | null;
  steps: UpdatePlanStep[];
  changedModules: string[];
}

export interface PatchProgress {
  phase:
    | 'downloading'
    | 'verifying-patches'
    | 'applying-patches'
    | 'verifying-output'
    | 'backing-up'
    | 'committing'
    | 'rolling-back';
  completedFiles: number;
  totalFiles: number;
  currentFile: string;
  percent: number;
  message: string;
}

export interface DeltaTransactionFile {
  relativePath: string;
  expectedSha256: string;
}

export interface DeltaTransactionPlan {
  schemaVersion: 1;
  mode: 'delta-transaction';
  fromVersion: string;
  toVersion: string;
  installDir: string;
  stagingRoot: string;
  backupDir: string;
  targetExePath: string;
  downloadedBytes: number;
  fullSizeBytes: number;
  savedPercent: number;
  replaceFiles: DeltaTransactionFile[];
  deleteFiles: string[];
}
