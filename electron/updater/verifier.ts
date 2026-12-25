import { createHash, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { promisify } from 'node:util';
import { RELEASE_CONFIG, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { evaluateAuthenticodeResult, parseSha256Sums } from '../../src/shared/updateSecurity';
import type { AuthenticodeStatus, VerificationResult } from '../../src/shared/updateTypes';

const execFileAsync = promisify(execFile);

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

function safeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const bufA = Buffer.from(a.toLowerCase(), 'hex');
  const bufB = Buffer.from(b.toLowerCase(), 'hex');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export async function checkWindowsAuthenticode(
  filePath: string,
  config: ReleaseConfig = RELEASE_CONFIG
): Promise<{
  ok: boolean;
  status: AuthenticodeStatus;
  subject: string | null;
  thumbprint: string | null;
  message: string;
}> {
  if (process.platform !== 'win32') {
    return {
      ok: true,
      status: 'SkippedNonWindows',
      subject: null,
      thumbprint: null,
      message: 'Authenticode signature check runs natively on Windows.',
    };
  }

  try {
    // Pass path via environment variable to guarantee zero command/shell injection.
    const psCommand =
      "$s = Get-AuthenticodeSignature -LiteralPath $env:RES_VERIFY_FILE; " +
      "[PSCustomObject]@{ " +
      "status = [string]$s.Status; " +
      "statusMessage = [string]$s.StatusMessage; " +
      "subject = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { '' }; " +
      "thumbprint = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Thumbprint } else { '' } " +
      "} | ConvertTo-Json -Compress";

    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      {
        env: { ...process.env, RES_VERIFY_FILE: filePath },
        timeout: 20_000,
        windowsHide: true,
      }
    );

    const parsed = JSON.parse(stdout.trim()) as {
      status?: string;
      statusMessage?: string;
      subject?: string;
      thumbprint?: string;
    };

    const evaluated = evaluateAuthenticodeResult(
      {
        status: parsed.status ?? 'UnknownError',
        subject: parsed.subject || null,
        thumbprint: parsed.thumbprint || null,
        statusMessage: parsed.statusMessage || null,
      },
      config.requireSignedInstaller,
      config.expectedSignerThumbprints
    );

    return {
      ok: evaluated.ok,
      status: evaluated.status,
      subject: parsed.subject || null,
      thumbprint: parsed.thumbprint || null,
      message: evaluated.message,
    };
  } catch (err) {
    return {
      ok: !config.requireSignedInstaller,
      status: 'UnknownError',
      subject: null,
      thumbprint: null,
      message:
        err instanceof Error
          ? `Could not run Authenticode check: ${err.message}`
          : 'Could not run Authenticode check.',
    };
  }
}

export interface AuthenticodeCheckResult {
  ok: boolean;
  status: AuthenticodeStatus;
  subject: string | null;
  thumbprint: string | null;
  message: string;
}

export type AuthenticodeCheckFn = (
  filePath: string,
  config?: ReleaseConfig
) => Promise<AuthenticodeCheckResult>;

export async function verifyDownloadedInstaller(
  filePath: string,
  expectedFileName: string,
  checksumManifestText: string,
  config: ReleaseConfig = RELEASE_CONFIG,
  authenticodeChecker: AuthenticodeCheckFn = checkWindowsAuthenticode
): Promise<VerificationResult> {
  const checksumMap = parseSha256Sums(checksumManifestText);
  const expectedSha256 = checksumMap.get(expectedFileName.toLowerCase()) ?? '';

  if (!expectedSha256) {
    await unlink(filePath).catch(() => undefined);
    return {
      httpsVerified: true,
      checksumVerified: false,
      expectedSha256: '',
      actualSha256: '',
      authenticodeStatus: 'UnknownError',
      authenticodeSubject: null,
      authenticodeThumbprint: null,
      signatureMessage: `SHA256SUMS.txt does not contain an entry for ${expectedFileName}.`,
      passed: false,
    };
  }

  const actualSha256 = await computeFileSha256(filePath);
  const checksumVerified = safeHexEqual(expectedSha256, actualSha256);

  if (!checksumVerified) {
    // Immediately remove corrupted or tampered installer from disk.
    await unlink(filePath).catch(() => undefined);
    return {
      httpsVerified: true,
      checksumVerified: false,
      expectedSha256,
      actualSha256,
      authenticodeStatus: 'UnknownError',
      authenticodeSubject: null,
      authenticodeThumbprint: null,
      signatureMessage: 'SHA-256 checksum mismatch! The downloaded file was deleted for safety.',
      passed: false,
    };
  }

  const sig = await authenticodeChecker(filePath, config);
  if (!sig.ok) {
    await unlink(filePath).catch(() => undefined);
  }

  return {
    httpsVerified: true,
    checksumVerified: true,
    expectedSha256,
    actualSha256,
    authenticodeStatus: sig.status,
    authenticodeSubject: sig.subject,
    authenticodeThumbprint: sig.thumbprint,
    signatureMessage: sig.message,
    passed: checksumVerified && sig.ok,
  };
}
