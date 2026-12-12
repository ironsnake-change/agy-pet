# One-click setup for Antigravity Desktop Pet (Windows 10/11).
# 1. Installs Node/Electron dependencies using a local .cache directory (keeps OS drive clean).
# 2. Automatically repairs Electron binary if npm's allowScripts policy skipped postinstall.
# 3. Builds the built-in Antigravity MCP App single-file studio bundle.
# 4. Installs the lightweight plugin bundle into ~/.gemini/config/plugins/agy-pet.
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$overlayDir = Join-Path $repoRoot "overlay"
$cacheDir = Join-Path $repoRoot ".cache"

$env:npm_config_cache = Join-Path $cacheDir "npm"
$env:ELECTRON_CACHE = Join-Path $cacheDir "electron"
$env:TEMP = Join-Path $cacheDir "tmp"
$env:TMP = Join-Path $cacheDir "tmp"

New-Item -ItemType Directory -Force -Path $env:npm_config_cache, $env:ELECTRON_CACHE, $env:TEMP, (Join-Path $repoRoot "data\pets") | Out-Null

Write-Output "[1/4] Installing overlay dependencies in $overlayDir ..."
Push-Location $overlayDir
try {
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }

  # Handle npm >=11 allowScripts skipping Electron postinstall
  $electronExe = Join-Path $overlayDir "node_modules\electron\dist\electron.exe"
  if (-not (Test-Path $electronExe)) {
    Write-Output "[2/4] Electron binary missing (postinstall skipped by npm) - downloading Electron binary..."
    node .\node_modules\electron\install.js
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $electronExe)) {
      throw "Failed to install Electron binary at $electronExe"
    }
  } else {
    Write-Output "[2/4] Electron binary verified: $electronExe"
  }
} finally {
  Pop-Location
}

Write-Output "[3/4] Building Antigravity built-in MCP App bundle..."
node (Join-Path $repoRoot "plugin\mcp\build-app.mjs")
if ($LASTEXITCODE -ne 0) { throw "Failed to build MCP App studio.html" }

Write-Output "[4/4] Installing plugin into Antigravity..."
& powershell -ExecutionPolicy Bypass -File (Join-Path $repoRoot "install-plugin.ps1")
if ($LASTEXITCODE -ne 0) { throw "install-plugin.ps1 failed" }

Write-Output ""
Write-Output "Setup complete! Enable 'agy-pet' in Antigravity Customizations and open 'Pet' from the sidebar."
