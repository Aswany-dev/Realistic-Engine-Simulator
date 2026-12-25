import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256Hex } from '../src/shared/deltaArchive';
import type {
  DeltaPackageDescriptor,
  InstalledAppManifest,
  ManifestFileEntry,
  UpdateManifest,
} from '../src/shared/deltaTypes';
import { RELEASE_CONFIG } from '../src/shared/releaseConfig';
import type { ReleaseInfo } from '../src/shared/updateTypes';
import { planUpdateStrategy } from '../electron/updater/deltaPlanner';

const BASE_DL = `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download`;
const FULL_INSTALLER_SIZE = 120 * 1024 * 1024; // 120 MB

function makeRelease(version: string, size = FULL_INSTALLER_SIZE): ReleaseInfo {
  return {
    tagName: `v${version}`,
    version,
    name: `Realistic Engine Simulator v${version}`,
    body: '',
    htmlUrl: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/v${version}`,
    publishedAt: '2026-12-25T23:00:00Z',
    isPortableBuild: false,
    installerAsset: {
      name: `Realistic-Engine-Simulator-Setup-${version}.exe`,
      browserDownloadUrl: `${BASE_DL}/v${version}/Realistic-Engine-Simulator-Setup-${version}.exe`,
      size,
      contentType: 'application/octet-stream',
    },
    portableAsset: null,
    checksumAsset: {
      name: 'SHA256SUMS.txt',
      browserDownloadUrl: `${BASE_DL}/v${version}/SHA256SUMS.txt`,
      size: 256,
      contentType: 'text/plain',
    },
    manifestAsset: {
      name: `update-manifest-${version}.json`,
      browserDownloadUrl: `${BASE_DL}/v${version}/update-manifest-${version}.json`,
      size: 4096,
      contentType: 'application/json',
    },
    appLayerAsset: {
      name: `app-layer-${version}.respack`,
      browserDownloadUrl: `${BASE_DL}/v${version}/app-layer-${version}.respack`,
      size: 180_000,
      contentType: 'application/octet-stream',
    },
    deltaAssets: [],
  };
}

function makeDelta(from: string, to: string, size: number, srcHash: string, dstHash: string): DeltaPackageDescriptor {
  return {
    fromVersion: from,
    toVersion: to,
    assetName: `delta-${from}-to-${to}.respatch`,
    downloadUrl: `${BASE_DL}/v${to}/delta-${from}-to-${to}.respatch`,
    size,
    sha256: 'd'.repeat(64),
    changedFileCount: 1,
    addedFileCount: 0,
    deletedFileCount: 0,
    unchangedFileCount: 1,
    entries: [
      {
        path: 'resources/app/dist/assets/dashboard.js',
        op: 'patch',
        category: 'ui-bundle',
        encoding: 'resdelta-zstd',
        sourceSha256: srcHash,
        targetSha256: dstHash,
        sourceSize: 100,
        targetSize: 100,
        offset: 0,
        length: size,
      },
    ],
  };
}

describe('Differential Update Planner (4-Tier Strategy)', () => {
  let installDir: string;
  let runtimeBytes: Buffer;
  let runtimeHash: string;
  let uiV1Bytes: Buffer;
  let uiV1Hash: string;
  let uiV2Hash: string;

  beforeEach(async () => {
    installDir = await mkdtemp(join(tmpdir(), 'res-planner-'));
    runtimeBytes = Buffer.from('electron-runtime-core-bytes');
    runtimeHash = sha256Hex(runtimeBytes);
    uiV1Bytes = Buffer.from('dashboard-v1.2.0-bundle');
    uiV1Hash = sha256Hex(uiV1Bytes);
    uiV2Hash = sha256Hex(Buffer.from('dashboard-v1.2.1-bundle'));

    await mkdir(join(installDir, 'resources/app/dist/assets'), { recursive: true });
    await writeFile(join(installDir, 'Realistic Engine Simulator.exe'), runtimeBytes);
    await writeFile(join(installDir, 'resources/app/dist/assets/dashboard.js'), uiV1Bytes);
  });

  afterEach(async () => {
    await rm(installDir, { recursive: true, force: true });
  });

  function baseFiles(uiHash: string, version: string): ManifestFileEntry[] {
    return [
      {
        path: 'Realistic Engine Simulator.exe',
        size: runtimeBytes.length,
        sha256: runtimeHash,
        category: 'runtime',
        fileVersion: '1.2.0',
      },
      {
        path: 'resources/app/dist/assets/dashboard.js',
        size: uiV1Bytes.length,
        sha256: uiHash,
        category: 'ui-bundle',
        fileVersion: version,
      },
    ];
  }

  function makeInstalled(version: string, uiHash: string): InstalledAppManifest {
    return {
      schemaVersion: 1,
      appId: RELEASE_CONFIG.appId,
      version,
      platform: 'win32',
      arch: 'x64',
      packagingFormat: 'modular-unpacked-v1',
      generatedAt: '2026-12-25T23:00:00Z',
      audioLibraryVersion: '1.0.0',
      totalInstallSize: 1000,
      files: baseFiles(uiHash, version),
    };
  }

  function makeTargetManifest(version: string, uiHash: string, deltas: DeltaPackageDescriptor[]): UpdateManifest {
    return {
      schemaVersion: 1,
      appId: RELEASE_CONFIG.appId,
      version,
      tagName: `v${version}`,
      platform: 'win32',
      arch: 'x64',
      packagingFormat: 'modular-unpacked-v1',
      generatedAt: '2026-12-25T23:00:00Z',
      totalInstallSize: 1000,
      fullInstallerSize: FULL_INSTALLER_SIZE,
      fullInstallerAsset: `Realistic-Engine-Simulator-Setup-${version}.exe`,
      fullInstallerUrl: `${BASE_DL}/v${version}/Realistic-Engine-Simulator-Setup-${version}.exe`,
      fullInstallerSha256: 'a'.repeat(64),
      audioLibraryVersion: '1.0.0',
      appLayerAsset: {
        name: `app-layer-${version}.respack`,
        downloadUrl: `${BASE_DL}/v${version}/app-layer-${version}.respack`,
        size: 180_000,
        sha256: 'b'.repeat(64),
      },
      files: baseFiles(uiHash, version),
      deltas,
    };
  }

  it('selects direct delta patch and calculates accurate data savings', async () => {
    const delta = makeDelta('1.2.0', '1.2.1', 120 * 1024, uiV1Hash, uiV2Hash);
    const plan = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest: makeTargetManifest('1.2.1', uiV2Hash, [delta]),
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: false,
      installDirWritable: true,
    });

    expect(plan.mode).toBe('delta-direct');
    expect(plan.downloadBytes).toBe(120 * 1024);
    expect(plan.savedPercent).toBeGreaterThan(99.8);
    expect(plan.fallbackReason).toBeNull();
    expect(plan.changedModules).toContain('Dashboard UI');
  });

  it('selects shortest-byte multi-hop delta chain via Dijkstra', async () => {
    const h1 = uiV1Hash;
    const h2 = sha256Hex(Buffer.from('v1.2.1'));
    const h3 = sha256Hex(Buffer.from('v1.2.2'));
    const h4 = sha256Hex(Buffer.from('v1.2.5'));

    // Expensive direct jump vs cheaper 3-hop chain
    const expensiveDirect = makeDelta('1.2.0', '1.2.5', 900_000, h1, h4);
    const hop1 = makeDelta('1.2.0', '1.2.1', 40_000, h1, h2);
    const hop2 = makeDelta('1.2.1', '1.2.2', 35_000, h2, h3);
    const hop3 = makeDelta('1.2.2', '1.2.5', 45_000, h3, h4);

    const plan = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.5'),
      targetManifest: makeTargetManifest('1.2.5', h4, [expensiveDirect, hop3]),
      installedManifest: makeInstalled('1.2.0', h1),
      intermediateManifests: [
        makeTargetManifest('1.2.1', h2, [hop1]),
        makeTargetManifest('1.2.2', h3, [hop2]),
      ],
      installDir,
      isPortable: false,
      installDirWritable: true,
    });

    expect(plan.mode).toBe('delta-chain');
    expect(plan.downloadBytes).toBe(120_000);
    expect(plan.versionChain).toEqual(['1.2.0', '1.2.1', '1.2.2', '1.2.5']);
    expect(plan.steps).toHaveLength(3);
  });

  it('uses selective modular file-sync when runtime is unchanged and no delta exists', async () => {
    const plan = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.8'),
      targetManifest: makeTargetManifest('1.2.8', uiV2Hash, []),
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: false,
      installDirWritable: true,
    });

    expect(plan.mode).toBe('file-sync');
    expect(plan.downloadBytes).toBe(180_000);
    expect(plan.savedPercent).toBeGreaterThan(99.8);
    expect(plan.steps[0].kind).toBe('app-layer');
  });

  it('falls back cleanly with explicit reasons for legacy ASAR, portable, unwritable dir, corrupted file, and oversized delta', async () => {
    const delta = makeDelta('1.2.0', '1.2.1', 50_000, uiV1Hash, uiV2Hash);
    const targetManifest = makeTargetManifest('1.2.1', uiV2Hash, [delta]);

    // 1. Legacy ASAR (missing installed manifest)
    const legacy = await planUpdateStrategy({
      installedVersion: '1.1.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest,
      installedManifest: null,
      installDir,
      isPortable: false,
      installDirWritable: true,
    });
    expect(legacy.mode).toBe('full-installer');
    expect(legacy.fallbackReason).toMatch(/legacy/i);

    // 2. Portable build
    const portable = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest,
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: true,
      installDirWritable: true,
    });
    expect(portable.mode).toBe('full-installer');
    expect(portable.fallbackReason).toMatch(/portable/i);

    // 3. Unwritable directory
    const readonly = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest,
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: false,
      installDirWritable: false,
    });
    expect(readonly.mode).toBe('full-installer');
    expect(readonly.fallbackReason).toMatch(/administrator/i);

    // 4. Oversized delta (>= 70% of full installer)
    const hugeDelta = makeDelta('1.2.0', '1.2.1', Math.floor(FULL_INSTALLER_SIZE * 0.8), uiV1Hash, uiV2Hash);
    const noLayerManifest = { ...makeTargetManifest('1.2.1', uiV2Hash, [hugeDelta]), appLayerAsset: undefined };
    const oversized = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest: noLayerManifest,
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: false,
      installDirWritable: true,
    });
    expect(oversized.mode).toBe('full-installer');
    expect(oversized.fallbackReason).toMatch(/70%/);

    // 5. Corrupted local base file
    await writeFile(join(installDir, 'resources/app/dist/assets/dashboard.js'), Buffer.from('corrupted-bytes'));
    const corrupt = await planUpdateStrategy({
      installedVersion: '1.2.0',
      targetRelease: makeRelease('1.2.1'),
      targetManifest,
      installedManifest: makeInstalled('1.2.0', uiV1Hash),
      installDir,
      isPortable: false,
      installDirWritable: true,
    });
    expect(corrupt.mode).toBe('full-installer');
    expect(corrupt.fallbackReason).toMatch(/missing or modified/i);
  });
});
