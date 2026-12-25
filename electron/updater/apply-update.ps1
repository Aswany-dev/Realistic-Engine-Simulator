param(
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [Parameter(Mandatory = $true)][string]$Mode,
  [Parameter(Mandatory = $true)][string]$TargetExePath,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [Parameter(Mandatory = $true)][string]$FromVersion,
  [Parameter(Mandatory = $true)][string]$ToVersion,
  [string]$InstallerPath = '',
  [string]$TransactionPath = ''
)

$ErrorActionPreference = 'Stop'

function Write-Result {
  param(
    [string]$Status,
    [string]$Message,
    [string]$UpdateMode = $Mode,
    [bool]$RolledBack = $false,
    [long]$DownloadedBytes = 0,
    [long]$FullSizeBytes = 0,
    [double]$SavedPercent = 0
  )
  $dir = Split-Path -Parent $ResultPath
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $payload = @{
    status          = $Status
    mode            = $UpdateMode
    fromVersion     = $FromVersion
    toVersion       = $ToVersion
    message         = $Message
    rolledBack      = $RolledBack
    downloadedBytes = $DownloadedBytes
    fullSizeBytes   = $FullSizeBytes
    savedPercent    = $SavedPercent
    completedAt     = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json -Compress
  Set-Content -LiteralPath $ResultPath -Value $payload -Encoding UTF8
}

function Test-SafeRelativePath([string]$RelPath) {
  if ([string]::IsNullOrWhiteSpace($RelPath)) { return $false }
  if ($RelPath -match '[\x00-\x1f]') { return $false }
  if ($RelPath.StartsWith('\') -or $RelPath.StartsWith('/') -or $RelPath -match '^[a-zA-Z]:') { return $false }
  $parts = $RelPath -split '[/\\]'
  foreach ($part in $parts) {
    if ($part -eq '' -or $part -eq '.' -or $part -eq '..' -or $part.Contains(':')) { return $false }
  }
  return $true
}

function Copy-FileWithRetry([string]$Source, [string]$Dest) {
  $destDir = Split-Path -Parent $Dest
  if (-not (Test-Path -LiteralPath $destDir)) {
    New-Item -ItemType Directory -Force -Path $destDir | Out-Null
  }
  $lastErr = $null
  for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
      Copy-Item -LiteralPath $Source -Destination $Dest -Force
      return
    } catch {
      $lastErr = $_
      Start-Sleep -Milliseconds 250
    }
  }
  throw $lastErr
}

function Wait-ForAppExit {
  $deadline = (Get-Date).AddSeconds(30)
  $targetFull = ''
  if ($TargetExePath) {
    try { $targetFull = [System.IO.Path]::GetFullPath($TargetExePath) } catch { $targetFull = $TargetExePath }
  }
  while ((Get-Date) -lt $deadline) {
    $parentAlive = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    $samePathAlive = $false
    if ($targetFull) {
      $all = Get-Process -ErrorAction SilentlyContinue
      foreach ($p in $all) {
        try {
          if ($p.Path -and [System.IO.Path]::GetFullPath($p.Path) -ieq $targetFull) {
            $samePathAlive = $true
            break
          }
        } catch {
          # Ignore inaccessible system processes
        }
      }
    }
    if (-not $parentAlive -and -not $samePathAlive) { break }
    Start-Sleep -Milliseconds 300
  }
}

$tx = $null
try {
  Wait-ForAppExit

  if ($Mode -eq 'delta') {
    if (-not $TransactionPath -or -not (Test-Path -LiteralPath $TransactionPath)) {
      throw "Delta transaction plan not found: $TransactionPath"
    }

    $tx = Get-Content -LiteralPath $TransactionPath -Raw | ConvertFrom-Json
    $installDir = [string]$tx.installDir
    $stagingRoot = [string]$tx.stagingRoot
    $stagedDir = Join-Path $stagingRoot 'staged'
    $backupDir = [string]$tx.backupDir

    if (-not (Test-Path -LiteralPath $installDir)) {
      throw "Installation directory not found: $installDir"
    }
    if (-not (Test-Path -LiteralPath $stagedDir)) {
      throw "Staged delta directory not found: $stagedDir"
    }

    # Pre-verify SHA-256 of every staged file before modifying the installation
    foreach ($file in $tx.replaceFiles) {
      $rel = [string]$file.relativePath
      if (-not (Test-SafeRelativePath $rel)) {
        throw "Unsafe relative path in transaction: $rel"
      }
      $stagedPath = Join-Path $stagedDir ($rel -replace '/', '\')
      if (-not (Test-Path -LiteralPath $stagedPath)) {
        throw "Missing staged file: $rel"
      }
      $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $stagedPath).Hash.ToLower()
      if ($actual -ne ([string]$file.expectedSha256).ToLower()) {
        throw "Pre-commit hash mismatch for staged file: $rel"
      }
    }
    foreach ($delRel in $tx.deleteFiles) {
      if (-not (Test-SafeRelativePath ([string]$delRel))) {
        throw "Unsafe delete path in transaction: $delRel"
      }
    }

    # Step 5: Back up files that will be replaced or deleted
    if (Test-Path -LiteralPath $backupDir) {
      Remove-Item -LiteralPath $backupDir -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

    $backedUp = New-Object System.Collections.Generic.List[string]
    $newlyAdded = New-Object System.Collections.Generic.List[string]
    $backupSet = New-Object System.Collections.Generic.HashSet[string]

    foreach ($file in $tx.replaceFiles) {
      $null = $backupSet.Add([string]$file.relativePath)
    }
    foreach ($delRel in $tx.deleteFiles) {
      $null = $backupSet.Add([string]$delRel)
    }

    foreach ($rel in $backupSet) {
      $winRel = $rel -replace '/', '\'
      $destPath = Join-Path $installDir $winRel
      if (Test-Path -LiteralPath $destPath) {
        $bakPath = Join-Path $backupDir $winRel
        Copy-FileWithRetry $destPath $bakPath
        $backedUp.Add($rel)
      } else {
        $isReplace = $false
        foreach ($file in $tx.replaceFiles) {
          if ([string]$file.relativePath -eq $rel) { $isReplace = $true; break }
        }
        if ($isReplace) { $newlyAdded.Add($rel) }
      }
    }

    # Step 6 & 8: Transactional commit with automatic rollback on ANY failure
    try {
      foreach ($file in $tx.replaceFiles) {
        $rel = [string]$file.relativePath
        $winRel = $rel -replace '/', '\'
        $stagedPath = Join-Path $stagedDir $winRel
        $destPath = Join-Path $installDir $winRel
        Copy-FileWithRetry $stagedPath $destPath

        $writtenHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $destPath).Hash.ToLower()
        if ($writtenHash -ne ([string]$file.expectedSha256).ToLower()) {
          throw "Post-write SHA-256 verification failed for $rel"
        }
      }

      foreach ($delRel in $tx.deleteFiles) {
        $winRel = ([string]$delRel) -replace '/', '\'
        $destPath = Join-Path $installDir $winRel
        if (Test-Path -LiteralPath $destPath) {
          Remove-Item -LiteralPath $destPath -Force
        }
      }
    } catch {
      # Automatic rollback to backed-up files
      foreach ($rel in $backedUp) {
        $winRel = $rel -replace '/', '\'
        $bakPath = Join-Path $backupDir $winRel
        $destPath = Join-Path $installDir $winRel
        if (Test-Path -LiteralPath $bakPath) {
          try { Copy-FileWithRetry $bakPath $destPath } catch {}
        }
      }
      foreach ($rel in $newlyAdded) {
        $winRel = $rel -replace '/', '\'
        $destPath = Join-Path $installDir $winRel
        Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue
      }
      Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
      $savedPct = [double]$tx.savedPercent
      Write-Result -Status 'failed' -Message "Delta update failed and was automatically rolled back: $($_.Exception.Message)" -UpdateMode 'delta' -RolledBack $true -DownloadedBytes ([long]$tx.downloadedBytes) -FullSizeBytes ([long]$tx.fullSizeBytes) -SavedPercent $savedPct
      if (Test-Path -LiteralPath $TargetExePath) {
        Start-Process -FilePath $TargetExePath
      }
      exit 1
    }

    # Cleanup staging & backup on clean commit
    Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $stagingRoot -Recurse -Force -ErrorAction SilentlyContinue

    $dlMb = ([double]$tx.downloadedBytes / 1048576).ToString('0.00')
    $savedPct = [double]$tx.savedPercent
    Write-Result -Status 'success' -Message "Delta update applied v$FromVersion -> v$ToVersion (downloaded $dlMb MB, saved $savedPct%)." -UpdateMode 'delta' -RolledBack $false -DownloadedBytes ([long]$tx.downloadedBytes) -FullSizeBytes ([long]$tx.fullSizeBytes) -SavedPercent $savedPct
    if (Test-Path -LiteralPath $TargetExePath) {
      Start-Process -FilePath $TargetExePath
    }
    exit 0
  }

  if (-not $InstallerPath -or -not (Test-Path -LiteralPath $InstallerPath)) {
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
    Write-Result -Status 'success' -Message "Updated portable executable from v$FromVersion to v$ToVersion." -UpdateMode 'portable'
    Start-Process -FilePath $TargetExePath
  } else {
    # Silent NSIS upgrade preserves %APPDATA% settings & presets
    $proc = Start-Process -FilePath $InstallerPath -ArgumentList '/S' -Wait -PassThru
    if ($proc.ExitCode -ne 0) {
      throw "Installer exited with code $($proc.ExitCode)."
    }
    Remove-Item -LiteralPath $InstallerPath -Force -ErrorAction SilentlyContinue
    Write-Result -Status 'success' -Message "Successfully updated Realistic Engine Simulator from v$FromVersion to v$ToVersion." -UpdateMode 'nsis'
    if (Test-Path -LiteralPath $TargetExePath) {
      Start-Process -FilePath $TargetExePath
    }
  }
} catch {
  $rb = ($Mode -eq 'delta')
  Write-Result -Status 'failed' -Message "Update installation failed: $($_.Exception.Message)" -UpdateMode $Mode -RolledBack $rb
  if (Test-Path -LiteralPath $TargetExePath) {
    Start-Process -FilePath $TargetExePath
  }
  exit 1
}
