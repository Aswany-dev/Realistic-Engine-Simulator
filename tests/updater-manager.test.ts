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
