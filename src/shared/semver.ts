export interface SemverVersion {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

const STRICT_SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

/**
 * Parses a strict MAJOR.MINOR.PATCH semantic version (optional leading 'v').
 * Returns null for prereleases or malformed strings so accidental non-release tags are ignored.
 */
export function parseSemver(input: string): SemverVersion | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const match = STRICT_SEMVER_RE.exec(trimmed);
  if (!match) return null;

  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }

  return {
    major,
    minor,
    patch,
    raw: `${major}.${minor}.${patch}`,
  };
}

/**
 * Compares two semantic versions.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 * Throws if either version is invalid.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const va = parseSemver(a);
  const vb = parseSemver(b);
  if (!va || !vb) {
    throw new Error(`Invalid semantic version comparison: "${a}" vs "${b}"`);
  }

  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
  return 0;
}

/**
 * Strictly returns true only when candidate is a valid SemVer strictly newer than current.
 * Guarantees accidental downgrades or equal-version reinstalls are blocked.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const vc = parseSemver(candidate);
  const vcur = parseSemver(current);
  if (!vc || !vcur) return false;
  return compareSemver(vc.raw, vcur.raw) === 1;
}

export function normalizeVersionString(input: string): string {
  const parsed = parseSemver(input);
  return parsed ? parsed.raw : input.trim().replace(/^v/, '');
}
