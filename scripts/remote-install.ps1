# One-line remote installer for Antigravity Desktop Pet (Windows 10/11).
# Usage:
#   irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex
# Custom install directory:
#   $env:AGY_PET_INSTALL_DIR="D:\Apps\agy-pet"; irm https://raw.githubusercontent.com/ironsnake-change/agy-pet/main/scripts/remote-install.ps1 | iex
$ErrorActionPreference = "Stop"

$repo = if ($env:AGY_PET_REPO) { $env:AGY_PET_REPO } else { "ironsnake-change/agy-pet" }
$branch = if ($env:AGY_PET_BRANCH) { $env:AGY_PET_BRANCH } else { "main" }
$installDir = if ($env:AGY_PET_INSTALL_DIR) { $env:AGY_PET_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "agy-pet" }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20+ is required. Install from https://nodejs.org/ and rerun."
}

if (Test-Path (Join-Path $installDir ".git")) {
  Write-Output "Updating existing agy-pet installation in $installDir ..."
  git -C $installDir pull --ff-only
  if ($LASTEXITCODE -ne 0) { throw "git pull failed with exit code $LASTEXITCODE" }
} else {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $installDir) | Out-Null
  if (Get-Command git -ErrorAction SilentlyContinue) {
    Write-Output "Cloning https://github.com/$repo.git into $installDir ..."
    git clone --depth 1 -b $branch "https://github.com/$repo.git" $installDir
    if ($LASTEXITCODE -ne 0) { throw "git clone failed with exit code $LASTEXITCODE" }
  } else {
    Write-Output "Git not found; downloading release archive from GitHub..."
    $zipUrl = "https://github.com/$repo/archive/refs/heads/$branch.zip"
    $tmpZip = Join-Path $env:TEMP "agy-pet-$branch.zip"
    $tmpExtract = Join-Path $env:TEMP "agy-pet-extract-$(Get-Random)"
    Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
    Expand-Archive -Path $tmpZip -DestinationPath $tmpExtract -Force
    $inner = Get-ChildItem $tmpExtract -Directory | Select-Object -First 1
    if (Test-Path $installDir) { Remove-Item -Recurse -Force $installDir }
    Move-Item -Path $inner.FullName -Destination $installDir
    Remove-Item -Force -Recurse $tmpZip, $tmpExtract -ErrorAction SilentlyContinue
  }
}

& powershell -ExecutionPolicy Bypass -File (Join-Path $installDir "scripts\setup.ps1")
if ($LASTEXITCODE -ne 0) { throw "setup.ps1 failed with exit code $LASTEXITCODE" }
