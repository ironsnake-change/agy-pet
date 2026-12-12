# Launch Antigravity Desktop Pet Overlay with all data & temp files kept inside this repo directory
$ErrorActionPreference = "Stop"

$repoRoot = $PSScriptRoot
$overlayDir = Join-Path $repoRoot "overlay"
$dataDir = if ($env:AGY_PET_DATA) { $env:AGY_PET_DATA } else { Join-Path $repoRoot "data" }
$tmpDir = Join-Path $repoRoot ".cache\tmp"

$env:AGY_PET_DATA = $dataDir
$env:AGY_PET_PORT = if ($env:AGY_PET_PORT) { $env:AGY_PET_PORT } else { "47821" }
$env:TEMP = $tmpDir
$env:TMP = $tmpDir

New-Item -ItemType Directory -Force -Path $dataDir, $tmpDir | Out-Null

$electronExe = Join-Path $overlayDir "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electronExe)) {
  throw "Electron binary not found at $electronExe. Run 'npm install' (and 'node node_modules/electron/install.js' if skipped) inside $overlayDir."
}

Start-Process -FilePath $electronExe -ArgumentList $overlayDir -WorkingDirectory $overlayDir
Write-Output "Antigravity Desktop Pet Overlay started (port $env:AGY_PET_PORT, data $env:AGY_PET_DATA)."
