# Install lightweight agy-pet plugin manifest into ~/.gemini/config/plugins/agy-pet
# so Antigravity discovers it cleanly, while keeping heavy runtime binaries (Electron,
# node_modules, caches, pet assets) inside this repository directory.
$ErrorActionPreference = "Stop"

$repoRoot = $PSScriptRoot
$sourcePlugin = Join-Path $repoRoot "plugin"
$targetRoot = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$targetPlugin = Join-Path $targetRoot "agy-pet"

if (-not (Test-Path $sourcePlugin)) {
  throw "Plugin source not found: $sourcePlugin"
}

New-Item -ItemType Directory -Force -Path $targetRoot | Out-Null

if (Test-Path $targetPlugin) {
  $item = Get-Item $targetPlugin -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    cmd /c rmdir "$targetPlugin" | Out-Null
  }
}

New-Item -ItemType Directory -Force -Path $targetPlugin | Out-Null
Copy-Item -Path (Join-Path $sourcePlugin "*") -Destination $targetPlugin -Recurse -Force

# Stamp the resolved repository root into the installed mcp_config.json so the MCP server
# locates overlay/node_modules and data/ regardless of where the user cloned this repo.
$installedMcpCfg = Join-Path $targetPlugin "mcp_config.json"
$mcpObj = @{
  mcpServers = @{
    pet = @{
      command = "node"
      args = @('${PLUGIN_ROOT}/mcp/server.mjs')
      env = @{
        AGY_PET_ROOT = $repoRoot
      }
    }
  }
}
$mcpJson = $mcpObj | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($installedMcpCfg, $mcpJson, [System.Text.UTF8Encoding]::new($false))

# Stamp runtime-link.json so hooks (emit.mjs) locate data/runtime.json (dynamic port + auth token)
$linkCfg = Join-Path $targetPlugin "runtime-link.json"
$linkObj = @{
  repoRoot = $repoRoot
  dataDir = (Join-Path $repoRoot "data")
}
[System.IO.File]::WriteAllText($linkCfg, ($linkObj | ConvertTo-Json -Compress), [System.Text.UTF8Encoding]::new($false))

Write-Output "Installed Antigravity plugin to: $targetPlugin"
Write-Output "Runtime & data directory linked to: $repoRoot"
