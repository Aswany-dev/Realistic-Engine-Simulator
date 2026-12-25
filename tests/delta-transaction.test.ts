import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sha256Hex } from '../src/shared/deltaArchive';
import { generateReleaseDeltas, writeAppManifest } from '../electron/updater/deltaCli';
import { readInstalledManifest } from '../electron/updater/deltaPlanner';
import { stageDeltaUpdate } from '../electron/updater/deltaStaging';
import { executeDeltaTransaction } from '../electron/updater/deltaTransaction';
import { computeFileSha256 } from '../electron/updater/verifier';

describe('Transactional Multi-Hop Delta Staging, Commit & Rollback', () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  const assetRoutes = new Map<string, Buffer>();

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'res-delta-tx-'));
    assetRoutes.clear();
    server = createServer((req, res) => {
      const key = (req.url ?? '').split('?')[0];
      const buf = assetRoutes.get(key);
      if (!buf) {
        res.writeHead(404);
        res.end('missing');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buf.length),
      });
      res.end(buf);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  });

  async function buildMockVersion(
    dir: string,
    version: string,
    opts: { runtime: Buffer; dashboard: string; includeOld: boolean; includeNew: boolean }
  ): Promise<void> {
    await mkdir(join(dir, 'resources/app/dist/assets'), { recursive: true });
    await mkdir(join(dir, 'resources/app/dist/worklets'), { recursive: true });
    await writeFile(join(dir, 'Realistic Engine Simulator.exe'), opts.runtime);
    await writeFile(join(dir, 'resources/app/package.json'), JSON.stringify({ name: 'res', version }));
    await writeFile(join(dir, 'resources/app/dist/assets/dashboard.js'), opts.dashboard);
    await writeFile(join(dir, 'resources/app/dist/worklets/engine-dsp-processor.js'), `dsp-${version}-`.repeat(120));
    if (opts.includeOld) {
      await writeFile(join(dir, 'resources/app/dist/obsolete-helper.js'), 'legacy-helper-to-remove');
    }
    if (opts.includeNew) {
      await writeFile(join(dir, 'resources/app/dist/new-feature.js'), `new-module-${version}`);
    }
    await writeAppManifest(dir, version, join(dir, 'resources/app-manifest.json'));
  }

  it('stages a multi-hop chain, preserves userData, applies changes, deletes obsolete files, and rolls back on failure', async () => {
    const runtimeBuf = Buffer.alloc(1024 * 1024, 0x33); // 1 MB unchanged runtime
    const v1Dir = join(root, 'v1.2.0');
    const v2Dir = join(root, 'v1.2.1');
    const v3Dir = join(root, 'v1.2.2');
    const prevReleases = join(root, 'prev');
    const userData = join(root, 'userdata');
    await mkdir(userData, { recursive: true });
    await writeFile(join(userData, 'presets.json'), '{"saved":"my-v8-tune"}');

    const setupV1 = join(root, 'Setup-1.2.0.exe');
    const setupV2 = join(root, 'Setup-1.2.1.exe');
    const setupV3 = join(root, 'Setup-1.2.2.exe');
    await writeFile(setupV1, Buffer.alloc(2 * 1024 * 1024, 0x11));
    await writeFile(setupV2, Buffer.alloc(2 * 1024 * 1024, 0x12));
    await writeFile(setupV3, Buffer.alloc(2 * 1024 * 1024, 0x13));

    const dashBase = 'console.log("engine");\n'.repeat(200);
    await buildMockVersion(v1Dir, '1.2.0', { runtime: runtimeBuf, dashboard: dashBase, includeOld: true, includeNew: false });
    await buildMockVersion(v2Dir, '1.2.1', {
      runtime: runtimeBuf,
      dashboard: `${dashBase}// patch 1.2.1\n`,
      includeOld: true,
      includeNew: false,
    });
    await buildMockVersion(v3Dir, '1.2.2', {
      runtime: runtimeBuf,
      dashboard: `${dashBase}// patch 1.2.1\n// patch 1.2.2\n`,
      includeOld: false,
      includeNew: true,
    });

    // Generate v1.2.0 baseline, v1.2.1 delta from v1.2.0, v1.2.2 delta from v1.2.1
    await generateReleaseDeltas({
      unpackedDir: v1Dir,
      releaseDir: join(prevReleases, '1.2.0'),
      version: '1.2.0',
      setupExePath: setupV1,
    });
    const rel2 = await generateReleaseDeltas({
      unpackedDir: v2Dir,
      releaseDir: join(prevReleases, '1.2.1'),
      version: '1.2.1',
      setupExePath: setupV2,
      prevReleasesDir: prevReleases,
    });
    const rel3 = await generateReleaseDeltas({
      unpackedDir: v3Dir,
      releaseDir: join(root, 'out-1.2.2'),
      version: '1.2.2',
      setupExePath: setupV3,
      prevReleasesDir: prevReleases,
    });

    const d12 = rel2.manifest.deltas.find((d) => d.fromVersion === '1.2.0')!;
    const d23 = rel3.manifest.deltas.find((d) => d.fromVersion === '1.2.1')!;
    const d12Buf = await readFile(join(prevReleases, '1.2.1', d12.assetName));
    const d23Buf = await readFile(join(root, 'out-1.2.2', d23.assetName));
    assetRoutes.set(`/${d12.assetName}`, d12Buf);
    assetRoutes.set(`/${d23.assetName}`, d23Buf);

    const combinedSums = `${sha256Hex(d12Buf)}  ${d12.assetName}\n${sha256Hex(d23Buf)}  ${d23.assetName}\n`;

    const installed = (await readInstalledManifest(join(v1Dir, 'resources/app-manifest.json')))!;
    const origDashSha = await computeFileSha256(join(v1Dir, 'resources/app/dist/assets/dashboard.js'));

    // First test: forced mid-commit failure triggers 100% automatic rollback
    const stagedFail = await stageDeltaUpdate({
      plan: {
        mode: 'delta-chain',
        fromVersion: '1.2.0',
        toVersion: '1.2.2',
        downloadBytes: d12.size + d23.size,
        fullDownloadBytes: 2 * 1024 * 1024,
        savedBytes: 2 * 1024 * 1024 - (d12.size + d23.size),
        savedPercent: 99.8,
        changedFiles: 3,
        addedFiles: 1,
        deletedFiles: 1,
        unchangedFiles: 1,
        versionChain: ['1.2.0', '1.2.1', '1.2.2'],
        fallbackReason: null,
        steps: [
          {
            fromVersion: '1.2.0',
            toVersion: '1.2.1',
            assetName: d12.assetName,
            downloadUrl: `${baseUrl}/${d12.assetName}`,
            size: d12.size,
            sha256: d12.sha256,
            kind: 'delta-package',
          },
          {
            fromVersion: '1.2.1',
            toVersion: '1.2.2',
            assetName: d23.assetName,
            downloadUrl: `${baseUrl}/${d23.assetName}`,
            size: d23.size,
            sha256: d23.sha256,
            kind: 'delta-package',
          },
        ],
        changedModules: ['Dashboard UI', 'Audio Engine (DSP)'],
      },
      targetManifest: rel3.manifest,
      installedManifest: installed,
      installDir: v1Dir,
      userDataPath: userData,
      targetExePath: join(v1Dir, 'Realistic Engine Simulator.exe'),
      checksumManifestText: combinedSums,
      allowLoopbackForTests: true,
    });

    const rbResult = await executeDeltaTransaction(stagedFail.transaction, {
      onBeforeFileApply: (_rel, idx) => {
        if (idx === 2) throw new Error('Simulated disk write failure mid-transaction');
      },
    });
    expect(rbResult.ok).toBe(false);
    expect(rbResult.rolledBack).toBe(true);
    expect(await computeFileSha256(join(v1Dir, 'resources/app/dist/assets/dashboard.js'))).toBe(origDashSha);
    expect(existsSync(join(v1Dir, 'resources/app/dist/obsolete-helper.js'))).toBe(true);
    expect(existsSync(join(v1Dir, 'resources/app/dist/new-feature.js'))).toBe(false);

    // Second test: clean commit applies all patched/added files, removes obsolete file, keeps runtime & userData intact
    const okResult = await executeDeltaTransaction(stagedFail.transaction);
    expect(okResult.ok).toBe(true);
    expect(okResult.rolledBack).toBe(false);
    expect(existsSync(join(v1Dir, 'resources/app/dist/obsolete-helper.js'))).toBe(false);
    expect(await readFile(join(v1Dir, 'resources/app/dist/new-feature.js'), 'utf8')).toBe('new-module-1.2.2');
    expect(await readFile(join(v1Dir, 'resources/app/package.json'), 'utf8')).toContain('1.2.2');
    expect(await computeFileSha256(join(v1Dir, 'Realistic Engine Simulator.exe'))).toBe(sha256Hex(runtimeBuf));
    expect(await readFile(join(userData, 'presets.json'), 'utf8')).toBe('{"saved":"my-v8-tune"}');
  });
});
