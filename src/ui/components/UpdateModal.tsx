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

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  updateState,
  onClose,
  onPostpone,
  onStartDownload,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onInstallNow,
  onOpenReleasePage,
}) => {
  const release = updateState.latestRelease;
  const notes = useMemo(() => parseReleaseNotesBlocks(release?.body ?? ''), [release?.body]);

  if (!open || !release) return null;

  const progress = updateState.progress;
  const verification = updateState.verification;
  const isDownloading = updateState.status === 'downloading';
  const isPaused = updateState.status === 'paused';
  const isVerifying = updateState.status === 'verifying';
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

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="update-modal-title">
      <div className="update-modal">
        <div className="update-modal-header">
          <div>
            <div className="update-eyebrow">Official GitHub Release Update</div>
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
            <div>{release.installerAsset.name}</div>
            <div className="tabular">
              {formatBytes(release.installerAsset.size)}
              {publishedDate ? ` · ${publishedDate}` : ''}
            </div>
          </div>
        </div>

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
        {(isDownloading || isPaused || isVerifying || isReady) && progress && (
          <div className="download-progress-card">
            <div className="progress-top-line">
              <span className="progress-label">
                {isDownloading
                  ? 'Downloading verified installer…'
                  : isPaused
                    ? 'Download paused (resumable)'
                    : isVerifying
                      ? 'Verifying SHA-256 checksum & signature…'
                      : 'Download complete & verified'}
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
                {formatBytes(progress.downloadedBytes)} / {formatBytes(progress.totalBytes || release.installerAsset.size)}
              </span>
              <span>{isDownloading ? formatSpeed(progress.bytesPerSecond) : isReady ? 'Verified' : '—'}</span>
              <span>{isDownloading ? formatEta(progress.etaSeconds) : ''}</span>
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
                ? `SHA-256 verified (${verification.actualSha256.slice(0, 16)}…)`
                : 'SHA-256 checksum will be verified against SHA256SUMS.txt before install'}
            </span>
          </div>
          <div className={`security-check-row ${verification?.authenticodeStatus === 'Valid' ? 'ok' : verification && !verification.passed ? 'fail' : ''}`}>
            <span className="sec-icon">
              {verification?.authenticodeStatus === 'Valid' ? '✓' : verification && !verification.passed ? '✕' : '•'}
            </span>
            <span>
              {verification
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
                  Install &amp; Restart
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
                    ? 'Retry Download'
                    : updateState.isDesktop
                      ? 'Update Now'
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
