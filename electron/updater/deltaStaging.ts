import { copyFile, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RELEASE_CONFIG, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { applyBinaryPatch, decompressPayloadZstd } from '../../src/shared/binaryDelta';
import { parseDeltaArchive, sha256Hex } from '../../src/shared/deltaArchive';
import type {
  DeltaTransactionFile,
  DeltaTransactionPlan,
  InstalledAppManifest,
  PatchProgress,
  UpdateManifest,
  UpdatePlan,
} from '../../src/shared/deltaTypes';
import { parseSha256Sums, validateRelativeInstallPath } from '../../src/shared/updateSecurity';
import type { DownloadProgress } from '../../src/shared/updateTypes';
import { downloadWithResume } from './downloader';
import { computeFileSha256 } from './verifier';

export interface StageDeltaOptions {
  plan: UpdatePlan;
  targetManifest: UpdateManifest;
  installedManifest: InstalledAppManifest;
  installDir: string;
  userDataPath: string;
  targetExePath: string;
  checksumManifestText: string;
  config?: ReleaseConfig;
  signal?: AbortSignal;
  allowLoopbackForTests?: boolean;
  isPaused?: () => boolean;
  isCancelled?: () => boolean;
  onDownloadProgress?: (progress: DownloadProgress) => void;
  onPatchProgress?: (progress: PatchProgress) => void;
}

export interface StageDeltaResult {
  stagingRoot: string;
  transactionPath: string;
  transaction: DeltaTransactionPlan;
  verifiedBytes: number;
}

function toInstalledManifest(manifest: UpdateManifest): InstalledAppManifest {
  return {
    schemaVersion: 1,
    appId: manifest.appId,
    version: manifest.version,
    platform: manifest.platform,
    arch: manifest.arch,
    packagingFormat: manifest.packagingFormat,
    generatedAt: manifest.generatedAt,
    audioLibraryVersion: manifest.audioLibraryVersion,
    totalInstallSize: manifest.totalInstallSize,
    files: manifest.files.map((f) => ({
      path: f.path,
      size: f.size,
      sha256: f.sha256,
      category: f.category,
      fileVersion: f.fileVersion,
    })),
  };
}

/**
 * Executes transactional update Steps 1–4 inside userDataPath/updates/staging-<toVersion>/:
 *   1. Download only required delta patches / changed modular files (with resume support)
 *   2. Verify cryptographic SHA-256 hashes of every downloaded asset
 *   3. Apply patches to copies of existing files (never modifying installDir)
 *   4. Verify every resulting staged file and untouched local file against targetManifest
 */
export async function stageDeltaUpdate(options: StageDeltaOptions): Promise<StageDeltaResult> {
  const config = options.config ?? RELEASE_CONFIG;
  const allowLoopback = Boolean(options.allowLoopbackForTests);
  const stagingRoot = join(options.userDataPath, 'updates', `staging-${options.plan.toVersion}`);
  const downloadsDir = join(stagingRoot, 'downloads');
  const workDir = join(stagingRoot, 'work');
  const stagedDir = join(stagingRoot, 'staged');
  const backupDir = join(options.userDataPath, 'updates', `backup-${options.plan.fromVersion}-to-${options.plan.toVersion}`);

  await mkdir(downloadsDir, { recursive: true });
  // Reset previous partial patch work while keeping downloads/*.part for HTTP Range resume
  await rm(workDir, { recursive: true, force: true });
  await rm(stagedDir, { recursive: true, force: true });
  await mkdir(workDir, { recursive: true });
  await mkdir(stagedDir, { recursive: true });

  const checksumMap = parseSha256Sums(options.checksumManifestText);
  const totalDownloadBytes = options.plan.steps.reduce((sum, s) => sum + Math.max(0, s.size), 0);

  // --- Step 1: Download required delta / modular assets ---
  const downloadedPaths = new Map<string, string>();
  let completedBytes = 0;

  for (const step of options.plan.steps) {
    const destPath = join(downloadsDir, step.assetName);
    let stepLoaded = 0;

    await downloadWithResume({
      url: step.downloadUrl,
      destPath,
      expectedSize: step.size,
      config,
      signal: options.signal,
      allowLoopbackForTests: allowLoopback,
      isPaused: options.isPaused,
      isCancelled: options.isCancelled,
      onProgress: (p) => {
        stepLoaded = p.downloadedBytes;
        const aggLoaded = Math.min(totalDownloadBytes || completedBytes + stepLoaded, completedBytes + stepLoaded);
        const aggPct =
          totalDownloadBytes > 0 ? Math.min(100, Math.round((aggLoaded / totalDownloadBytes) * 1000) / 10) : p.percent;
        options.onDownloadProgress?.({
          downloadedBytes: aggLoaded,
          totalBytes: totalDownloadBytes || p.totalBytes,
          percent: aggPct,
          bytesPerSecond: p.bytesPerSecond,
          etaSeconds:
            p.bytesPerSecond > 1 && totalDownloadBytes > aggLoaded
              ? Math.ceil((totalDownloadBytes - aggLoaded) / p.bytesPerSecond)
              : p.etaSeconds,
        });
      },
    });

    completedBytes += step.size || stepLoaded;
    downloadedPaths.set(step.assetName, destPath);
  }

  // --- Step 2: Verify SHA-256 of every downloaded asset ---
  let verifiedBytes = 0;
  for (let i = 0; i < options.plan.steps.length; i++) {
    const step = options.plan.steps[i];
    const filePath = downloadedPaths.get(step.assetName)!;

    options.onPatchProgress?.({
      phase: 'verifying-patches',
      completedFiles: i,
      totalFiles: options.plan.steps.length,
      currentFile: step.assetName,
      percent: Math.round((i / Math.max(1, options.plan.steps.length)) * 100),
      message: `Verifying SHA-256 checksum of ${step.assetName}…`,
    });

    const actualSha256 = await computeFileSha256(filePath);
    const sumsSha256 = checksumMap.get(step.assetName.toLowerCase());
    if (!sumsSha256) {
      await unlink(filePath).catch(() => undefined);
      throw new Error(`SHA256SUMS.txt is missing an entry for ${step.assetName}.`);
    }
    if (actualSha256 !== sumsSha256.toLowerCase()) {
      await unlink(filePath).catch(() => undefined);
      throw new Error(`SHA-256 checksum mismatch for ${step.assetName}! The downloaded patch was deleted for safety.`);
    }
    if (step.sha256 && actualSha256 !== step.sha256.toLowerCase()) {
      await unlink(filePath).catch(() => undefined);
      throw new Error(`Manifest hash mismatch for ${step.assetName}! The downloaded patch was deleted for safety.`);
    }
    verifiedBytes += step.size;
  }

  // --- Step 3: Apply patches / extract changed files to isolated staging copies ---
  const targetMap = new Map(options.targetManifest.files.map((f) => [validateRelativeInstallPath(f.path) ?? f.path, f]));
  const virtualMap = new Map<string, string>();
  for (const f of options.installedManifest.files) {
    const clean = validateRelativeInstallPath(f.path);
    if (clean) virtualMap.set(clean, join(options.installDir, clean));
  }

  const stagedTargets = new Set<string>();
  const totalSteps = options.plan.steps.length;

  for (let stepIdx = 0; stepIdx < totalSteps; stepIdx++) {
    const step = options.plan.steps[stepIdx];
    const assetPath = downloadedPaths.get(step.assetName)!;

    if (step.kind === 'delta-package') {
      const archiveBuf = await readFile(assetPath);
      const parsed = parseDeltaArchive(archiveBuf);
      const hopDir = join(workDir, `hop-${stepIdx}`);
      await mkdir(hopDir, { recursive: true });

      const entries = parsed.header.entries;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const cleanPath = validateRelativeInstallPath(entry.path);
        if (!cleanPath) {
          throw new Error(`Blocked unsafe path in delta package: ${entry.path}`);
        }

        options.onPatchProgress?.({
          phase: 'applying-patches',
          completedFiles: i,
          totalFiles: entries.length,
          currentFile: cleanPath,
          percent: Math.round(((stepIdx + i / Math.max(1, entries.length)) / totalSteps) * 100),
          message:
            entry.op === 'delete'
              ? `Scheduling removal of obsolete ${cleanPath}…`
              : `Patching ${cleanPath} (${step.fromVersion} → ${step.toVersion})…`,
        });

        if (entry.op === 'delete') {
          virtualMap.delete(cleanPath);
          stagedTargets.delete(cleanPath);
          continue;
        }

        const payload = parsed.getEntryPayload(entry);
        let outBuf: Buffer;

        if (entry.op === 'patch') {
          const sourcePath = virtualMap.get(cleanPath);
          if (!sourcePath) {
            throw new Error(`Missing source file required to patch "${cleanPath}".`);
          }
          const sourceBuf = await readFile(sourcePath);
          if (entry.encoding === 'resdelta-zstd') {
            outBuf = applyBinaryPatch(sourceBuf, payload);
          } else {
            throw new Error(`Unsupported patch encoding "${entry.encoding}" for ${cleanPath}.`);
          }
        } else {
          // add or replace
          outBuf =
            entry.encoding === 'raw-zstd'
              ? decompressPayloadZstd(payload, Math.max(4096, (entry.targetSize ?? 0) + 1024))
              : payload;
        }

        if (entry.targetSha256 && sha256Hex(outBuf) !== entry.targetSha256.toLowerCase()) {
          throw new Error(`Post-patch SHA-256 verification failed for "${cleanPath}".`);
        }

        const hopFile = join(hopDir, cleanPath);
        await mkdir(dirname(hopFile), { recursive: true });
        await writeFile(hopFile, outBuf);
        virtualMap.set(cleanPath, hopFile);
        stagedTargets.add(cleanPath);
      }
    } else if (step.kind === 'app-layer') {
      const archiveBuf = await readFile(assetPath);
      const parsed = parseDeltaArchive(archiveBuf);
      const entries = parsed.header.entries;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const cleanPath = validateRelativeInstallPath(entry.path);
        if (!cleanPath || !targetMap.has(cleanPath)) continue;

        const targetEntry = targetMap.get(cleanPath)!;
        // Skip unchanged local files so we never overwrite them unnecessarily
        let alreadyCurrent = false;
        try {
          const existingSha = await computeFileSha256(join(options.installDir, cleanPath));
          alreadyCurrent = existingSha === targetEntry.sha256.toLowerCase();
        } catch {
          alreadyCurrent = false;
        }
        if (alreadyCurrent) continue;

        options.onPatchProgress?.({
          phase: 'applying-patches',
          completedFiles: i,
          totalFiles: entries.length,
          currentFile: cleanPath,
          percent: Math.round(((stepIdx + i / Math.max(1, entries.length)) / totalSteps) * 100),
          message: `Extracting changed module ${cleanPath}…`,
        });

        const payload = parsed.getEntryPayload(entry);
        const outBuf =
          entry.encoding === 'raw-zstd'
            ? decompressPayloadZstd(payload, Math.max(4096, targetEntry.size + 1024))
            : payload;

        if (sha256Hex(outBuf) !== targetEntry.sha256.toLowerCase()) {
          throw new Error(`Extracted module hash mismatch for "${cleanPath}".`);
        }

        const workFile = join(workDir, `layer-${stepIdx}`, cleanPath);
        await mkdir(dirname(workFile), { recursive: true });
        await writeFile(workFile, outBuf);
        virtualMap.set(cleanPath, workFile);
        stagedTargets.add(cleanPath);
      }
    } else if (step.kind === 'file-asset' && step.targetRelativePath) {
      const cleanPath = validateRelativeInstallPath(step.targetRelativePath);
      if (!cleanPath) {
        throw new Error(`Blocked unsafe target path: ${step.targetRelativePath}`);
      }
      const targetEntry = targetMap.get(cleanPath);
      if (!targetEntry) {
        throw new Error(`File asset "${cleanPath}" not found in target manifest.`);
      }

      const rawAsset = await readFile(assetPath);
      const outBuf = step.assetName.toLowerCase().endsWith('.zst')
        ? decompressPayloadZstd(rawAsset, Math.max(4096, targetEntry.size + 1024))
        : rawAsset;

      if (sha256Hex(outBuf) !== targetEntry.sha256.toLowerCase()) {
        throw new Error(`Extracted audio/asset hash mismatch for "${cleanPath}".`);
      }

      const workFile = join(workDir, `asset-${stepIdx}`, cleanPath);
      await mkdir(dirname(workFile), { recursive: true });
      await writeFile(workFile, outBuf);
      virtualMap.set(cleanPath, workFile);
      stagedTargets.add(cleanPath);
    }
  }

  // Materialize final staged files into staged/ and verify every single SHA-256 against targetManifest
  const replaceFiles: DeltaTransactionFile[] = [];
  const stagedList = Array.from(stagedTargets).sort();

  for (let i = 0; i < stagedList.length; i++) {
    const cleanPath = stagedList[i];
    const targetEntry = targetMap.get(cleanPath);
    if (!targetEntry) {
      // File was added on an intermediate hop and later deleted before target version
      continue;
    }
    const sourceFile = virtualMap.get(cleanPath);
    if (!sourceFile) {
      throw new Error(`Staged output missing expected file "${cleanPath}".`);
    }

    options.onPatchProgress?.({
      phase: 'verifying-output',
      completedFiles: i,
      totalFiles: stagedList.length,
      currentFile: cleanPath,
      percent: Math.round((i / Math.max(1, stagedList.length)) * 100),
      message: `Verifying patched file ${cleanPath} against v${options.plan.toVersion} manifest…`,
    });

    const destStaged = join(stagedDir, cleanPath);
    await mkdir(dirname(destStaged), { recursive: true });
    await copyFile(sourceFile, destStaged);
    const verifiedHash = await computeFileSha256(destStaged);
    if (verifiedHash !== targetEntry.sha256.toLowerCase()) {
      throw new Error(`Staged file "${cleanPath}" failed final SHA-256 verification against v${options.plan.toVersion}.`);
    }
    replaceFiles.push({ relativePath: cleanPath, expectedSha256: verifiedHash });
  }

  // Verify untouched files in installDir also match targetManifest
  for (const [cleanPath, targetEntry] of targetMap) {
    if (stagedTargets.has(cleanPath)) continue;
    const localHash = await computeFileSha256(join(options.installDir, cleanPath)).catch(() => '');
    if (localHash !== targetEntry.sha256.toLowerCase()) {
      throw new Error(
        `Untouched file "${cleanPath}" does not match v${options.plan.toVersion} manifest. Full installer recommended.`
      );
    }
  }

  // Write the new installed manifest into staged/resources/app-manifest.json
  const newInstalledManifest = toInstalledManifest(options.targetManifest);
  const manifestBytes = Buffer.from(`${JSON.stringify(newInstalledManifest, null, 2)}\n`, 'utf8');
  const manifestRel = 'resources/app-manifest.json';
  const manifestStagedPath = join(stagedDir, manifestRel);
  await mkdir(dirname(manifestStagedPath), { recursive: true });
  await writeFile(manifestStagedPath, manifestBytes);
  replaceFiles.push({ relativePath: manifestRel, expectedSha256: sha256Hex(manifestBytes) });

  // Compute obsolete files strictly removed between installedManifest and targetManifest
  const deleteFiles: string[] = [];
  for (const prev of options.installedManifest.files) {
    const clean = validateRelativeInstallPath(prev.path);
    if (clean && !targetMap.has(clean)) {
      deleteFiles.push(clean);
    }
  }

  // Remove intermediate hop work copies now that staged/ is fully verified
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined);

  const transaction: DeltaTransactionPlan = {
    schemaVersion: 1,
    mode: 'delta-transaction',
    fromVersion: options.plan.fromVersion,
    toVersion: options.plan.toVersion,
    installDir: options.installDir,
    stagingRoot,
    backupDir,
    targetExePath: options.targetExePath,
    downloadedBytes: options.plan.downloadBytes,
    fullSizeBytes: options.plan.fullDownloadBytes,
    savedPercent: options.plan.savedPercent,
    replaceFiles,
    deleteFiles,
  };

  const transactionPath = join(stagingRoot, 'transaction.json');
  await writeFile(transactionPath, `${JSON.stringify(transaction, null, 2)}\n`, 'utf8');

  options.onPatchProgress?.({
    phase: 'verifying-output',
    completedFiles: replaceFiles.length,
    totalFiles: replaceFiles.length,
    currentFile: `v${options.plan.toVersion}`,
    percent: 100,
    message: `All ${replaceFiles.length} updated files verified and staged for safe installation.`,
  });

  return { stagingRoot, transactionPath, transaction, verifiedBytes };
}
