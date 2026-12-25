import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_CONFIG } from '../src/shared/releaseConfig';
import { UpdateManager } from '../electron/updater/UpdateManager';

describe('UpdateManager End-to-End State Machine', () => {
  let server: Server;
  let baseUrl: string;
  let userDataDir: string;
  let payloadBytes: Buffer;
  let validSha256: string;
  let serveCorrupt = false;
  let dropFirstRange = false;
  let droppedOnce = false;
  let releaseTag = 'v1.1.0';
  let releaseVersion = '1.1.0';

  beforeEach(async () => {
    userDataDir = await mkdtemp(join(tmpdir(), 'res-updater-mgr-'));
    payloadBytes = Buffer.alloc(128 * 1024, 0x42);
    payloadBytes.write('SIMULATOR_INSTALLER_V110', 0);
    validSha256 = createHash('sha256').update(payloadBytes).digest('hex');
    serveCorrupt = false;
    dropFirstRange = false;
    droppedOnce = false;
    releaseTag = 'v1.1.0';
    releaseVersion = '1.1.0';

    server = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/api/latest') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            tag_name: releaseTag,
            name: `Realistic Engine Simulator ${releaseTag}`,
            body: '## What\'s New\n- Faster audio engine',
            html_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/${releaseTag}`,
            published_at: '2026-12-25T20:00:00Z',
            draft: false,
            prerelease: false,
            assets: [
              {
                name: `Realistic-Engine-Simulator-Setup-${releaseVersion}.exe`,
                browser_download_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/${releaseTag}/Realistic-Engine-Simulator-Setup-${releaseVersion}.exe`,
                size: payloadBytes.length,
                content_type: 'application/octet-stream',
              },
              {
                name: 'SHA256SUMS.txt',
                browser_download_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/${releaseTag}/SHA256SUMS.txt`,
                size: 120,
                content_type: 'text/plain',
              },
            ],
          })
        );
        return;
      }

      if (path === '/download/checksums') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(`${validSha256}  Realistic-Engine-Simulator-Setup-${releaseVersion}.exe\n`);
        return;
      }

      if (path === '/download/installer') {
        const range = req.headers.range;
        const body = serveCorrupt ? Buffer.alloc(payloadBytes.length, 0x99) : payloadBytes;

        if (range) {
          const m = /bytes=(\d+)-/.exec(range);
          const start = m ? Number.parseInt(m[1], 10) : 0;
          const slice = body.subarray(start);
          res.writeHead(206, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}`,
          });
          res.end(slice);
          return;
        }

        if (dropFirstRange && !droppedOnce) {
          droppedOnce = true;
          const half = Math.floor(body.length / 2);
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(body.length),
          });
          res.write(body.subarray(0, half));
          // Simulate interrupted network stream mid-download
          setTimeout(() => req.socket.destroy(), 20);
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(body.length),
        });
        res.end(body);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(userDataDir, { recursive: true, force: true });
  });

  it('checks, downloads with resume recovery after interruption, verifies SHA-256, and hands off install', async () => {
    dropFirstRange = true;
    let handoffCalled = false;
    let quitCalled = false;

    const mgr = new UpdateManager({
      currentVersion: '1.0.0',
      userDataPath: userDataDir,
      currentExePath: join(userDataDir, 'Realistic Engine Simulator.exe'),
      portableExecutablePath: null,
      helperScriptPath: join(userDataDir, 'apply-update.ps1'),
      allowLoopbackForTests: true,
      authenticodeChecker: async () => ({
        ok: true,
        status: 'NotSigned',
        subject: null,
        thumbprint: null,
        message: 'Unsigned test payload',
      }),
      githubClientOptions: { apiUrlOverride: `${baseUrl}/api/latest` },
      installHandoffOverride: async () => {
        handoffCalled = true;
        return { ok: true };
      },
      onBeforeQuitForInstall: () => {
        quitCalled = true;
      },
    });

    await mgr.init();
    const checked = await mgr.checkForUpdates();
    expect(checked.status).toBe('available');
    expect(checked.latestRelease?.version).toBe('1.1.0');

    // Rewrite URLs to local mock server for download test
    const rel = mgr.getState().latestRelease!;
    rel.installerAsset.browserDownloadUrl = `${baseUrl}/download/installer`;
    rel.checksumAsset.browserDownloadUrl = `${baseUrl}/download/checksums`;

    const downloaded = await mgr.downloadUpdate();
    expect(downloaded.status).toBe('ready-to-install');
    expect(downloaded.verification?.checksumVerified).toBe(true);
    expect(downloaded.verification?.passed).toBe(true);
    expect(downloaded.downloadedFilePath).toBeTruthy();

    const info = await stat(downloaded.downloadedFilePath!);
    expect(info.size).toBe(payloadBytes.length);

    const installed = await mgr.installUpdate();
    expect(installed.ok).toBe(true);
    expect(handoffCalled).toBe(true);

    await new Promise((r) => setTimeout(r, 450));
    expect(quitCalled).toBe(true);
  });

  it('rejects and deletes a corrupted download failing SHA-256 verification', async () => {
    serveCorrupt = true;
    const mgr = new UpdateManager({
      currentVersion: '1.0.0',
      userDataPath: userDataDir,
      currentExePath: join(userDataDir, 'Realistic Engine Simulator.exe'),
      portableExecutablePath: null,
      helperScriptPath: join(userDataDir, 'apply-update.ps1'),
      allowLoopbackForTests: true,
      githubClientOptions: { apiUrlOverride: `${baseUrl}/api/latest` },
    });

    await mgr.init();
    await mgr.checkForUpdates();
    const rel = mgr.getState().latestRelease!;
    rel.installerAsset.browserDownloadUrl = `${baseUrl}/download/installer`;
    rel.checksumAsset.browserDownloadUrl = `${baseUrl}/download/checksums`;

    const result = await mgr.downloadUpdate();
    expect(result.status).toBe('error');
    expect(result.verification?.checksumVerified).toBe(false);
    expect(result.downloadedFilePath).toBeNull();
    expect(result.errorMessage).toContain('checksum mismatch');
  });

  it('blocks older versions (downgrade prevention) and persists postpone choice', async () => {
    releaseTag = 'v0.9.0';
    releaseVersion = '0.9.0';
    const mgr = new UpdateManager({
      currentVersion: '1.0.0',
      userDataPath: userDataDir,
      currentExePath: join(userDataDir, 'Realistic Engine Simulator.exe'),
      portableExecutablePath: null,
      helperScriptPath: join(userDataDir, 'apply-update.ps1'),
      allowLoopbackForTests: true,
      githubClientOptions: { apiUrlOverride: `${baseUrl}/api/latest` },
    });

    await mgr.init();
    const checked = await mgr.checkForUpdates();
    expect(checked.status).toBe('up-to-date');

    const dl = await mgr.downloadUpdate();
    expect(dl.errorMessage).toContain('downgrade');

    const postponed = await mgr.postponeUpdate('1.1.0');
    expect(postponed.postponedVersion).toBe('1.1.0');
  });
});

