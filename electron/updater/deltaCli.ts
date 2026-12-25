import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { compressPayloadZstd, createBinaryPatch, decompressPayloadZstd } from '../../src/shared/binaryDelta';
import {
  classifyFileCategory,
  packDeltaArchive,
  parseDeltaArchive,
  sha256Hex,
} from '../../src/shared/deltaArchive';
import type {
  DeltaPackageDescriptor,
  DeltaPatchEntry,
  InstalledAppManifest,
  ManifestFileEntry,
  UpdateManifest,
} from '../../src/shared/deltaTypes';
import { RELEASE_CONFIG } from '../../src/shared/releaseConfig';
import { compareSemver, parseSemver } from '../../src/shared/semver';
import { parseSha256Sums, validateRelativeInstallPath } from '../../src/shared/updateSecurity';
import { computeFileSha256 } from './verifier';

const execFileAsync = promisify(execFile);

function toPosix(p: string): string {
  return p.split(sep).join('/').replace(/\\/g, '/');
}

function formatMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeAssetSegment(posixPath: string): string {
  return posixPath
    .toLowerCase()
    .replace(/^resources\/app\/dist\/audio-library\//, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

async function walkFiles(rootDir: string, currentDir = rootDir): Promise<string[]> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(rootDir, full)));
    } else if (entry.isFile()) {
      const rel = toPosix(relative(rootDir, full));
      if (rel === 'resources/app-manifest.json') continue;
      if (entry.name.startsWith('.res-write-probe-')) continue;
      if (entry.name.endsWith('.bak')) continue;
      results.push(rel);
    }
  }
  results.sort();
  return results;
}

async function readAudioLibraryVersion(appOutDir: string): Promise<string> {
  const catalogPath = join(appOutDir, 'resources', 'app', 'dist', 'audio-library', 'catalog.json');
  try {
    const raw = await readFile(catalogPath, 'utf8');
    const parsed = JSON.parse(raw) as { libraryVersion?: string };
    return typeof parsed.libraryVersion === 'string' && parsed.libraryVersion.trim()
      ? parsed.libraryVersion.trim()
      : '1.0.0';
  } catch {
    return '1.0.0';
  }
}

async function scanDirectoryEntries(appOutDir: string, version: string): Promise<{
  files: ManifestFileEntry[];
  totalInstallSize: number;
  audioLibraryVersion: string;
}> {
  const relPaths = await walkFiles(appOutDir);
  const files: ManifestFileEntry[] = [];
  let totalInstallSize = 0;

  for (const rel of relPaths) {
    const fullPath = join(appOutDir, rel);
    const info = await stat(fullPath);
    const hash = await computeFileSha256(fullPath);
    files.push({
      path: rel,
      size: info.size,
      sha256: hash,
      category: classifyFileCategory(rel),
      fileVersion: version,
    });
    totalInstallSize += info.size;
  }

  const audioLibraryVersion = await readAudioLibraryVersion(appOutDir);
  return { files, totalInstallSize, audioLibraryVersion };
}

/**
 * Generates resources/app-manifest.json inside an unpacked app directory.
 * Invoked by scripts/after-pack.cjs right before electron-builder packages NSIS/Portable.
 */
