import { access, constants, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RELEASE_CONFIG, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { classifyFileCategory, formatModuleCategoryLabel } from '../../src/shared/deltaArchive';
import type {
  DeltaPackageDescriptor,
  InstalledAppManifest,
  ManifestFileEntry,
  ModuleCategory,
  UpdateManifest,
  UpdatePlan,
  UpdatePlanStep,
} from '../../src/shared/deltaTypes';
import { compareSemver } from '../../src/shared/semver';
import { validateInitialAssetUrl, validateRelativeInstallPath } from '../../src/shared/updateSecurity';
import type { ReleaseInfo } from '../../src/shared/updateTypes';
import { computeFileSha256 } from './verifier';

export interface PlanUpdateInput {
  installedVersion: string;
  targetRelease: ReleaseInfo;
  targetManifest: UpdateManifest | null;
  installedManifest: InstalledAppManifest | null;
  installDir: string;
  isPortable: boolean;
  installDirWritable: boolean;
  availableReleases?: ReleaseInfo[];
  intermediateManifests?: UpdateManifest[];
  fetchManifestForRelease?: (release: ReleaseInfo) => Promise<UpdateManifest | null>;
  config?: ReleaseConfig;
  allowLoopbackForTests?: boolean;
}

function isAllowedAssetUrl(url: string, config: ReleaseConfig, allowLoopback: boolean): boolean {
  if (allowLoopback) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') return true;
    } catch {
      return false;
    }
  }
  return validateInitialAssetUrl(url, config);
}

export async function isDirectoryWritable(dirPath: string): Promise<boolean> {
  try {
    await access(dirPath, constants.W_OK);
    const probePath = join(dirPath, `.res-write-probe-${process.pid}-${Date.now()}`);
    await writeFile(probePath, 'ok', 'utf8');
    await unlink(probePath);
    return true;
  } catch {
    return false;
  }
}

