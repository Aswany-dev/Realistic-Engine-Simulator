import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { RELEASE_CONFIG, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { validateInitialAssetUrl, validateRedirectUrl } from '../../src/shared/updateSecurity';
import type { DownloadProgress } from '../../src/shared/updateTypes';

export class DownloadPausedError extends Error {
  constructor() {
    super('Download paused by user.');
    this.name = 'DownloadPausedError';
  }
}

export class DownloadCancelledError extends Error {
  constructor() {
    super('Download cancelled by user.');
    this.name = 'DownloadCancelledError';
  }
}

export interface DownloadOptions {
  url: string;
  destPath: string;
  expectedSize?: number;
  config?: ReleaseConfig;
  signal?: AbortSignal;
  /** Test-only override to allow loopback mock servers in automated tests. */
  allowLoopbackForTests?: boolean;
  onProgress?: (progress: DownloadProgress) => void;
  isPaused?: () => boolean;
  isCancelled?: () => boolean;
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function isLoopbackUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

async function openValidatedResponse(
  initialUrl: string,
  rangeStart: number,
  config: ReleaseConfig,
  signal: AbortSignal | undefined,
  allowLoopbackForTests: boolean
): Promise<{ response: Response; finalUrl: string }> {
  const initialAllowed = allowLoopbackForTests
    ? isLoopbackUrl(initialUrl)
    : validateInitialAssetUrl(initialUrl, config);
  if (!initialAllowed) {
    throw new Error(`Refused untrusted update download URL: ${initialUrl}`);
  }

  let currentUrl = initialUrl;
  for (let hop = 0; hop <= config.maxRedirects; hop++) {
    const headers: Record<string, string> = {
      'User-Agent': config.userAgent,
      Accept: 'application/octet-stream, text/plain, */*',
    };
    if (rangeStart > 0) {
      headers.Range = `bytes=${rangeStart}-`;
    }

    const response = await fetch(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal,
    });

    if (isRedirectStatus(response.status)) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (HTTP ${response.status}) missing Location header.`);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      const redirectAllowed = allowLoopbackForTests
        ? isLoopbackUrl(nextUrl)
        : validateRedirectUrl(nextUrl, config);
      if (!redirectAllowed) {
        throw new Error(`Blocked redirect to untrusted download host: ${nextUrl}`);
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Exceeded maximum redirect hops while downloading update.');
}

async function getExistingFileSize(path: string): Promise<number> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Downloads a release asset with strict HTTPS/redirect validation, HTTP Range resume,
 * automatic retry backoff, pause/cancel handling, and real-time speed/ETA reporting.
 */
export async function downloadWithResume(options: DownloadOptions): Promise<string> {
  const config = options.config ?? RELEASE_CONFIG;
  const allowLoopback = Boolean(options.allowLoopbackForTests);
  const partPath = `${options.destPath}.part`;

  await mkdir(dirname(options.destPath), { recursive: true });

  let attempt = 0;
  while (true) {
    if (options.isCancelled?.()) {
      await unlink(partPath).catch(() => undefined);
      throw new DownloadCancelledError();
    }
    if (options.isPaused?.()) {
      throw new DownloadPausedError();
    }

    try {
      const existingBytes = await getExistingFileSize(partPath);
      const { response } = await openValidatedResponse(
        options.url,
        existingBytes,
        config,
        options.signal,
        allowLoopback
      );

      // Server rejected Range because file is already complete
      if (response.status === 416 && existingBytes > 0) {
        await rename(partPath, options.destPath);
        options.onProgress?.({
          downloadedBytes: existingBytes,
          totalBytes: existingBytes,
          percent: 100,
          bytesPerSecond: 0,
          etaSeconds: 0,
        });
        return options.destPath;
      }

      if (!response.ok) {
        throw new Error(`Update download failed with HTTP ${response.status}.`);
      }

      const resuming = response.status === 206 && existingBytes > 0;
      const startOffset = resuming ? existingBytes : 0;
      const contentLengthHeader = Number.parseInt(response.headers.get('content-length') ?? '', 10);
      const contentRangeHeader = response.headers.get('content-range');
      let totalBytes = options.expectedSize ?? 0;

      if (contentRangeHeader) {
        const match = /\/(\d+)$/.exec(contentRangeHeader);
        if (match) totalBytes = Number.parseInt(match[1], 10);
      } else if (Number.isFinite(contentLengthHeader) && contentLengthHeader > 0) {
        totalBytes = resuming ? startOffset + contentLengthHeader : contentLengthHeader;
      }

      if (!response.body) {
        throw new Error('Download response contained no readable body stream.');
      }

      const writer = createWriteStream(partPath, { flags: resuming ? 'a' : 'w' });
      const reader = response.body.getReader();

      let downloadedBytes = startOffset;
      let speedWindowStart = Date.now();
      let speedWindowBytes = 0;
      let currentBps = 0;

      const emit = (force = false): void => {
        const now = Date.now();
        const elapsedMs = now - speedWindowStart;
        if (elapsedMs >= 250 || force) {
          if (elapsedMs > 0) {
            const inst = (speedWindowBytes / elapsedMs) * 1000;
            currentBps = currentBps > 0 ? currentBps * 0.6 + inst * 0.4 : inst;
          }
          speedWindowStart = now;
          speedWindowBytes = 0;
          const percent =
            totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 1000) / 10) : 0;
          const remaining = totalBytes > downloadedBytes ? totalBytes - downloadedBytes : 0;
          const etaSeconds = currentBps > 1 ? Math.ceil(remaining / currentBps) : null;
          options.onProgress?.({
            downloadedBytes,
            totalBytes,
            percent,
            bytesPerSecond: Math.round(currentBps),
            etaSeconds,
          });
        }
      };

      try {
        while (true) {
          if (options.isCancelled?.()) {
            await reader.cancel().catch(() => undefined);
            writer.end();
            await unlink(partPath).catch(() => undefined);
            throw new DownloadCancelledError();
          }
          if (options.isPaused?.()) {
            await reader.cancel().catch(() => undefined);
            writer.end();
            throw new DownloadPausedError();
          }

          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            await new Promise<void>((resolveWrite, rejectWrite) => {
              writer.write(value, (err) => (err ? rejectWrite(err) : resolveWrite()));
            });
            downloadedBytes += value.byteLength;
            speedWindowBytes += value.byteLength;
            emit(false);
          }
        }

        await new Promise<void>((resolveClose, rejectClose) => {
          writer.end((err?: Error | null) => (err ? rejectClose(err) : resolveClose()));
        });
      } catch (streamErr) {
        writer.destroy();
        if (options.isCancelled?.()) {
          await unlink(partPath).catch(() => undefined);
          throw new DownloadCancelledError();
        }
        if (options.isPaused?.()) {
          throw new DownloadPausedError();
        }
        throw streamErr;
      }

      if (totalBytes > 0 && downloadedBytes < totalBytes) {
        throw new Error(`Download interrupted (${downloadedBytes} / ${totalBytes} bytes received).`);
      }

      await rename(partPath, options.destPath);
      emit(true);
      return options.destPath;
    } catch (err) {
      if (err instanceof DownloadPausedError || err instanceof DownloadCancelledError) {
        throw err;
      }
      if (options.isCancelled?.()) {
        await unlink(partPath).catch(() => undefined);
        throw new DownloadCancelledError();
      }
      if (options.isPaused?.()) {
        throw new DownloadPausedError();
      }

      attempt++;
      if (attempt >= config.maxRetries) {
        throw err instanceof Error ? err : new Error('Update download failed.');
      }
      // Exponential backoff before auto-resuming from .part file
      await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }
}

export async function downloadTextAsset(
  url: string,
  config: ReleaseConfig = RELEASE_CONFIG,
  allowLoopbackForTests = false
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs);
  try {
    const { response } = await openValidatedResponse(url, 0, config, controller.signal, allowLoopbackForTests);
    if (!response.ok) {
      throw new Error(`Failed to fetch verification asset (HTTP ${response.status}).`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}