export async function writeAppManifest(
  appOutDir: string,
  version: string,
  outputPath: string
): Promise<InstalledAppManifest> {
  const { files, totalInstallSize, audioLibraryVersion } = await scanDirectoryEntries(appOutDir, version);
  const manifest: InstalledAppManifest = {
    schemaVersion: 1,
    appId: RELEASE_CONFIG.appId,
    version,
    platform: 'win32',
    arch: 'x64',
    packagingFormat: 'modular-unpacked-v1',
    generatedAt: new Date().toISOString(),
    audioLibraryVersion,
    totalInstallSize,
    files,
  };
  await mkdir(join(outputPath, '..'), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

interface PriorReleaseInput {
  version: string;
  manifest: UpdateManifest;
  layerArchiveBuf: Buffer;
  setupExePath?: string | null;
}

async function loadPriorReleasesFromDir(
  prevReleasesDir: string,
  targetVersion: string,
  maxPrev: number
): Promise<PriorReleaseInput[]> {
  if (!existsSync(prevReleasesDir)) return [];
  const entries = await readdir(prevReleasesDir, { withFileTypes: true });
  const candidates: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const sv = parseSemver(e.name);
    if (!sv) continue;
    if (compareSemver(sv.raw, targetVersion) !== -1) continue;
    candidates.push(sv.raw);
  }
  candidates.sort((a, b) => compareSemver(b, a));

  const out: PriorReleaseInput[] = [];
  for (const ver of candidates.slice(0, maxPrev)) {
    const dir = join(prevReleasesDir, ver);
    const manifestPath = join(dir, `update-manifest-${ver}.json`);
    const layerPath = join(dir, `app-layer-${ver}.respack`);
    if (!existsSync(manifestPath) || !existsSync(layerPath)) continue;
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as UpdateManifest;
      if (manifest.packagingFormat !== 'modular-unpacked-v1') continue;
      const layerArchiveBuf = await readFile(layerPath);
      const setupCandidate = join(dir, `Realistic-Engine-Simulator-Setup-${ver}.exe`);
      out.push({
        version: ver,
        manifest,
        layerArchiveBuf,
        setupExePath: existsSync(setupCandidate) ? setupCandidate : null,
      });
    } catch {
      // Skip malformed prior directory
    }
  }
  return out;
}

