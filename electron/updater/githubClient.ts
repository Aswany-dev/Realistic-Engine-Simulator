import { RELEASE_CONFIG, getLatestReleaseApiUrl, type ReleaseConfig } from '../../src/shared/releaseConfig';
import { selectWindowsReleaseAssets, type GitHubReleaseApiPayload } from '../../src/shared/updateSecurity';
import type { ReleaseInfo } from '../../src/shared/updateTypes';

export type FetchReleaseResult =
  | { ok: true; release: ReleaseInfo }
  | { ok: false; code: 'NO_RELEASES' | 'OFFLINE' | 'RATE_LIMIT' | 'HTTP_ERROR' | 'INVALID_RELEASE'; message: string };

export interface GitHubClientOptions {
  config?: ReleaseConfig;
  apiUrlOverride?: string;
  fetchImpl?: typeof fetch;
}

export async function fetchLatestGitHubRelease(
  isPortableBuild: boolean,
  options: GitHubClientOptions = {}
): Promise<FetchReleaseResult> {
  const config = options.config ?? RELEASE_CONFIG;
  const url = options.apiUrlOverride ?? getLatestReleaseApiUrl(config);
  const fetchFn = options.fetchImpl ?? fetch;

  if (!options.apiUrlOverride) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'api.github.com') {
        return { ok: false, code: 'INVALID_RELEASE', message: 'Blocked non-official update API endpoint.' };
      }
    } catch {
      return { ok: false, code: 'INVALID_RELEASE', message: 'Invalid update API URL.' };
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs);

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': config.userAgent,
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      return {
        ok: false,
        code: 'NO_RELEASES',
        message: 'No published GitHub releases are available yet.',
      };
    }

    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      return {
        ok: false,
        code: 'RATE_LIMIT',
        message: 'GitHub API rate limit reached. Please try again later.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        code: 'HTTP_ERROR',
        message: `GitHub Releases returned HTTP ${response.status}.`,
      };
    }

    const payload = (await response.json()) as GitHubReleaseApiPayload;
    const selected = selectWindowsReleaseAssets(payload, isPortableBuild, config);
    if (!selected.ok) {
      return { ok: false, code: 'INVALID_RELEASE', message: selected.error };
    }

    return { ok: true, release: selected.release };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      code: 'OFFLINE',
      message: isAbort
        ? 'Timed out connecting to GitHub Releases. Check your internet connection.'
        : 'Unable to reach GitHub Releases. Verify your internet connection and try again.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
