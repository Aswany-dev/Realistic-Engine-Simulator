# Windows Release, Installer & Automatic Updater Guide

## Distribution Artifacts

Each GitHub Release publishes three official assets for Windows 10 and Windows 11 (x64):

1. `Realistic-Engine-Simulator-Setup-<version>.exe` — NSIS setup wizard with installation directory selection, Start Menu & Desktop shortcuts, custom tachometer icon, version metadata, and automatic preservation of `%APPDATA%\Realistic Engine Simulator`.
2. `Realistic-Engine-Simulator-Portable-<version>.exe` — Single-file portable executable requiring no installation.
3. `SHA256SUMS.txt` — Lowercase SHA-256 cryptographic checksum manifest generated during the automated Windows build.

Users never need to install Node.js, Python, or any developer runtime.

## Secure Desktop Architecture

Inside Electron, the built web assets are served via a privileged custom protocol (`app://realistic-engine-simulator/`) instead of `file://` URLs or open local HTTP ports. This gives Web Audio `AudioWorklet`, `setSinkId()`, and `localStorage` a full secure context while keeping `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.

## Automated GitHub Actions Release Process

Workflow file: [`.github/workflows/release-windows.yml`](../.github/workflows/release-windows.yml)

To publish a new version (for example `1.1.0`):

1. Bump `"version"` in `package.json` to `"1.1.0"`.
2. Add a `## [1.1.0]` section to `CHANGELOG.md`.
3. Commit and push to `main`.
4. Tag and push:
   ```bash
   git tag -a v1.1.0 -m "Release v1.1.0"
   git push origin v1.1.0
   ```
5. GitHub Actions automatically builds on `windows-latest`, runs typechecking + tests + `electron-builder`, computes `SHA256SUMS.txt`, and publishes the GitHub Release while preserving all previous releases.

### Optional Windows Code Signing (Authenticode)

Add repository secrets in **Settings → Secrets and variables → Actions**:
- `WIN_CSC_LINK` — Base64-encoded `.pfx` code-signing certificate
- `WIN_CSC_KEY_PASSWORD` — Certificate password

When those secrets are present, `electron-builder` automatically signs both `.exe` files. To enforce mandatory signed-only updates in `src/shared/releaseConfig.ts`, set `requireSignedInstaller: true` and populate `expectedSignerThumbprints`.

## Built-in Automatic Updater Security

- **Single source of truth:** Change `githubOwner` / `githubRepo` only in `src/shared/releaseConfig.ts`.
- **HTTPS-only & allowlisted hosts:** Rejects plain HTTP, checks the official GitHub Releases download prefix initially, and validates every redirect hop against `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, and `github-releases.githubusercontent.com`.
- **Strict SemVer forward-only upgrades:** Blocks accidental downgrades or equal-version reinstalls.
- **Resumable streaming downloads:** Saves partial progress in `%APPDATA%\Realistic Engine Simulator\updates\<version>\*.part`, supports HTTP `Range` resume, Pause, Resume, Cancel, and automatic retries.
- **Cryptographic verification before install:** Computes streaming SHA-256 digest and compares using `crypto.timingSafeEqual` against `SHA256SUMS.txt`. Corrupted or mismatched files are deleted immediately. On Windows, `Get-AuthenticodeSignature` validates digital signatures (always rejecting `HashMismatch` or `NotTrusted`).
- **Safe detached installation:** `resources/updater/apply-update.ps1` waits for the main process to exit so running files are never overwritten, performs a silent NSIS upgrade (`/S`) or atomic portable `.exe` swap with `.bak` rollback, writes `last-update-result.json`, and relaunches the app automatically.
- **User data preserved:** Settings, engine customizations, and saved presets in `%APPDATA%\Realistic Engine Simulator` are never deleted during updates or uninstalls.