async function downloadGitHubBuffer(url: string, token?: string): Promise<Buffer> {
  const headers: Record<string, string> = {
    'User-Agent': RELEASE_CONFIG.userAgent,
    Accept: 'application/octet-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function loadPriorReleasesFromGitHub(
  repo: string,
  targetVersion: string,
  maxPrev: number,
  tempDir: string,
  token?: string
): Promise<PriorReleaseInput[]> {
  const [owner, repoName] = repo.split('/');
  if (!owner || !repoName) return [];
  const listUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/releases?per_page=15`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': RELEASE_CONFIG.userAgent,
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let releases: Array<{
    tag_name?: string;
    draft?: boolean;
    prerelease?: boolean;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  }>;
  try {
    const res = await fetch(listUrl, { headers });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return [];
    releases = data;
  } catch {
    return [];
  }

  const eligible = releases
    .filter((r) => !r.draft && !r.prerelease && typeof r.tag_name === 'string')
    .map((r) => ({ rel: r, sv: parseSemver(r.tag_name!) }))
    .filter((x): x is { rel: (typeof releases)[number]; sv: NonNullable<ReturnType<typeof parseSemver>> } =>
      Boolean(x.sv && compareSemver(x.sv.raw, targetVersion) === -1)
    )
    .sort((a, b) => compareSemver(b.sv.raw, a.sv.raw));

  const out: PriorReleaseInput[] = [];
  for (const { rel, sv } of eligible) {
    if (out.length >= maxPrev) break;
    const assets = rel.assets ?? [];
    const manifestAsset = assets.find((a) => a.name === `update-manifest-${sv.raw}.json`);
    const layerAsset = assets.find((a) => a.name === `app-layer-${sv.raw}.respack`);
    const sumsAsset = assets.find((a) => a.name?.toLowerCase() === 'sha256sums.txt');
    const setupAsset = assets.find((a) => a.name === `Realistic-Engine-Simulator-Setup-${sv.raw}.exe`);
    if (!manifestAsset?.browser_download_url || !layerAsset?.browser_download_url || !sumsAsset?.browser_download_url) {
      continue;
    }

    try {
      const sumsText = (await downloadGitHubBuffer(sumsAsset.browser_download_url, token)).toString('utf8');
      const sums = parseSha256Sums(sumsText);

      const manifestBuf = await downloadGitHubBuffer(manifestAsset.browser_download_url, token);
      const expectedManifestSha = sums.get(manifestAsset.name!.toLowerCase());
      if (!expectedManifestSha || sha256Hex(manifestBuf) !== expectedManifestSha) continue;

      const layerBuf = await downloadGitHubBuffer(layerAsset.browser_download_url, token);
      const expectedLayerSha = sums.get(layerAsset.name!.toLowerCase());
      if (!expectedLayerSha || sha256Hex(layerBuf) !== expectedLayerSha) continue;

      const manifest = JSON.parse(manifestBuf.toString('utf8')) as UpdateManifest;
      if (manifest.packagingFormat !== 'modular-unpacked-v1') continue;

      let setupExePath: string | null = null;
      if (setupAsset?.browser_download_url) {
        const dlDir = join(tempDir, `prev-${sv.raw}`);
        await mkdir(dlDir, { recursive: true });
        setupExePath = join(dlDir, setupAsset.name!);
        // Defer downloading huge previous Setup EXE unless runtime bytes actually changed
        (manifest as UpdateManifest & { _deferredSetupUrl?: string })._deferredSetupUrl = setupAsset.browser_download_url;
        (manifest as UpdateManifest & { _deferredSetupSha?: string })._deferredSetupSha =
          sums.get(setupAsset.name!.toLowerCase()) ?? '';
      }

      out.push({ version: sv.raw, manifest, layerArchiveBuf: layerBuf, setupExePath });
    } catch {
      // Skip any prior release that fails verification
    }
  }
  return out;
}

async function tryExtractPrevRuntime(
  setupExePath: string,
  extractDir: string
): Promise<string | null> {
  const candidates = ['7z', '7za', 'C:\\Program Files\\7-Zip\\7z.exe'];
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['x', '-y', `-o${extractDir}`, setupExePath], { timeout: 120_000 });
      // NSIS electron-builder wraps x64 payload inside $PLUGINSDIR/app-64.7z
      const app64 = join(extractDir, '$PLUGINSDIR', 'app-64.7z');
      if (existsSync(app64)) {
        const innerDir = join(extractDir, 'unpacked');
        await mkdir(innerDir, { recursive: true });
        await execFileAsync(bin, ['x', '-y', `-o${innerDir}`, app64], { timeout: 120_000 });
        return innerDir;
      }
      return extractDir;
    } catch {
      // Try next 7z path
    }
  }
  return null;
}

export interface GenerateReleaseDeltasOptions {
  unpackedDir: string;
  releaseDir: string;
  version: string;
  setupExePath: string;
  portableExePath?: string | null;
  prevReleasesDir?: string | null;
  githubRepo?: string | null;
  githubToken?: string | null;
  maxPrev?: number;
  downloadBaseUrl?: string;
}

export interface GenerateReleaseDeltasResult {
  manifest: UpdateManifest;
  manifestPath: string;
  appLayerPath: string;
  checksumPath: string;
  summaryMarkdownPath: string;
  generatedDeltas: string[];
  generatedAudioAssets: string[];
}

export async function generateReleaseDeltas(
  opts: GenerateReleaseDeltasOptions
): Promise<GenerateReleaseDeltasResult> {
  await mkdir(opts.releaseDir, { recursive: true });
  const tagName = `v${opts.version}`;
  const repo = opts.githubRepo ?? `${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}`;
  const downloadBase = (
    opts.downloadBaseUrl ?? `https://github.com/${repo}/releases/download/${tagName}`
  ).replace(/\/+$/, '');
  const maxPrev = Math.max(1, opts.maxPrev ?? 3);

  const { files, totalInstallSize, audioLibraryVersion } = await scanDirectoryEntries(
    opts.unpackedDir,
    opts.version
  );

  // Build app-layer-<version>.respack (all non-runtime modular files)
  const layerEntries: DeltaPatchEntry[] = [];
  const layerPayloads: Buffer[] = [];
  for (const f of files) {
    if (f.category === 'runtime') continue;
    const rawBuf = await readFile(join(opts.unpackedDir, f.path));
    const compressed = compressPayloadZstd(rawBuf);
    layerEntries.push({
      path: f.path,
      op: 'replace',
      category: f.category,
      encoding: 'raw-zstd',
      targetSha256: f.sha256,
      targetSize: f.size,
      offset: 0,
      length: compressed.length,
    });
    layerPayloads.push(compressed);
  }
  const appLayerName = `app-layer-${opts.version}.respack`;
  const appLayerBuf = packDeltaArchive(
    {
      schemaVersion: 1,
      kind: 'layer',
      toVersion: opts.version,
      entries: layerEntries,
    },
    layerPayloads
  );
  const appLayerPath = join(opts.releaseDir, appLayerName);
  await writeFile(appLayerPath, appLayerBuf);
  const appLayerSha = sha256Hex(appLayerBuf);

  const setupInfo = await stat(opts.setupExePath);
  const setupName = basename(opts.setupExePath);
  const setupSha = await computeFileSha256(opts.setupExePath);

  // Discover prior modular releases
  const workTemp = await mkdtemp(join(tmpdir(), 'res-delta-gen-'));
  const generatedDeltas: string[] = [];
  const generatedAudioAssets: string[] = [];
  const deltaDescriptors: DeltaPackageDescriptor[] = [];

  try {
    const priors = opts.prevReleasesDir
      ? await loadPriorReleasesFromDir(opts.prevReleasesDir, opts.version, maxPrev)
      : opts.githubRepo
        ? await loadPriorReleasesFromGitHub(opts.githubRepo, opts.version, maxPrev, workTemp, opts.githubToken ?? undefined)
        : [];

    // Carry forward fileVersion for unchanged files from the most recent prior release
    const latestPrior = priors[0] ?? null;
    if (latestPrior) {
      const prevMap = new Map(latestPrior.manifest.files.map((f) => [f.path, f]));
      for (const f of files) {
        const prev = prevMap.get(f.path);
        if (prev && prev.sha256.toLowerCase() === f.sha256.toLowerCase()) {
          f.fileVersion = prev.fileVersion || latestPrior.version;
        }
      }
    }

    // Publish changed/new modular audio-library pack files as standalone downloadable assets
    const prevAudioMap = new Map<string, ManifestFileEntry>();
    if (latestPrior) {
      for (const pf of latestPrior.manifest.files) {
        if (pf.category === 'audio-library') prevAudioMap.set(pf.path, pf);
      }
    }
    for (const f of files) {
      if (f.category !== 'audio-library') continue;
      if (f.path.toLowerCase() === 'resources/app/dist/audio-library/catalog.json') continue;
      const prev = prevAudioMap.get(f.path);
      if (prev && prev.sha256.toLowerCase() === f.sha256.toLowerCase() && prev.downloadUrl && prev.assetName) {
        f.assetName = prev.assetName;
        f.assetSize = prev.assetSize;
        f.assetSha256 = prev.assetSha256;
        f.downloadUrl = prev.downloadUrl;
        continue;
      }
      const rawBuf = await readFile(join(opts.unpackedDir, f.path));
      const compressed = compressPayloadZstd(rawBuf);
      const assetName = `audio-${sanitizeAssetSegment(f.path)}-${opts.version}.zst`;
      const assetPath = join(opts.releaseDir, assetName);
      await writeFile(assetPath, compressed);
      f.assetName = assetName;
      f.assetSize = compressed.length;
      f.assetSha256 = sha256Hex(compressed);
      f.downloadUrl = `${downloadBase}/${assetName}`;
      generatedAudioAssets.push(assetPath);
    }

    // Generate binary delta package (.respatch) from each prior modular release
    const currentFileMap = new Map(files.map((f) => [f.path, f]));
    for (const prior of priors) {
      const prevLayerParsed = parseDeltaArchive(prior.layerArchiveBuf);
      const prevLayerEntryMap = new Map(prevLayerParsed.header.entries.map((e) => [e.path, e]));
      const prevFileMap = new Map(prior.manifest.files.map((f) => [f.path, f]));

      // Check if any runtime file changed; if so, optionally download/extract prior runtime for binary diffs
      let runtimeChanged = false;
      for (const cur of files) {
        if (cur.category !== 'runtime') continue;
        const prev = prevFileMap.get(cur.path);
        if (!prev || prev.sha256.toLowerCase() !== cur.sha256.toLowerCase()) {
          runtimeChanged = true;
          break;
        }
      }

      let extractedPrevRuntimeDir: string | null = null;
      if (runtimeChanged && prior.setupExePath) {
        const meta = prior.manifest as UpdateManifest & { _deferredSetupUrl?: string; _deferredSetupSha?: string };
        if (!existsSync(prior.setupExePath) && meta._deferredSetupUrl) {
          try {
            const buf = await downloadGitHubBuffer(meta._deferredSetupUrl, opts.githubToken ?? undefined);
            if (!meta._deferredSetupSha || sha256Hex(buf) === meta._deferredSetupSha) {
              await writeFile(prior.setupExePath, buf);
            }
          } catch {
            // Proceed without prior runtime binary diff source
          }
        }
        if (existsSync(prior.setupExePath)) {
          const extractTarget = join(workTemp, `extract-${prior.version}`);
          await mkdir(extractTarget, { recursive: true });
          extractedPrevRuntimeDir = await tryExtractPrevRuntime(prior.setupExePath, extractTarget);
        }
      }

      const deltaEntries: DeltaPatchEntry[] = [];
      const deltaPayloads: Buffer[] = [];
      let changedFileCount = 0;
      let addedFileCount = 0;
      let deletedFileCount = 0;
      let unchangedFileCount = 0;

      for (const cur of files) {
        const prev = prevFileMap.get(cur.path);
        if (prev && prev.sha256.toLowerCase() === cur.sha256.toLowerCase()) {
          unchangedFileCount++;
          continue;
        }

        const newBuf = await readFile(join(opts.unpackedDir, cur.path));
        const rawCompressed = compressPayloadZstd(newBuf);

        if (!prev) {
          addedFileCount++;
          deltaEntries.push({
            path: cur.path,
            op: 'add',
            category: cur.category,
            encoding: 'raw-zstd',
            targetSha256: cur.sha256,
            targetSize: cur.size,
            offset: 0,
            length: rawCompressed.length,
          });
          deltaPayloads.push(rawCompressed);
          continue;
        }

        // File changed — attempt binary diff if prior bytes are available
        changedFileCount++;
        let oldBuf: Buffer | null = null;
        const layerEntry = prevLayerEntryMap.get(cur.path);
        if (layerEntry) {
          const enc = prevLayerParsed.getEntryPayload(layerEntry);
          oldBuf =
            layerEntry.encoding === 'raw-zstd'
              ? decompressPayloadZstd(enc, Math.max(4096, (layerEntry.targetSize ?? 0) + 1024))
              : enc;
        } else if (extractedPrevRuntimeDir) {
          const candidate = join(extractedPrevRuntimeDir, cur.path);
          if (existsSync(candidate)) {
            const candidateBuf = await readFile(candidate);
            if (sha256Hex(candidateBuf) === prev.sha256.toLowerCase()) {
              oldBuf = candidateBuf;
            }
          }
        }

        if (oldBuf && sha256Hex(oldBuf) === prev.sha256.toLowerCase()) {
          const patchBuf = createBinaryPatch(oldBuf, newBuf);
          if (patchBuf.length < rawCompressed.length * 0.85) {
            deltaEntries.push({
              path: cur.path,
              op: 'patch',
              category: cur.category,
              encoding: 'resdelta-zstd',
              sourceSha256: prev.sha256,
              targetSha256: cur.sha256,
              sourceSize: prev.size,
              targetSize: cur.size,
              offset: 0,
              length: patchBuf.length,
            });
            deltaPayloads.push(patchBuf);
            continue;
          }
        }

        deltaEntries.push({
          path: cur.path,
          op: 'replace',
          category: cur.category,
          encoding: 'raw-zstd',
          sourceSha256: prev.sha256,
          targetSha256: cur.sha256,
          sourceSize: prev.size,
          targetSize: cur.size,
          offset: 0,
          length: rawCompressed.length,
        });
        deltaPayloads.push(rawCompressed);
      }

      for (const prev of prior.manifest.files) {
        const clean = validateRelativeInstallPath(prev.path);
        if (clean && !currentFileMap.has(clean)) {
          deletedFileCount++;
          deltaEntries.push({
            path: clean,
            op: 'delete',
            category: prev.category,
            encoding: 'delete',
            sourceSha256: prev.sha256,
            sourceSize: prev.size,
            offset: 0,
            length: 0,
          });
          deltaPayloads.push(Buffer.alloc(0));
        }
      }

      const deltaAssetName = `delta-${prior.version}-to-${opts.version}.respatch`;
      const deltaBuf = packDeltaArchive(
        {
          schemaVersion: 1,
          kind: 'delta',
          fromVersion: prior.version,
          toVersion: opts.version,
          entries: deltaEntries,
        },
        deltaPayloads
      );
      const deltaPath = join(opts.releaseDir, deltaAssetName);
      await writeFile(deltaPath, deltaBuf);
      generatedDeltas.push(deltaPath);

      deltaDescriptors.push({
        fromVersion: prior.version,
        toVersion: opts.version,
        assetName: deltaAssetName,
        downloadUrl: `${downloadBase}/${deltaAssetName}`,
        size: deltaBuf.length,
        sha256: sha256Hex(deltaBuf),
        changedFileCount,
        addedFileCount,
        deletedFileCount,
        unchangedFileCount,
        entries: deltaEntries,
      });
    }

    const manifest: UpdateManifest = {
      schemaVersion: 1,
      appId: RELEASE_CONFIG.appId,
      version: opts.version,
      tagName,
      platform: 'win32',
      arch: 'x64',
      packagingFormat: 'modular-unpacked-v1',
      generatedAt: new Date().toISOString(),
      totalInstallSize,
      fullInstallerSize: setupInfo.size,
      fullInstallerAsset: setupName,
      fullInstallerUrl: `${downloadBase}/${setupName}`,
      fullInstallerSha256: setupSha,
      audioLibraryVersion,
      appLayerAsset: {
        name: appLayerName,
        downloadUrl: `${downloadBase}/${appLayerName}`,
        size: appLayerBuf.length,
        sha256: appLayerSha,
      },
      files,
      deltas: deltaDescriptors,
    };

    const manifestName = `update-manifest-${opts.version}.json`;
    const manifestPath = join(opts.releaseDir, manifestName);
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    // Generate SHA256SUMS.txt covering every published release artifact
    const artifactsForSums: string[] = [opts.setupExePath];
    if (opts.portableExePath && existsSync(opts.portableExePath)) {
      artifactsForSums.push(opts.portableExePath);
    }
    artifactsForSums.push(manifestPath, appLayerPath, ...generatedDeltas, ...generatedAudioAssets);

    const sumLines: string[] = [];
    for (const filePath of artifactsForSums) {
      const hash = await computeFileSha256(filePath);
      sumLines.push(`${hash}  ${basename(filePath)}`);
    }
    const checksumPath = join(opts.releaseDir, 'SHA256SUMS.txt');
    await writeFile(checksumPath, `${sumLines.join('\n')}\n`, 'ascii');

    // Generate human-readable DELTA_SUMMARY.md for GitHub release notes
    const summaryLines: string[] = [
      '### Differential Update Summary',
      `- **Full Windows installer:** \`${setupName}\` (${formatMb(setupInfo.size)})`,
      `- **Modular app layer:** \`${appLayerName}\` (${formatMb(appLayerBuf.length)})`,
    ];
    if (deltaDescriptors.length > 0) {
      summaryLines.push('');
      summaryLines.push('| From | To | Delta Patch | Size | Saved vs Full | Changes |');
      summaryLines.push('| --- | --- | --- | --- | --- | --- |');
      for (const d of deltaDescriptors) {
        const savedPct =
          setupInfo.size > 0 ? (((setupInfo.size - d.size) / setupInfo.size) * 100).toFixed(1) : '0.0';
        summaryLines.push(
          `| v${d.fromVersion} | v${d.toVersion} | \`${d.assetName}\` | ${formatMb(d.size)} | ${savedPct}% | ${d.changedFileCount} changed, ${d.addedFileCount} added, ${d.deletedFileCount} removed |`
        );
      }
    } else {
      summaryLines.push(
        '- **Baseline modular release:** Future updates from v' +
          opts.version +
          ' onward will automatically publish compact binary delta patches (`.respatch`).'
      );
    }
    const summaryMarkdownPath = join(opts.releaseDir, 'DELTA_SUMMARY.md');
    await writeFile(summaryMarkdownPath, `${summaryLines.join('\n')}\n`, 'utf8');

    return {
      manifest,
      manifestPath,
      appLayerPath,
      checksumPath,
      summaryMarkdownPath,
      generatedDeltas,
      generatedAudioAssets,
    };
  } finally {
    await rm(workTemp, { recursive: true, force: true }).catch(() => undefined);
  }
}

