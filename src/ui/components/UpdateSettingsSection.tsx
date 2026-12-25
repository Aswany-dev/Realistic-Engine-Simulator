import React from 'react';
import type { UpdateStateSnapshot } from '../../shared/updateTypes';

interface UpdateSettingsSectionProps {
  updateState: UpdateStateSnapshot;
  onCheckForUpdates: () => void;
  onOpenUpdateModal: () => void;
  onToggleAutoCheck: (enabled: boolean) => void;
  onOpenReleasesPage: (url?: string) => void;
}

function statusBadge(status: UpdateStateSnapshot['status']): { label: string; className: string } {
  switch (status) {
    case 'checking':
      return { label: 'Checking…', className: 'led-pill info' };
    case 'available':
      return { label: 'Update Available', className: 'led-pill warn' };
    case 'downloading':
      return { label: 'Downloading', className: 'led-pill info' };
    case 'paused':
      return { label: 'Paused', className: 'led-pill warn' };
    case 'verifying':
      return { label: 'Verifying Security', className: 'led-pill info' };
    case 'patching':
      return { label: 'Applying Delta Patch', className: 'led-pill info' };
    case 'ready-to-install':
      return { label: 'Ready to Install', className: 'led-pill ok' };
    case 'installing':
      return { label: 'Installing…', className: 'led-pill warn' };
    case 'up-to-date':
      return { label: 'Up to Date', className: 'led-pill ok' };
    case 'no-releases':
      return { label: 'No Releases Yet', className: 'led-pill' };
    case 'error':
      return { label: 'Check Failed', className: 'led-pill alert' };
    default:
      return { label: 'Not Checked Yet', className: 'led-pill' };
  }
}

function packagingModeLabel(mode: UpdateStateSnapshot['packagingMode']): string {
  switch (mode) {
    case 'modular':
      return 'Modular Delta-Ready';
    case 'portable':
      return 'Windows Portable';
    case 'legacy-asar':
      return 'Legacy Packaging';
    default:
      return 'Web Preview';
  }
}

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const UpdateSettingsSection: React.FC<UpdateSettingsSectionProps> = ({
  updateState,
  onCheckForUpdates,
  onOpenUpdateModal,
  onToggleAutoCheck,
  onOpenReleasesPage,
}) => {
  const badge = statusBadge(updateState.status);
  const lastCheckLabel = updateState.lastCheckedAt
    ? new Date(updateState.lastCheckedAt).toLocaleString()
    : 'Never';
  const latestVersionLabel = updateState.latestRelease
    ? `v${updateState.latestRelease.version}`
    : '—';

  const plan = updateState.updatePlan;
  const isDelta = Boolean(plan && plan.mode !== 'full-installer');

  const hasActionableUpdate =
    updateState.status === 'available' ||
    updateState.status === 'downloading' ||
    updateState.status === 'paused' ||
    updateState.status === 'verifying' ||
    updateState.status === 'patching' ||
    updateState.status === 'ready-to-install' ||
    updateState.status === 'installing';

  return (
    <section className="panel" id="software-updates-section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 className="panel-title" style={{ fontSize: 16, color: 'var(--text-primary)' }}>
            Software Updates
          </h3>
          <span className={badge.className}>
            <span className="led-dot" />
            {badge.label}
          </span>
          <span className="mini-badge">{packagingModeLabel(updateState.packagingMode)}</span>
          {isDelta && plan && (
            <span className="strategy-badge delta">
              {formatCompactBytes(plan.downloadBytes)} vs {formatCompactBytes(plan.fullDownloadBytes)} · Saves {plan.savedPercent.toFixed(1)}%
            </span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            id="btn-check-updates"
            type="button"
            className="btn-small primary"
            disabled={updateState.status === 'checking' || updateState.status === 'installing'}
            onClick={onCheckForUpdates}
          >
            {updateState.status === 'checking' ? 'Checking…' : 'Check for Updates'}
          </button>
          {hasActionableUpdate && (
            <button
              id="btn-open-update-window"
              type="button"
              className="btn-small"
              onClick={onOpenUpdateModal}
            >
              {updateState.status === 'ready-to-install' ? 'Install Update' : 'View Update'}
            </button>
          )}
          <button
            id="btn-open-releases-page"
            type="button"
            className="btn-small"
            onClick={() => onOpenReleasesPage(updateState.latestRelease?.htmlUrl ?? updateState.releasesPageUrl)}
          >
            GitHub Releases
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 10,
        }}
      >
        <div className="diag-item">
          <div className="k">Current Installed Version</div>
          <div className="v tabular" id="update-current-version">
            v{updateState.currentVersion}
          </div>
        </div>
        <div className="diag-item">
          <div className="k">Latest Available Version</div>
          <div className="v tabular" id="update-latest-version">
            {latestVersionLabel}
          </div>
        </div>
        <div className="diag-item">
          <div className="k">Last Update Check</div>
          <div className="v" style={{ fontSize: 12.5 }}>
            {lastCheckLabel}
          </div>
        </div>
        <div className="diag-item">
          <div className="k">Official Update Source</div>
          <div className="v" style={{ fontSize: 12, color: 'var(--accent-cyan)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {updateState.repository}
          </div>
        </div>
      </div>

      <div className="toggle-line">
        <div>
          <div style={{ fontWeight: 600 }}>Automatic update check on startup</div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Checks GitHub Releases over HTTPS on launch. Updates are never installed without your consent.
          </div>
        </div>
        <button
          id="btn-toggle-auto-update"
          type="button"
          className={`toggle-switch ${updateState.autoCheckOnStartup ? 'on' : ''}`}
          onClick={() => onToggleAutoCheck(!updateState.autoCheckOnStartup)}
        >
          {updateState.autoCheckOnStartup ? 'ON' : 'OFF'}
        </button>
      </div>

      {updateState.errorMessage && (
        <div className="notice-banner" role="alert">
          {updateState.errorMessage}
        </div>
      )}

      {updateState.status === 'no-releases' && (
        <div className="update-info-box">
          No published Windows release is live yet on GitHub Releases. Once the release workflow finishes publishing a version tag, new versions will appear here automatically.
        </div>
      )}

      {updateState.status === 'up-to-date' && (
        <div className="update-info-box ok">
          You are running the latest version (v{updateState.currentVersion}). User settings, engine configurations, and saved presets are preserved during every upgrade.
        </div>
      )}

      {!updateState.isDesktop && (
        <div className="update-info-box">
          Running in browser preview mode: automatic silent in-place installation activates inside the standalone Windows desktop app (Setup .exe or Portable .exe).
        </div>
      )}
    </section>
  );
};
