import React, { useMemo } from 'react';
import { parseReleaseNotesBlocks } from '../../shared/updateSecurity';
import type { UpdateStateSnapshot } from '../../shared/updateTypes';

interface UpdateModalProps {
  open: boolean;
  updateState: UpdateStateSnapshot;
  onClose: () => void;
  onPostpone: () => void;
  onStartDownload: () => void;
  onPauseDownload: () => void;
  onResumeDownload: () => void;
  onCancelDownload: () => void;
  onSwitchToFullInstaller: () => void;
  onInstallNow: () => void;
  onOpenReleasePage: (url?: string) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '—';
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return 'Calculating…';
  if (seconds < 60) return `${seconds}s remaining`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s remaining`;
}

function strategyLabel(plan: UpdateStateSnapshot['updatePlan']): { label: string; kind: 'delta' | 'full' } {
  if (!plan || plan.mode === 'full-installer') {
    return { label: 'FULL INSTALLER', kind: 'full' };
  }
  if (plan.mode === 'delta-direct') {
    return { label: 'DELTA PATCH', kind: 'delta' };
  }
  if (plan.mode === 'delta-chain') {
    const hops = Math.max(1, plan.steps.length);
    return { label: `CHAINED DELTA (${hops} HOPS)`, kind: 'delta' };
  }
  return { label: 'MODULAR FILE SYNC', kind: 'delta' };
}

function patchPhaseLabel(phase: NonNullable<UpdateStateSnapshot['patchProgress']>['phase']): string {
  switch (phase) {
    case 'verifying-patches':
      return 'Verifying patch checksums…';
    case 'applying-patches':
      return 'Applying binary delta patches to staging copy…';
    case 'verifying-output':
      return 'Verifying patched files against release manifest…';
    case 'backing-up':
      return 'Backing up replaced files…';
    case 'committing':
      return 'Committing verified files…';
    case 'rolling-back':
      return 'Rolling back safely…';
    default:
      return 'Downloading update…';
  }
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  updateState,
  onClose,
  onPostpone,
  onStartDownload,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onSwitchToFullInstaller,
  onInstallNow,
  onOpenReleasePage,
}) => {
  const release = updateState.latestRelease;
  const notes = useMemo(() => parseReleaseNotesBlocks(release?.body ?? ''), [release?.body]);

  if (!open || !release) return null;

  const plan = updateState.updatePlan;
  const isDelta = Boolean(plan && plan.mode !== 'full-installer');
  const strategy = strategyLabel(plan);
  const progress = updateState.progress;
  const patchProgress = updateState.patchProgress;
  const verification = updateState.verification;
  const isDownloading = updateState.status === 'downloading';
  const isPaused = updateState.status === 'paused';
  const isVerifying = updateState.status === 'verifying';
  const isPatching = updateState.status === 'patching';
  const isReady = updateState.status === 'ready-to-install';
  const isInstalling = updateState.status === 'installing';
  const isError = updateState.status === 'error';

  const publishedDate = release.publishedAt
    ? new Date(release.publishedAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : '';

  const actualDownloadBytes = plan ? plan.downloadBytes : release.installerAsset.size;
  const fullDownloadBytes = plan ? plan.fullDownloadBytes : release.installerAsset.size;
  const savedPercent = plan ? plan.savedPercent : 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="update-modal-title">
      <div className="update-modal">
        <div className="update-modal-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="update-eyebrow">Official GitHub Release Update</div>
              <span className={`strategy-badge ${strategy.kind}`}>{strategy.label}</span>
            </div>
            <h2 id="update-modal-title" className="update-modal-title">
              {release.name || `Realistic Engine Simulator v${release.version}`}
            </h2>
          </div>
          {!isInstalling && (
            <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close update window">
              ×
            </button>
          )}
        </div>

        {/* Version Transition Strip */}
        <div className="version-compare-strip">
          <div className="version-pill current">
            <span>Installed</span>
            <strong className="tabular">v{updateState.currentVersion}</strong>
          </div>
          <span className="version-arrow" aria-hidden="true">→</span>
          <div className="version-pill target">
            <span>New Version</span>
            <strong className="tabular">v{release.version}</strong>
          </div>
          <div className="version-meta">
            <div>{isDelta && plan?.steps[0] ? plan.steps[0].assetName : release.installerAsset.name}</div>
            <div className="tabular">
              {formatBytes(actualDownloadBytes)}
              {publishedDate ? ` · ${publishedDate}` : ''}
            </div>
          </div>
        </div>

        {/* Differential Update Statistics (Req H) */}
        {plan && (
          <div className="delta-stats-panel" id="delta-stats-panel">
            <div className="delta-stats-grid">
              <div className="delta-stat-card">
                <div className="delta-stat-label">Full Update</div>
                <div className="delta-stat-value tabular">{formatBytes(fullDownloadBytes)}</div>
              </div>
              <div className="delta-stat-card">
                <div className="delta-stat-label">Actual Download</div>
                <div className="delta-stat-value tabular accent">{formatBytes(actualDownloadBytes)}</div>
              </div>
              <div className={`delta-stat-card ${isDelta ? 'highlight' : ''}`}>
                <div className="delta-stat-label">Data Saved</div>
                <div className="delta-stat-value tabular">
                  {isDelta ? `${savedPercent.toFixed(1)}%` : '0.0%'}
                </div>
              </div>
            </div>

            {isDelta && (
              <div className="delta-meta-row tabular">
                <span>
                  {plan.changedFiles} patched · {plan.addedFiles} added · {plan.deletedFiles} removed · {plan.unchangedFiles} unchanged skipped
                </span>
                {plan.mode === 'delta-chain' && plan.versionChain.length > 2 && (
                  <span className="delta-chain">
                    Path: {plan.versionChain.map((v) => `v${v}`).join(' → ')}
                  </span>
                )}
              </div>
            )}

            {isDelta && plan.changedModules.length > 0 && (
              <div className="delta-module-chips">
                {plan.changedModules.map((mod) => (
                  <span key={mod} className="delta-chip">
                    {mod}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Full Installer Fallback Notice (Req G) */}
        {plan && plan.mode === 'full-installer' && plan.fallbackReason && (
          <div className="fallback-notice-box" role="note">
            <strong>Full installer required:</strong> {plan.fallbackReason}
          </div>
        )}

        {/* What's New / Changelog */}
        <div className="changelog-section">
          <div className="changelog-title">What&apos;s New / Changelog</div>
          <div className="changelog-body">
            {notes.map((block, i) => {
              if (block.type === 'heading') {
                return (
                  <h4 key={i} className="changelog-heading">
                    {block.text}
                  </h4>
                );
              }
              if (block.type === 'bullet') {
                return (
                  <div key={i} className="changelog-bullet">
                    <span className="dot">•</span>
                    <span>{block.text}</span>
                  </div>
                );
              }
              return (
                <p key={i} className="changelog-paragraph">
                  {block.text}
                </p>
              );
            })}
          </div>
        </div>

        {/* Download Progress */}
        {(isDownloading || isPaused || isVerifying || isPatching || isReady) && progress && (
          <div className="download-progress-card">
            <div className="progress-top-line">
              <span className="progress-label">
                {isDownloading
                  ? isDelta
                    ? 'Downloading differential patch package…'
                    : 'Downloading verified full installer…'
                  : isPaused
                    ? 'Download paused (resumable)'
                    : isVerifying
                      ? 'Verifying SHA-256 checksums…'
                      : isPatching
                        ? 'Staging & verifying patched modules…'
                        : 'Ready to install safely'}
              </span>
              <span className="progress-pct tabular">{progress.percent.toFixed(1)}%</span>
            </div>

            <div className="progress-track">
              <div
                className={`progress-fill ${isReady ? 'ok' : isPaused ? 'paused' : ''}`}
                style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
              />
            </div>

            <div className="progress-stats tabular">
              <span>
                {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes || actualDownloadBytes)}
              </span>
              <span>{isDownloading ? formatSpeed(progress.bytesPerSecond) : isReady ? 'Verified' : '—'}</span>
              <span>{isDownloading ? formatEta(progress.etaSeconds) : ''}</span>
            </div>
          </div>
        )}

        {/* Patch Staging & Verification Progress */}
        {(isPatching || (isVerifying && patchProgress) || (isReady && patchProgress && isDelta)) && patchProgress && (
          <div className="download-progress-card" id="patch-progress-card">
            <div className="progress-top-line">
              <span className="progress-label">{patchPhaseLabel(patchProgress.phase)}</span>
              <span className="progress-pct tabular">
                {patchProgress.completedFiles} / {patchProgress.totalFiles}
              </span>
            </div>
            <div className="progress-track">
              <div
                className={`progress-fill ${isReady ? 'ok' : ''}`}
                style={{ width: `${Math.max(3, Math.min(100, patchProgress.percent))}%` }}
              />
            </div>
            <div className="progress-stats">
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {patchProgress.message || patchProgress.currentFile}
              </span>
            </div>
          </div>
        )}

        {/* Security Verification Checklist */}
        <div className="security-check-panel">
          <div className="security-check-row ok">
            <span className="sec-icon">✓</span>
            <span>Official HTTPS source: github.com/{updateState.repository}</span>
          </div>
          <div className={`security-check-row ${verification?.checksumVerified ? 'ok' : isError && verification && !verification.checksumVerified ? 'fail' : ''}`}>
            <span className="sec-icon">
              {verification?.checksumVerified ? '✓' : isError && verification && !verification.checksumVerified ? '✕' : '•'}
            </span>
            <span>
              {verification?.checksumVerified
                ? isDelta
                  ? 'Manifest, patch archive, and patched output files verified via SHA-256'
                  : `SHA-256 verified (${verification.actualSha256.slice(0, 16)}…)`
                : isDelta
                  ? 'Manifest, binary delta patches, and resulting files are verified via SHA-256 before apply'
                  : 'SHA-256 checksum will be verified against SHA256SUMS.txt before install'}
            </span>
          </div>
          <div className={`security-check-row ${verification?.passed || isDelta ? 'ok' : verification && !verification.passed ? 'fail' : ''}`}>
            <span className="sec-icon">
              {verification?.passed || isDelta ? '✓' : verification && !verification.passed ? '✕' : '•'}
            </span>
            <span>
              {isDelta
                ? 'Transactional backup & automatic rollback active (user settings and presets untouched)'
                : verification
                  ? verification.signatureMessage
                  : 'Windows Authenticode digital signature check runs automatically when downloaded'}
            </span>
          </div>
        </div>

        {/* Installation Progress Stage */}
        {isInstalling && (
          <div className="download-progress-card">
            <div className="progress-top-line">
              <span className="progress-label">{updateState.installStage || 'Installing update…'}</span>
              <span className="led-pill ok">
                <span className="led-dot" />
                UPDATING
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill ok indeterminate" style={{ width: '100%' }} />
            </div>
            <div className="progress-stats">
              <span>User settings and presets are safely preserved.</span>
            </div>
          </div>
        )}

        {isError && updateState.errorMessage && (
          <div className="notice-banner" role="alert">
            {updateState.errorMessage}
          </div>
        )}

        {/* Footer Action Bar */}
        <div className="update-modal-footer">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isInstalling && (
              <button type="button" className="btn-small" onClick={() => onOpenReleasePage(release.htmlUrl)}>
                View on GitHub
              </button>
            )}
            {release.portableAsset && !updateState.isDesktop && (
              <button
                type="button"
                className="btn-small"
                onClick={() => onOpenReleasePage(release.portableAsset!.browserDownloadUrl)}
              >
                Portable EXE
              </button>
            )}
            {isError && updateState.canFallbackToFullInstaller && (
              <button
                id="btn-switch-full-installer"
                type="button"
                className="btn-small"
                onClick={onSwitchToFullInstaller}
              >
                Switch to Full Installer ({formatBytes(fullDownloadBytes)})
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {isDownloading && (
              <>
                <button id="btn-update-pause" type="button" className="btn-small" onClick={onPauseDownload}>
                  Pause
                </button>
                <button id="btn-update-cancel" type="button" className="btn-small danger" onClick={onCancelDownload}>
                  Cancel
                </button>
              </>
            )}

            {isPaused && (
              <>
                <button id="btn-update-cancel" type="button" className="btn-small danger" onClick={onCancelDownload}>
                  Cancel
                </button>
                <button id="btn-update-resume" type="button" className="btn-small primary" onClick={onResumeDownload}>
                  Resume Download
                </button>
              </>
            )}

            {isReady && (
              <>
                <button id="btn-update-postpone" type="button" className="btn-small" onClick={onPostpone}>
                  Install Later
                </button>
                <button id="btn-update-install" type="button" className="btn-small primary" onClick={onInstallNow}>
                  {isDelta ? 'Apply Patch & Restart' : 'Install & Restart'}
                </button>
              </>
            )}

            {(updateState.status === 'available' || isError) && (
              <>
                <button id="btn-update-postpone" type="button" className="btn-small" onClick={onPostpone}>
                  Remind Me Later
                </button>
                <button id="btn-update-now" type="button" className="btn-small primary" onClick={onStartDownload}>
                  {isError
                    ? 'Retry Update'
                    : isDelta
                      ? `Update Now (${formatBytes(actualDownloadBytes)})`
                      : updateState.isDesktop
                        ? `Download Full Update (${formatBytes(fullDownloadBytes)})`
                        : 'Download Windows Installer'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