function parseArg(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return null;
  return args[idx + 1];
}

async function runCli(): Promise<void> {
  const [, , cmd, ...rest] = process.argv;
  if (cmd === 'write-app-manifest') {
    const [appOutDir, version, outputPath] = rest;
    if (!appOutDir || !version || !outputPath) {
      throw new Error('Usage: delta-cli write-app-manifest <appOutDir> <version> <outputPath>');
    }
    const manifest = await writeAppManifest(appOutDir, version, outputPath);
    console.log(
      `Wrote app-manifest.json for v${manifest.version} (${manifest.files.length} files, ${formatMb(manifest.totalInstallSize)})`
    );
    return;
  }

  if (cmd === 'generate-release-deltas') {
    const unpackedDir = parseArg(rest, '--unpacked');
    const releaseDir = parseArg(rest, '--release-dir');
    const version = parseArg(rest, '--version');
    const setupExePath = parseArg(rest, '--setup-exe');
    if (!unpackedDir || !releaseDir || !version || !setupExePath) {
      throw new Error(
        'Usage: delta-cli generate-release-deltas --unpacked <dir> --release-dir <dir> --version <ver> --setup-exe <path> [--portable-exe <path>] [--prev-releases-dir <dir>] [--github-repo <owner/repo>] [--max-prev 3]'
      );
    }
    const result = await generateReleaseDeltas({
      unpackedDir,
      releaseDir,
      version,
      setupExePath,
      portableExePath: parseArg(rest, '--portable-exe'),
      prevReleasesDir: parseArg(rest, '--prev-releases-dir'),
      githubRepo: parseArg(rest, '--github-repo'),
      githubToken: process.env.GITHUB_TOKEN ?? null,
      maxPrev: Number.parseInt(parseArg(rest, '--max-prev') ?? '3', 10),
    });
    console.log(
      `Generated update manifest (${basename(result.manifestPath)}), app-layer (${basename(result.appLayerPath)}), ${result.generatedDeltas.length} delta patch(es), and SHA256SUMS.txt`
    );
    return;
  }

  throw new Error(`Unknown delta-cli command: ${cmd ?? '(none)'}`);
}

if (typeof require !== 'undefined' && require.main === module) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