export async function readInstalledManifest(manifestPath: string): Promise<InstalledAppManifest | null> {
  try {
    const raw = await readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as InstalledAppManifest;
    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      parsed.packagingFormat === 'modular-unpacked-v1' &&
      Array.isArray(parsed.files)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildFullInstallerPlan(
  fromVersion: string,
  targetRelease: ReleaseInfo,
  fullDownloadBytes: number,
  fallbackReason: string,
  stats?: { changedFiles: number; addedFiles: number; deletedFiles: number; unchangedFiles: number }
): UpdatePlan {
  const safeFull = Math.max(0, fullDownloadBytes);
  return {
    mode: 'full-installer',
    fromVersion,
    toVersion: targetRelease.version,
    downloadBytes: safeFull,
    fullDownloadBytes: safeFull,
    savedBytes: 0,
    savedPercent: 0,
    changedFiles: stats?.changedFiles ?? 0,
    addedFiles: stats?.addedFiles ?? 0,
    deletedFiles: stats?.deletedFiles ?? 0,
    unchangedFiles: stats?.unchangedFiles ?? 0,
    versionChain: [fromVersion, targetRelease.version],
    fallbackReason,
    steps: [
      {
        fromVersion,
        toVersion: targetRelease.version,
        assetName: targetRelease.installerAsset.name,
        downloadUrl: targetRelease.installerAsset.browserDownloadUrl,
        size: safeFull,
        sha256: '',
        kind: 'full-installer',
      },
    ],
    changedModules: ['Full Installer Package'],
  };
}

function summarizeFileDiff(
  installedFiles: ManifestFileEntry[],
  targetFiles: ManifestFileEntry[]
): {
  changed: ManifestFileEntry[];
  added: ManifestFileEntry[];
  deleted: ManifestFileEntry[];
  unchanged: ManifestFileEntry[];
  changedModules: string[];
} {
  const installedMap = new Map<string, ManifestFileEntry>();
  for (const f of installedFiles) {
    const clean = validateRelativeInstallPath(f.path);
    if (clean) installedMap.set(clean, { ...f, path: clean });
  }

  const targetMap = new Map<string, ManifestFileEntry>();
  for (const f of targetFiles) {
    const clean = validateRelativeInstallPath(f.path);
    if (clean) targetMap.set(clean, { ...f, path: clean });
  }

  const changed: ManifestFileEntry[] = [];
  const added: ManifestFileEntry[] = [];
  const unchanged: ManifestFileEntry[] = [];
  const deleted: ManifestFileEntry[] = [];
  const categories = new Set<ModuleCategory>();

  for (const [path, targetEntry] of targetMap) {
    const prev = installedMap.get(path);
    if (!prev) {
      added.push(targetEntry);
      categories.add(targetEntry.category || classifyFileCategory(path));
    } else if (prev.sha256.toLowerCase() !== targetEntry.sha256.toLowerCase()) {
      changed.push(targetEntry);
      categories.add(targetEntry.category || classifyFileCategory(path));
    } else {
      unchanged.push(targetEntry);
    }
  }

  for (const [path, prevEntry] of installedMap) {
    if (!targetMap.has(path)) {
      deleted.push(prevEntry);
      categories.add(prevEntry.category || classifyFileCategory(path));
    }
  }

  const changedModules = Array.from(categories).map(formatModuleCategoryLabel);
  return { changed, added, deleted, unchanged, changedModules };
}

function calcSavings(downloadBytes: number, fullDownloadBytes: number): { savedBytes: number; savedPercent: number } {
  const savedBytes = Math.max(0, fullDownloadBytes - downloadBytes);
  const savedPercent = fullDownloadBytes > 0 ? Math.round((savedBytes / fullDownloadBytes) * 1000) / 10 : 0;
  return { savedBytes, savedPercent };
}

async function verifyLocalFileHash(installDir: string, relPath: string, expectedSha256: string): Promise<boolean> {
  const clean = validateRelativeInstallPath(relPath);
  if (!clean) return false;
  try {
    const actual = await computeFileSha256(join(installDir, clean));
    return actual.toLowerCase() === expectedSha256.toLowerCase();
  } catch {
    return false;
  }
}

async function verifyLocalBaseFilesForDelta(
  installDir: string,
  installedManifest: InstalledAppManifest,
  firstDelta: DeltaPackageDescriptor,
  targetManifest: UpdateManifest
): Promise<{ ok: boolean; reason?: string }> {
  const installedMap = new Map<string, ManifestFileEntry>();
  for (const f of installedManifest.files) {
    const clean = validateRelativeInstallPath(f.path);
    if (clean) installedMap.set(clean, { ...f, path: clean });
  }

  // Verify every file used as a patch source exists and matches its precondition SHA-256
  for (const entry of firstDelta.entries) {
    if (entry.op === 'patch') {
      if (!entry.sourceSha256) {
        return { ok: false, reason: `Delta patch for ${entry.path} is missing source checksum metadata.` };
      }
      const match = await verifyLocalFileHash(installDir, entry.path, entry.sourceSha256);
      if (!match) {
        return {
          ok: false,
          reason: `Local file "${entry.path}" is missing or modified compared to v${installedManifest.version}. Full installer required to restore integrity.`,
        };
      }
    }
  }

  // Verify unchanged target files exist intact locally (if same hash in installed & target manifests)
  const touched = new Set<string>(firstDelta.entries.map((e) => e.path));
  for (const targetEntry of targetManifest.files) {
    const clean = validateRelativeInstallPath(targetEntry.path);
    if (!clean || touched.has(clean)) continue;
    const prev = installedMap.get(clean);
    if (!prev || prev.sha256.toLowerCase() !== targetEntry.sha256.toLowerCase()) continue;
    const match = await verifyLocalFileHash(installDir, clean, targetEntry.sha256);
    if (!match) {
      return {
        ok: false,
        reason: `Core file "${clean}" is missing or corrupted on disk. Full installer required to repair the installation.`,
      };
    }
  }

  return { ok: true };
}

function findShortestDeltaChain(
  fromVersion: string,
  toVersion: string,
  allDeltas: DeltaPackageDescriptor[]
): DeltaPackageDescriptor[] | null {
  // Keep only strictly forward edges within [fromVersion, toVersion]
  const adj = new Map<string, DeltaPackageDescriptor[]>();
  for (const d of allDeltas) {
    if (compareSemver(d.toVersion, d.fromVersion) !== 1) continue;
    if (compareSemver(d.fromVersion, fromVersion) === -1) continue;
    if (compareSemver(d.toVersion, toVersion) === 1) continue;
    const list = adj.get(d.fromVersion) ?? [];
    list.push(d);
    adj.set(d.fromVersion, list);
  }

  const dist = new Map<string, number>([[fromVersion, 0]]);
  const prevEdge = new Map<string, DeltaPackageDescriptor>();
  const visited = new Set<string>();

  while (true) {
    let current: string | null = null;
    let bestDist = Infinity;
    for (const [node, cost] of dist) {
      if (!visited.has(node) && cost < bestDist) {
        bestDist = cost;
        current = node;
      }
    }
    if (current === null) break;
    if (current === toVersion) break;
    visited.add(current);

    for (const edge of adj.get(current) ?? []) {
      const nextCost = bestDist + Math.max(0, edge.size);
      const prevBest = dist.get(edge.toVersion) ?? Infinity;
      if (nextCost < prevBest) {
        dist.set(edge.toVersion, nextCost);
        prevEdge.set(edge.toVersion, edge);
      }
    }
  }

  if (!dist.has(toVersion)) return null;

  const chain: DeltaPackageDescriptor[] = [];
  let cursor = toVersion;
  while (cursor !== fromVersion) {
    const edge = prevEdge.get(cursor);
    if (!edge) return null;
    chain.push(edge);
    cursor = edge.fromVersion;
  }
  chain.reverse();
  return chain;
}

/**
 * Selects the smallest safe update strategy:
 *   1. Direct binary delta patch (delta-direct)
 *   2. Shortest-byte multi-hop patch chain via Dijkstra (delta-chain)
 *   3. Selective modular file sync (file-sync) when runtime is unchanged
 *   4. Full installer fallback (full-installer) with an explicit user-facing reason
 */
export async function planUpdateStrategy(input: PlanUpdateInput): Promise<UpdatePlan> {
  const config = input.config ?? RELEASE_CONFIG;
  const allowLoopback = Boolean(input.allowLoopbackForTests);
  const fullDownloadBytes =
    input.targetRelease.installerAsset.size || input.targetManifest?.fullInstallerSize || 0;
  const maxAllowedDeltaBytes = fullDownloadBytes > 0 ? fullDownloadBytes * config.deltaMaxSizeRatio : Infinity;

  if (input.isPortable) {
    return buildFullInstallerPlan(
      input.installedVersion,
      input.targetRelease,
      fullDownloadBytes,
      'Portable single-file EXE builds replace the standalone executable. Install the standard Windows Setup build to enable differential delta updates.'
    );
  }

  if (!input.targetManifest) {
    return buildFullInstallerPlan(
      input.installedVersion,
      input.targetRelease,
      fullDownloadBytes,
      `Release v${input.targetRelease.version} does not publish a differential update manifest; full installer required.`
    );
  }

  const diffStats = input.installedManifest
    ? summarizeFileDiff(input.installedManifest.files, input.targetManifest.files)
    : null;
  const counts = diffStats
    ? {
        changedFiles: diffStats.changed.length,
        addedFiles: diffStats.added.length,
        deletedFiles: diffStats.deleted.length,
        unchangedFiles: diffStats.unchanged.length,
      }
    : undefined;

  if (
    !input.installedManifest ||
    input.installedManifest.packagingFormat !== input.targetManifest.packagingFormat
  ) {
    return buildFullInstallerPlan(
      input.installedVersion,
      input.targetRelease,
      fullDownloadBytes,
      'Installed build uses legacy monolithic packaging (app.asar). One full update upgrades to the modular layout and enables small delta patches for all future releases.',
      counts
    );
  }

  if (!input.installDirWritable) {
    return buildFullInstallerPlan(
      input.installedVersion,
      input.targetRelease,
      fullDownloadBytes,
      'Installation directory requires administrator permissions to modify; the full Windows installer will request elevation safely.',
      counts
    );
  }

  const targetManifest = input.targetManifest;
  const installedManifest = input.installedManifest;
  let integrityFailureReason: string | null = null;
  let oversizedDeltaReason: string | null = null;

  // --- Tier 1 & 2: Direct Binary Delta vs. Multi-Hop Patch Chain (Dijkstra shortest-byte path) ---
  const directDelta = targetManifest.deltas.find(
    (d) =>
      d.fromVersion === input.installedVersion &&
      d.toVersion === targetManifest.version &&
      isAllowedAssetUrl(d.downloadUrl, config, allowLoopback)
  );

  let directPlan: UpdatePlan | null = null;
  if (directDelta) {
    if (directDelta.size < maxAllowedDeltaBytes) {
      const integrity = await verifyLocalBaseFilesForDelta(
        input.installDir,
        installedManifest,
        directDelta,
        targetManifest
      );
      if (integrity.ok) {
        const { savedBytes, savedPercent } = calcSavings(directDelta.size, fullDownloadBytes);
        directPlan = {
          mode: 'delta-direct',
          fromVersion: input.installedVersion,
          toVersion: targetManifest.version,
          downloadBytes: directDelta.size,
          fullDownloadBytes,
          savedBytes,
          savedPercent,
          changedFiles: directDelta.changedFileCount,
          addedFiles: directDelta.addedFileCount,
          deletedFiles: directDelta.deletedFileCount,
          unchangedFiles: directDelta.unchangedFileCount,
          versionChain: [input.installedVersion, targetManifest.version],
          fallbackReason: null,
          steps: [
            {
              fromVersion: directDelta.fromVersion,
              toVersion: directDelta.toVersion,
              assetName: directDelta.assetName,
              downloadUrl: directDelta.downloadUrl,
              size: directDelta.size,
              sha256: directDelta.sha256,
              kind: 'delta-package',
            },
          ],
          changedModules: diffStats?.changedModules ?? [],
        };
      } else {
        integrityFailureReason = integrity.reason ?? null;
      }
    } else {
      oversizedDeltaReason = `Differential patch size (${directDelta.size} bytes) exceeds 70% of the full installer; full update is more efficient.`;
    }
  }

  // Fast path: when a valid direct delta exists and no intermediate manifests are supplied, use it without extra requests
  const hasIntermediates =
    Boolean(input.intermediateManifests && input.intermediateManifests.length > 0) ||
    Boolean(input.fetchManifestForRelease && input.availableReleases && input.availableReleases.length > 0);
  if (directPlan && !hasIntermediates) {
    return directPlan;
  }

  const collectedDeltas: DeltaPackageDescriptor[] = targetManifest.deltas.filter((d) =>
    isAllowedAssetUrl(d.downloadUrl, config, allowLoopback)
  );
  const manifestMap = new Map<string, UpdateManifest>([[targetManifest.version, targetManifest]]);
  for (const m of input.intermediateManifests ?? []) {
    manifestMap.set(m.version, m);
    for (const d of m.deltas) {
      if (isAllowedAssetUrl(d.downloadUrl, config, allowLoopback)) {
        collectedDeltas.push(d);
      }
    }
  }

  if (input.fetchManifestForRelease && input.availableReleases?.length) {
    for (const rel of input.availableReleases) {
      if (manifestMap.has(rel.version)) continue;
      if (compareSemver(rel.version, input.installedVersion) !== 1) continue;
      if (compareSemver(rel.version, targetManifest.version) !== -1) continue;
      if (!rel.manifestAsset) continue;
      const fetched = await input.fetchManifestForRelease(rel);
      if (fetched) {
        manifestMap.set(fetched.version, fetched);
        for (const d of fetched.deltas) {
          if (isAllowedAssetUrl(d.downloadUrl, config, allowLoopback)) {
            collectedDeltas.push(d);
          }
        }
      }
    }
  }

  const chain = findShortestDeltaChain(input.installedVersion, targetManifest.version, collectedDeltas);
  if (chain && chain.length > 0 && !(chain.length === 1 && chain[0] === directDelta)) {
    const totalChainBytes = chain.reduce((sum, hop) => sum + Math.max(0, hop.size), 0);
    if (totalChainBytes < maxAllowedDeltaBytes && (!directPlan || totalChainBytes < directPlan.downloadBytes)) {
      const firstIntegrity = await verifyLocalBaseFilesForDelta(
        input.installDir,
        installedManifest,
        chain[0],
        manifestMap.get(chain[0].toVersion) ?? targetManifest
      );
      if (firstIntegrity.ok) {
        const { savedBytes, savedPercent } = calcSavings(totalChainBytes, fullDownloadBytes);
        const steps: UpdatePlanStep[] = chain.map((hop) => ({
          fromVersion: hop.fromVersion,
          toVersion: hop.toVersion,
          assetName: hop.assetName,
          downloadUrl: hop.downloadUrl,
          size: hop.size,
          sha256: hop.sha256,
          kind: 'delta-package',
        }));
        const versionChain = [input.installedVersion, ...chain.map((hop) => hop.toVersion)];
        return {
          mode: chain.length === 1 ? 'delta-direct' : 'delta-chain',
          fromVersion: input.installedVersion,
          toVersion: targetManifest.version,
          downloadBytes: totalChainBytes,
          fullDownloadBytes,
          savedBytes,
          savedPercent,
          changedFiles: diffStats?.changed.length ?? chain[chain.length - 1].changedFileCount,
          addedFiles: diffStats?.added.length ?? chain[chain.length - 1].addedFileCount,
          deletedFiles: diffStats?.deleted.length ?? chain[chain.length - 1].deletedFileCount,
          unchangedFiles: diffStats?.unchanged.length ?? chain[chain.length - 1].unchangedFileCount,
          versionChain,
          fallbackReason: null,
          steps,
          changedModules: diffStats?.changedModules ?? [],
        };
      }
      if (!directPlan) integrityFailureReason = firstIntegrity.reason ?? null;
    } else if (!directPlan && !oversizedDeltaReason) {
      oversizedDeltaReason = `Chained differential patches exceed 70% of the full installer size; full installer is smaller.`;
    }
  }

  if (directPlan) {
    return directPlan;
  }

  // --- Tier 3: Selective Modular File Sync (file-sync) ---
  if (!integrityFailureReason) {
    const syncChanged: ManifestFileEntry[] = [];
    const syncAdded: ManifestFileEntry[] = [];
    const syncUnchanged: ManifestFileEntry[] = [];
    const installedPathMap = new Map(installedManifest.files.map((f) => [f.path, f]));
    const targetPathSet = new Set(targetManifest.files.map((f) => f.path));
    const syncCategories = new Set<ModuleCategory>();

    let runtimeChanged = false;
    for (const targetEntry of targetManifest.files) {
      const clean = validateRelativeInstallPath(targetEntry.path);
      if (!clean) continue;
      const matchesDisk = await verifyLocalFileHash(input.installDir, clean, targetEntry.sha256);
      if (matchesDisk) {
        syncUnchanged.push(targetEntry);
      } else {
        const cat = targetEntry.category || classifyFileCategory(clean);
        if (cat === 'runtime') {
          runtimeChanged = true;
          break;
        }
        syncCategories.add(cat);
        if (installedPathMap.has(clean)) syncChanged.push(targetEntry);
        else syncAdded.push(targetEntry);
      }
    }

    if (!runtimeChanged) {
      const neededFiles = [...syncChanged, ...syncAdded];
      const syncSteps: UpdatePlanStep[] = [];
      let needsAppLayer = false;
      let allCovered = true;

      for (const f of neededFiles) {
        if (f.downloadUrl && f.assetName && f.assetSha256 && isAllowedAssetUrl(f.downloadUrl, config, allowLoopback)) {
          syncSteps.push({
            fromVersion: input.installedVersion,
            toVersion: targetManifest.version,
            assetName: f.assetName,
            downloadUrl: f.downloadUrl,
            size: f.assetSize ?? f.size,
            sha256: f.assetSha256,
            kind: 'file-asset',
            targetRelativePath: f.path,
          });
        } else {
          needsAppLayer = true;
        }
      }

      if (needsAppLayer) {
        const layer = targetManifest.appLayerAsset;
        if (layer && isAllowedAssetUrl(layer.downloadUrl, config, allowLoopback)) {
          syncSteps.push({
            fromVersion: input.installedVersion,
            toVersion: targetManifest.version,
            assetName: layer.name,
            downloadUrl: layer.downloadUrl,
            size: layer.size,
            sha256: layer.sha256,
            kind: 'app-layer',
          });
        } else {
          allCovered = false;
        }
      }

      const deletedCount = installedManifest.files.filter((f) => !targetPathSet.has(f.path)).length;
      const syncBytes = syncSteps.reduce((sum, s) => sum + Math.max(0, s.size), 0);

      if (allCovered && syncSteps.length > 0 && syncBytes < maxAllowedDeltaBytes) {
        const { savedBytes, savedPercent } = calcSavings(syncBytes, fullDownloadBytes);
        return {
          mode: 'file-sync',
          fromVersion: input.installedVersion,
          toVersion: targetManifest.version,
          downloadBytes: syncBytes,
          fullDownloadBytes,
          savedBytes,
          savedPercent,
          changedFiles: syncChanged.length,
          addedFiles: syncAdded.length,
          deletedFiles: deletedCount,
          unchangedFiles: syncUnchanged.length,
          versionChain: [input.installedVersion, targetManifest.version],
          fallbackReason: null,
          steps: syncSteps,
          changedModules: Array.from(syncCategories).map(formatModuleCategoryLabel),
        };
      }
    } else {
      integrityFailureReason =
        'Core runtime files differ or are missing from this installation without a matching binary delta patch. Full installer required.';
    }
  }

  // --- Tier 4: Full Installer Fallback ---
  const reason =
    integrityFailureReason ??
    oversizedDeltaReason ??
    `Installed version v${input.installedVersion} is too old for the available delta patch chains to v${targetManifest.version}.`;

  return buildFullInstallerPlan(
    input.installedVersion,
    input.targetRelease,
    fullDownloadBytes,
    reason,
    counts
  );
}