describe('UpdateManager Differential Delta Flows', () => {
  it('performs direct delta download, verifies output, hands off delta transaction, and handles corrupt patch without silent full download', async () => {
    const { mkdir, readFile, writeFile } = await import('node:fs/promises');
    const { sha256Hex } = await import('../src/shared/deltaArchive');
    const { generateReleaseDeltas, writeAppManifest } = await import('../electron/updater/deltaCli');

    const root = await mkdtemp(join(tmpdir(), 'res-mgr-delta-'));
    const v1Dir = join(root, 'install-1.2.0');
    const v2Dir = join(root, 'install-1.2.1');
    const prevDir = join(root, 'prev');
    const userData = join(root, 'userdata');
    const setupV1 = join(root, 'Realistic-Engine-Simulator-Setup-1.2.0.exe');
    const setupV2 = join(root, 'Realistic-Engine-Simulator-Setup-1.2.1.exe');

    await mkdir(join(v1Dir, 'resources/app/dist/assets'), { recursive: true });
    await mkdir(join(v2Dir, 'resources/app/dist/assets'), { recursive: true });
    await mkdir(userData, { recursive: true });

    const runtime = Buffer.alloc(1024 * 1024, 0x22);
    const dash1 = 'const ui = 1;\n'.repeat(300);
    const dash2 = `${dash1}const deltaPatch = true;\n`;

    await writeFile(join(v1Dir, 'Realistic Engine Simulator.exe'), runtime);
    await writeFile(join(v1Dir, 'resources/app/package.json'), JSON.stringify({ version: '1.2.0' }));
    await writeFile(join(v1Dir, 'resources/app/dist/assets/dashboard.js'), dash1);
    await writeAppManifest(v1Dir, '1.2.0', join(v1Dir, 'resources/app-manifest.json'));

    await writeFile(join(v2Dir, 'Realistic Engine Simulator.exe'), runtime);
    await writeFile(join(v2Dir, 'resources/app/package.json'), JSON.stringify({ version: '1.2.1' }));
    await writeFile(join(v2Dir, 'resources/app/dist/assets/dashboard.js'), dash2);
    await writeAppManifest(v2Dir, '1.2.1', join(v2Dir, 'resources/app-manifest.json'));

    await writeFile(setupV1, Buffer.alloc(4 * 1024 * 1024, 0x01));
    await writeFile(setupV2, Buffer.alloc(4 * 1024 * 1024, 0x02));

    await generateReleaseDeltas({
      unpackedDir: v1Dir,
      releaseDir: join(prevDir, '1.2.0'),
      version: '1.2.0',
      setupExePath: setupV1,
    });

    const out2 = join(root, 'out-1.2.1');
    const rel2 = await generateReleaseDeltas({
      unpackedDir: v2Dir,
      releaseDir: out2,
      version: '1.2.1',
      setupExePath: setupV2,
      prevReleasesDir: prevDir,
    });

    const deltaDesc = rel2.manifest.deltas[0];
    const deltaBuf = await readFile(join(out2, deltaDesc.assetName));
    let serveCorruptDelta = false;
    let deltaBaseUrl = '';

    const srv = createServer((req, res) => {
      const p = (req.url ?? '').split('?')[0];
      if (p === '/api/latest') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            tag_name: 'v1.2.1',
            name: 'Realistic Engine Simulator v1.2.1',
            body: '## Changes\n- Delta update test',
            html_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/v1.2.1`,
            published_at: '2026-12-25T23:00:00Z',
            draft: false,
            prerelease: false,
            assets: [
              {
                name: 'Realistic-Engine-Simulator-Setup-1.2.1.exe',
                browser_download_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.2.1/Realistic-Engine-Simulator-Setup-1.2.1.exe`,
                size: 4 * 1024 * 1024,
                content_type: 'application/octet-stream',
              },
              {
                name: 'SHA256SUMS.txt',
                browser_download_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.2.1/SHA256SUMS.txt`,
                size: 256,
                content_type: 'text/plain',
              },
              {
                name: 'update-manifest-1.2.1.json',
                browser_download_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.2.1/update-manifest-1.2.1.json`,
                size: 2048,
                content_type: 'application/json',
              },
            ],
          })
        );
        return;
      }
      if (p === '/manifest') {
        const rewritten = {
          ...rel2.manifest,
          deltas: [
            {
              ...deltaDesc,
              downloadUrl: `${deltaBaseUrl}/${deltaDesc.assetName}`,
            },
          ],
          appLayerAsset: rel2.manifest.appLayerAsset
            ? {
                ...rel2.manifest.appLayerAsset,
                downloadUrl: `${deltaBaseUrl}/${rel2.manifest.appLayerAsset.name}`,
              }
            : undefined,
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(rewritten));
        return;
      }
      if (p === '/sums') {
        const rewrittenManifest = JSON.stringify({
          ...rel2.manifest,
          deltas: [{ ...deltaDesc, downloadUrl: `${deltaBaseUrl}/${deltaDesc.assetName}` }],
          appLayerAsset: rel2.manifest.appLayerAsset
            ? { ...rel2.manifest.appLayerAsset, downloadUrl: `${deltaBaseUrl}/${rel2.manifest.appLayerAsset.name}` }
            : undefined,
        });
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(
          `${sha256Hex(Buffer.from(rewrittenManifest, 'utf8'))}  update-manifest-1.2.1.json\n` +
            `${sha256Hex(deltaBuf)}  ${deltaDesc.assetName}\n`
        );
        return;
      }
      if (p === `/${deltaDesc.assetName}`) {
        const body = serveCorruptDelta ? Buffer.alloc(deltaBuf.length, 0xaa) : deltaBuf;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const addr = srv.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    deltaBaseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      let deltaHandoffCalled = false;
      const mgr = new UpdateManager({
        currentVersion: '1.2.0',
        userDataPath: userData,
        currentExePath: join(v1Dir, 'Realistic Engine Simulator.exe'),
        installDir: v1Dir,
        appManifestPath: join(v1Dir, 'resources/app-manifest.json'),
        portableExecutablePath: null,
        helperScriptPath: join(root, 'apply-update.ps1'),
        allowLoopbackForTests: true,
        githubClientOptions: { apiUrlOverride: `${deltaBaseUrl}/api/latest` },
        deltaHandoffOverride: async () => {
          deltaHandoffCalled = true;
          return { ok: true };
        },
      });

      await mgr.init();
      const checked = await mgr.checkForUpdates();
      expect(checked.status).toBe('available');
      // Use direct manager instance pointing at local mock manifest/sums via validated check
      const rel = mgr.getState().latestRelease!;
      rel.manifestAsset!.browserDownloadUrl = `${deltaBaseUrl}/manifest`;
      rel.checksumAsset.browserDownloadUrl = `${deltaBaseUrl}/sums`;

      // Call checkForUpdates via loopback helper by simulating manifest plan from server
      const { planUpdateStrategy, readInstalledManifest } = await import('../electron/updater/deltaPlanner');
      const manifestResp = await fetch(`${deltaBaseUrl}/manifest`);
      const targetManifest = (await manifestResp.json()) as typeof rel2.manifest;
      const installedManifest = (await readInstalledManifest(join(v1Dir, 'resources/app-manifest.json')))!;
      const plan = await planUpdateStrategy({
        installedVersion: '1.2.0',
        targetRelease: rel,
        targetManifest,
        installedManifest,
        installDir: v1Dir,
        isPortable: false,
        installDirWritable: true,
        allowLoopbackForTests: true,
      });
      expect(plan.mode).toBe('delta-direct');
      expect(plan.savedPercent).toBeGreaterThan(99);

      // Inject internal state through downloadUpdate via private test fields
      (mgr as unknown as { state: { updatePlan: typeof plan }; cachedTargetManifest: typeof targetManifest; cachedInstalledManifest: typeof installedManifest; cachedChecksumText: string }).state.updatePlan = plan;
      (mgr as unknown as { cachedTargetManifest: typeof targetManifest }).cachedTargetManifest = targetManifest;
      (mgr as unknown as { cachedInstalledManifest: typeof installedManifest }).cachedInstalledManifest = installedManifest;
      (mgr as unknown as { cachedChecksumText: string }).cachedChecksumText = await (await fetch(`${deltaBaseUrl}/sums`)).text();

      // Test corrupt delta rejection & explicit fallback control
      serveCorruptDelta = true;
      const bad = await mgr.downloadUpdate();
      expect(bad.status).toBe('error');
      expect(bad.canFallbackToFullInstaller).toBe(true);
      expect(bad.errorMessage).toContain('checksum mismatch');

      // Clean retry succeeds and triggers delta handoff
      serveCorruptDelta = false;
      const good = await mgr.downloadUpdate();
      expect(good.status).toBe('ready-to-install');
      const installedRes = await mgr.installUpdate();
      expect(installedRes.ok).toBe(true);
      expect(deltaHandoffCalled).toBe(true);

      // Switching explicitly to full installer updates plan cleanly
      const switched = await mgr.switchToFullInstaller();
      expect(switched.updatePlan?.mode).toBe('full-installer');
      expect(switched.status).toBe('available');
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  });
});
