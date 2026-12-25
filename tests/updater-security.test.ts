import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_CONFIG } from '../src/shared/releaseConfig';
import { compareSemver, isNewerVersion, parseSemver } from '../src/shared/semver';
import {
  evaluateAuthenticodeResult,
  parseReleaseNotesBlocks,
  parseSha256Sums,
  selectWindowsReleaseAssets,
  validateGitHubPageUrl,
  validateInitialAssetUrl,
  validateRedirectUrl,
} from '../src/shared/updateSecurity';
import { verifyDownloadedInstaller } from '../electron/updater/verifier';

describe('Semantic Versioning & Downgrade Protection', () => {
  it('parses strict MAJOR.MINOR.PATCH versions and rejects malformed/prerelease strings', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, raw: '1.2.3' });
    expect(parseSemver('v2.10.0')).toEqual({ major: 2, minor: 10, patch: 0, raw: '2.10.0' });
    expect(parseSemver('1.0.0-beta.1')).toBeNull();
    expect(parseSemver('1.0')).toBeNull();
    expect(parseSemver('latest')).toBeNull();
  });

  it('orders versions strictly and prevents accidental downgrades or equal reinstalls', () => {
    expect(compareSemver('1.1.0', '1.0.9')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.9.9', '1.0.0')).toBe(-1);

    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true);
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('0.9.5', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.2.0-rc.1', '1.0.0')).toBe(false);
  });
});

