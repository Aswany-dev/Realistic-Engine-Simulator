param(
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [Parameter(Mandatory = $true)][string]$InstallerPath,
  [Parameter(Mandatory = $true)][string]$Mode,
  [Parameter(Mandatory = $true)][string]$TargetExePath,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [Parameter(Mandatory = $true)][string]$FromVersion,
  [Parameter(Mandatory = $true)][string]$ToVersion
)

$ErrorActionPreference = 'Stop'

function Write-Result([string]$Status, [string]$Message) {
  $dir = Split-Path -Parent $ResultPath
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $payload = @{
    status      = $Status
    fromVersion = $FromVersion
    toVersion   = $ToVersion
    message     = $Message
    completedAt = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json -Compress
  Set-Content -LiteralPath $ResultPath -Value $payload -Encoding UTF8
}

try {
  # Wait up to 30 seconds for the main app process to exit and release file locks
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    $proc = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if (-not $proc) { break }
    Start-Sleep -Milliseconds 300
  }

  if (-not (Test-Path -LiteralPath $InstallerPath)) {
    throw "Update package not found: $InstallerPath"
  }

  if ($Mode -eq 'portable') {
    $backupPath = "$TargetExePath.bak"
    if (Test-Path -LiteralPath $backupPath) {
      Remove-Item -LiteralPath $backupPath -Force
    }
    if (Test-Path -LiteralPath $TargetExePath) {
      Move-Item -LiteralPath $TargetExePath -Destination $backupPath -Force
    }
    try {
      Copy-Item -LiteralPath $InstallerPath -Destination $TargetExePath -Force
      Remove-Item -LiteralPath $backupPath -Force -ErrorAction SilentlyContinue
    } catch {
      if (Test-Path -LiteralPath $backupPath) {
        Move-Item -LiteralPath $backupPath -Destination $TargetExePath -Force
      }
      throw $_
    }
    Remove-Item -LiteralPath $InstallerPath -Force -ErrorAction SilentlyContinue
    Write-Result 'success' "Updated portable executable from v$FromVersion to v$ToVersion."
    Start-Process -FilePath $TargetExePath
  } else {
    # Silent NSIS upgrade preserves %APPDATA% settings & presets
    $proc = Start-Process -FilePath $InstallerPath -ArgumentList '/S' -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      throw "Installer exited with code $($proc.ExitCode)."
    }
    Remove-Item -LiteralPath $InstallerPath -Force -ErrorAction SilentlyContinue
    Write-Result 'success' "Successfully updated Realistic Engine Simulator from v$FromVersion to v$ToVersion."
    if (Test-Path -LiteralPath $TargetExePath) {
      Start-Process -FilePath $TargetExePath
    }
  }
} catch {
  Write-Result 'failed' "Update installation failed: $($_.Exception.Message)"
  if (Test-Path -LiteralPath $TargetExePath) {
    Start-Process -FilePath $TargetExePath
  }
  exit 1
}
