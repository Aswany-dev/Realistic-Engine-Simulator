# Windows Release, Installer & Differential Updater Guide

## Distribution Artifacts

Each GitHub Release publishes official assets for Windows 10 and Windows 11 (x64):

1. `Realistic-Engine-Simulator-Setup-<version>.exe` — NSIS setup wizard with installation directory selection, Start Menu & Desktop shortcuts, custom tachometer icon, version metadata, and automatic preservation of `%APPDATA%\Realistic Engine Simulator`.
2. `Realistic-Engine-Simulator-Portable-<version>.exe` — Single-file portable executable requiring no installation (replaces the standalone EXE directly).
3. `update-manifest-<version>.json` — Versioned differential update manifest listing every unpacked file path, size, SHA-256 hash, module category, file version, audio-library version, and available `.respatch` delta packages.
4. `app-layer-<version>.respack` — Zstandard-compressed modular non-runtime layer (`resources/app/**` + `resources/updater/**`) used for selective modular file sync when core runtime files are unchanged.
5. `delta-<from>-to-<version>.respatch` — Compact `RESDELTA v1` binary delta packages generated automatically against up to the 3 most recent prior modular releases (often a few KB instead of ~116 MB).
6. `audio-<pack>-<version>.zst` *(when audio packs are added/changed)* — Independently versioned audio assets so unchanged recordings are never re-downloaded.
7. `SHA256SUMS.txt` — Lowercase SHA-256 cryptographic checksum manifest covering every published release asset.

Users never need to install Node.js, Python, or any developer runtime.

## Modular, Delta-Friendly Packaging (`modular-unpacked-v1`)

The desktop app sets `asar: false` and separates frequently changing application modules from the ~115 MB Electron runtime:

- **Core Runtime** (`Realistic Engine Simulator.exe`, DLLs, ICU/V8 blobs) — rarely changes, skipped completely on normal updates.
- **UI Runtime** (`resources/app/dist/assets/vendor-react.js`) — React vendor bundle, cached/unchanged across feature updates.
- **Dashboard UI** (`resources/app/dist/assets/dashboard.js`, `dashboard.css`) — deterministic filenames on disk (query-string versioned in `index.html`).
- **Audio Engine (DSP)** (`resources/app/dist/worklets/engine-dsp-processor.js`) — standalone AudioWorklet processor bundle.
- **Engine Configs** (`resources/app/dist/assets/engine-configs.js`, `dist/config/engine-configs.json`) — isolated engine definition module & JSON export.
- **Audio Library** (`resources/app/dist/audio-library/catalog.json` + versioned packs) — downloaded independently per changed asset.
- **Desktop Shell & Updater** (`resources/app/dist-electron/*.cjs`, `resources/updater/apply-update.ps1`) — the updater copies `apply-update.ps1` into `%APPDATA%` before execution so even the updater script stays patchable.

`scripts/after-pack.cjs` generates `resources/app-manifest.json` right before NSIS/Portable packaging so every installed copy carries an authoritative inventory of its files and hashes.

## Intelligent Differential Update Strategy (4 Tiers)

1. **Direct Binary Delta (`delta-direct`)**: Uses `delta-<installed>-to-<target>.respatch` with `RESDELTA v1` rolling-hash matching, bsdiff-style residual `DIFF` ops, and Zstandard compression (with Brotli fallback).
2. **Multi-Hop Patch Chain (`delta-chain`)**: Uses Dijkstra's shortest-byte path across recent release manifests (e.g. `v1.2.0 → v1.2.1 → v1.2.5`) whenever a chain is available and strictly smaller than a direct jump or full installer.
3. **Selective Modular File Sync (`file-sync`)**: When core runtime files match locally and no patch chain exists, downloads only standalone changed `audio-library` assets and/or `app-layer-<target>.respack`, extracting strictly files whose SHA-256 differs.
4. **Full Installer Fallback (`full-installer`)**: Used **only** when necessary — portable EXE builds, upgrading from legacy `app.asar` (`v1.0.0`/`v1.1.0`), missing/corrupted local files, unwritable install directory requiring elevation, unavailable patch chain, or total delta size ≥ 70% of the full installer. Users always see the explicit fallback reason and download size before consenting.

## Transactional Installation & Automatic Rollback

1. Download only required patches/modules into `%APPDATA%\Realistic Engine Simulator\updates\staging-<target>\downloads` with resumable HTTP `Range` support, Pause, Resume, Cancel, and retries.
2. Verify every downloaded asset against both `SHA256SUMS.txt` and manifest SHA-256 hashes (deleting tampered files immediately).
3. Apply binary patches to isolated **copies** of existing files in `staging-<target>\work` (never mutating the running app).
4. Verify every staged file and untouched local file against the target manifest SHA-256 hashes.
5. Hand off to a copied `%APPDATA%\...\runner-apply-update.ps1`, wait for the app process to exit, and back up every replaced/deleted file.
6. Copy verified staged files into place (with retry backoff for transient file locks), verify post-write SHA-256, and remove obsolete files listed as deleted.
7. Launch the updated application and display the post-update report (mode, download size, and % saved).
8. **Automatic rollback:** If any step during commit fails, every backed-up file is restored, any partially added file is deleted, and the app relaunches cleanly on the prior version.

## Security Guarantees

- **Single source of truth:** Change `githubOwner` / `githubRepo` only in `src/shared/releaseConfig.ts`.
- **HTTPS-only & allowlisted hosts:** Validates official GitHub Releases prefix initially and every redirect hop against `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, and `github-releases.githubusercontent.com`.
- **Strict path safety:** `validateRelativeInstallPath()` rejects `..`, absolute paths, Windows drive letters, UNC paths, and control characters inside manifests, archives, and transactions.
- **Strict SemVer forward-only upgrades:** Blocks accidental downgrades or equal-version reinstalls.
- **User data always preserved:** Settings, engine customizations, and saved presets in `%APPDATA%\Realistic Engine Simulator` are never deleted during updates or uninstalls.
- **No silent full-installer downloads:** If a differential patch fails verification or application, the updater surfaces an error and lets the user choose **Retry Update** or **Switch to Full Installer**.

## Automated GitHub Actions Release Process

Workflow file: [`.github/workflows/release-windows.yml`](../.github/workflows/release-windows.yml)

To publish a new version (for example `1.2.1`):

1. Bump `"version"` in `package.json` to `"1.2.1"`.
2. Add a `## [1.2.1]` section to `CHANGELOG.md`.
3. Commit and push to `main`.
4. Tag and push:
   ```bash
   git tag -a v1.2.1 -m "Release v1.2.1"
   git push origin v1.2.1
   ```
5. GitHub Actions builds on `windows-latest`, runs `build:desktop`, typecheck, Vitest, and `electron-builder`, runs `dist-electron/delta-cli.cjs generate-release-deltas` against up to 3 prior modular GitHub Releases, generates `SHA256SUMS.txt` and `DELTA_SUMMARY.md`, and publishes the complete GitHub Release while preserving all previous releases.

### Optional Windows Code Signing (Authenticode)

Add repository secrets in **Settings → Secrets and variables → Actions**:
- `WIN_CSC_LINK` — Base64-encoded `.pfx` code-signing certificate
- `WIN_CSC_KEY_PASSWORD` — Certificate password

When those secrets are present, `electron-builder` automatically signs both `.exe` files. To enforce mandatory signed-only installers in `src/shared/releaseConfig.ts`, set `requireSignedInstaller: true` and populate `expectedSignerThumbprints`.