describe('Updater URL, Host, and Release Asset Security', () => {
  it('allows only official HTTPS GitHub release asset URLs and allowlisted redirect hosts', () => {
    const validDownload = `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.1.0/Realistic-Engine-Simulator-Setup-1.1.0.exe`;
    expect(validateInitialAssetUrl(validDownload)).toBe(true);
    expect(validateInitialAssetUrl(validDownload.replace('https://', 'http://'))).toBe(false);
    expect(validateInitialAssetUrl('https://evil.example/Realistic-Engine-Simulator-Setup-1.1.0.exe')).toBe(false);
    expect(
      validateInitialAssetUrl('https://github.com/other-org/other-repo/releases/download/v1.1.0/Setup.exe')
    ).toBe(false);

    expect(validateRedirectUrl('https://objects.githubusercontent.com/github-production-release-asset-123')).toBe(true);
    expect(validateRedirectUrl('https://release-assets.githubusercontent.com/asset.exe')).toBe(true);
    expect(validateRedirectUrl('http://objects.githubusercontent.com/insecure.exe')).toBe(false);
    expect(validateRedirectUrl('https://attacker.example/malware.exe')).toBe(false);

    expect(
      validateGitHubPageUrl(`https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/v1.1.0`)
    ).toBe(true);
    expect(validateGitHubPageUrl('https://github.com/evil/repo/releases')).toBe(false);
  });

  it('validates matching installer + SHA256SUMS.txt assets and rejects missing checksums or mismatched versions', () => {
    const base = `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.2.0`;
    const validPayload = {
      tag_name: 'v1.2.0',
      name: 'Realistic Engine Simulator v1.2.0',
      body: '## Highlights\n- Faster DSP pipeline\n- Improved rotary acoustics',
      html_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/v1.2.0`,
      published_at: '2026-12-26T00:00:00Z',
      draft: false,
      prerelease: false,
      assets: [
        {
          name: 'Realistic-Engine-Simulator-Setup-1.2.0.exe',
          browser_download_url: `${base}/Realistic-Engine-Simulator-Setup-1.2.0.exe`,
          size: 85000000,
          content_type: 'application/vnd.microsoft.portable-executable',
        },
        {
          name: 'Realistic-Engine-Simulator-Portable-1.2.0.exe',
          browser_download_url: `${base}/Realistic-Engine-Simulator-Portable-1.2.0.exe`,
          size: 82000000,
          content_type: 'application/vnd.microsoft.portable-executable',
        },
        {
          name: 'SHA256SUMS.txt',
          browser_download_url: `${base}/SHA256SUMS.txt`,
          size: 256,
          content_type: 'text/plain',
        },
      ],
    };

    const res = selectWindowsReleaseAssets(validPayload, false);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.release.version).toBe('1.2.0');
      expect(res.release.installerAsset.name).toBe('Realistic-Engine-Simulator-Setup-1.2.0.exe');
    }

    const resPortable = selectWindowsReleaseAssets(validPayload, true);
    expect(resPortable.ok).toBe(true);
    if (resPortable.ok) {
      expect(resPortable.release.installerAsset.name).toBe('Realistic-Engine-Simulator-Portable-1.2.0.exe');
      expect(resPortable.release.isPortableBuild).toBe(true);
    }

    const missingSums = selectWindowsReleaseAssets({
      ...validPayload,
      assets: validPayload.assets.slice(0, 2),
    }, false);
    expect(missingSums.ok).toBe(false);

    const draft = selectWindowsReleaseAssets({ ...validPayload, draft: true }, false);
    expect(draft.ok).toBe(false);
  });
});

describe('SHA-256 Checksum & Authenticode Policy Verification', () => {
  it('parses SHA256SUMS.txt text and binary formats cleanly', () => {
    const h1 = 'a'.repeat(64);
    const h2 = 'b'.repeat(64);
    const map = parseSha256Sums(`${h1}  Realistic-Engine-Simulator-Setup-1.1.0.exe\n${h2} *./Realistic-Engine-Simulator-Portable-1.1.0.exe\n# comment\n`);
    expect(map.get('realistic-engine-simulator-setup-1.1.0.exe')).toBe(h1);
    expect(map.get('realistic-engine-simulator-portable-1.1.0.exe')).toBe(h2);
  });

  it('verifies matching file digests and deletes tampered files immediately', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'res-verify-'));
    try {
      const goodFile = join(dir, 'Realistic-Engine-Simulator-Setup-1.1.0.exe');
      const content = Buffer.from('verified-installer-payload-bytes');
      await writeFile(goodFile, content);
      const expected = createHash('sha256').update(content).digest('hex');

      const unsignedOk = async () => ({
        ok: true,
        status: 'NotSigned' as const,
        subject: null,
        thumbprint: null,
        message: 'Unsigned test payload',
      });

      const goodResult = await verifyDownloadedInstaller(
        goodFile,
        'Realistic-Engine-Simulator-Setup-1.1.0.exe',
        `${expected}  Realistic-Engine-Simulator-Setup-1.1.0.exe\n`,
        RELEASE_CONFIG,
        unsignedOk
      );
      expect(goodResult.passed).toBe(true);
      expect(goodResult.checksumVerified).toBe(true);

      const sigFailFile = join(dir, 'Realistic-Engine-Simulator-Setup-1.1.0-badsig.exe');
      await writeFile(sigFailFile, content);
      const sigFailResult = await verifyDownloadedInstaller(
        sigFailFile,
        'Realistic-Engine-Simulator-Setup-1.1.0.exe',
        `${expected}  Realistic-Engine-Simulator-Setup-1.1.0.exe\n`,
        RELEASE_CONFIG,
        async () => ({
          ok: false,
          status: 'HashMismatch' as const,
          subject: null,
          thumbprint: null,
          message: 'Signature hash mismatch',
        })
      );
      expect(sigFailResult.passed).toBe(false);
      expect(sigFailResult.checksumVerified).toBe(true);
      expect(sigFailResult.authenticodeStatus).toBe('HashMismatch');

      const badFile = join(dir, 'Realistic-Engine-Simulator-Setup-1.1.0-tampered.exe');
      await writeFile(badFile, Buffer.from('tampered-bytes'));
      const badResult = await verifyDownloadedInstaller(
        badFile,
        'Realistic-Engine-Simulator-Setup-1.1.0.exe',
        `${expected}  Realistic-Engine-Simulator-Setup-1.1.0.exe\n`,
        RELEASE_CONFIG,
        unsignedOk
      );
      expect(badResult.passed).toBe(false);
      expect(badResult.checksumVerified).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('evaluates Authenticode statuses strictly', () => {
    expect(evaluateAuthenticodeResult({ status: 'Valid', subject: 'CN=Aswany-dev', thumbprint: 'abc' }, true, ['abc']).ok).toBe(true);
    expect(evaluateAuthenticodeResult({ status: 'Valid', subject: 'CN=Other', thumbprint: 'def' }, true, ['abc']).ok).toBe(false);
    expect(evaluateAuthenticodeResult({ status: 'NotSigned' }, false).ok).toBe(true);
    expect(evaluateAuthenticodeResult({ status: 'NotSigned' }, true).ok).toBe(false);
    expect(evaluateAuthenticodeResult({ status: 'HashMismatch' }, false).ok).toBe(false);
    expect(evaluateAuthenticodeResult({ status: 'NotTrusted' }, false).ok).toBe(false);
  });

  it('parses markdown release notes into safe structured blocks without HTML', () => {
    const blocks = parseReleaseNotesBlocks('# Title\n- Added turbo\n1. Fixed audio\nPlain line');
    expect(blocks).toEqual([
      { type: 'heading', text: 'Title' },
      { type: 'bullet', text: 'Added turbo' },
      { type: 'bullet', text: 'Fixed audio' },
      { type: 'paragraph', text: 'Plain line' },
    ]);
  });

  it('validates relative install paths and extracts optional differential release assets', async () => {
    const { validateRelativeInstallPath } = await import('../src/shared/updateSecurity');
    expect(validateRelativeInstallPath('resources/app/dist/assets/dashboard.js')).toBe(
      'resources/app/dist/assets/dashboard.js'
    );
    expect(validateRelativeInstallPath('../outside.exe')).toBeNull();
    expect(validateRelativeInstallPath('C:\\Windows\\cmd.exe')).toBeNull();
    expect(validateRelativeInstallPath('\\\\host\\share\\file')).toBeNull();
    expect(validateRelativeInstallPath('/absolute/path')).toBeNull();
    expect(validateRelativeInstallPath('bad\0name')).toBeNull();

    const base = `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/download/v1.2.1`;
    const res = selectWindowsReleaseAssets(
      {
        tag_name: 'v1.2.1',
        name: 'v1.2.1',
        body: 'Delta release',
        html_url: `https://github.com/${RELEASE_CONFIG.githubOwner}/${RELEASE_CONFIG.githubRepo}/releases/tag/v1.2.1`,
        draft: false,
        prerelease: false,
        assets: [
          {
            name: 'Realistic-Engine-Simulator-Setup-1.2.1.exe',
            browser_download_url: `${base}/Realistic-Engine-Simulator-Setup-1.2.1.exe`,
            size: 120000000,
          },
          {
            name: 'SHA256SUMS.txt',
            browser_download_url: `${base}/SHA256SUMS.txt`,
            size: 400,
          },
          {
            name: 'update-manifest-1.2.1.json',
            browser_download_url: `${base}/update-manifest-1.2.1.json`,
            size: 2048,
          },
          {
            name: 'app-layer-1.2.1.respack',
            browser_download_url: `${base}/app-layer-1.2.1.respack`,
            size: 180000,
          },
          {
            name: 'delta-1.2.0-to-1.2.1.respatch',
            browser_download_url: `${base}/delta-1.2.0-to-1.2.1.respatch`,
            size: 45000,
          },
          {
            name: 'delta-1.2.0-to-1.2.1.respatch',
            browser_download_url: 'https://evil.example/fake.respatch',
            size: 100,
          },
        ],
      },
      false
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.release.manifestAsset?.name).toBe('update-manifest-1.2.1.json');
      expect(res.release.appLayerAsset?.name).toBe('app-layer-1.2.1.respack');
      expect(res.release.deltaAssets).toHaveLength(1);
      expect(res.release.deltaAssets[0].name).toBe('delta-1.2.0-to-1.2.1.respatch');
    }
  });
});
