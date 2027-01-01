"use strict";

const { spawn, execFile } = require("node:child_process");
const { createNavigator } = require("./navigation");

/**
 * Persistent lightweight Win32 helper process.
 * Compiles P/Invoke definitions ONCE at startup and communicates over stdin/stdout JSON lines,
 * eliminating repeated powershell.exe + Add-Type spawns (low CPU, avoids EDR false positives).
 */
const conversationUI = require("node:fs").readFileSync(require("node:path").join(__dirname, "conversation-window.ps1"), "utf8").trim();
const PERSISTENT_PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public struct AGY_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public struct AGY_MONITORINFO { public int cbSize; public AGY_RECT rcMonitor; public AGY_RECT rcWork; public uint dwFlags; }
public class AgyWin32Helper {
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
  [DllImport("shlwapi.dll", CharSet=CharSet.Unicode)] static extern int AssocQueryString(uint flags, uint str, string assoc, string extra, StringBuilder output, ref uint size);
  public static string HostExecutable(bool standard) {
    uint size = 2048;
    var output = new StringBuilder((int)size);
    // ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE: include the user's effective handler.
    return AssocQueryString(0x1000, 2, standard ? "antigravity" : "agy-lab", "open", output, ref size) == 0 ? output.ToString() : "";
  }
  public static uint WindowPid(IntPtr hwnd) {
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    return pid;
  }
  public static bool IsAppWindow(IntPtr hwnd) {
    if (!IsWindowVisible(hwnd) || GetWindow(hwnd, 4) != IntPtr.Zero) return false;
    var cls = new StringBuilder(128);
    GetClassName(hwnd, cls, cls.Capacity);
    return cls.ToString() == "Chrome_WidgetWin_1" && GetWindowTextLengthW(hwnd) > 0;
  }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", ExactSpelling=true)] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out AGY_RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref AGY_MONITORINFO lpmi);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
"@

${conversationUI}
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Write-Output '{"ready":true}'

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }

  try {
    $req = $line | ConvertFrom-Json
  } catch {
    continue
  }

  $id = $req.id
  $op = $req.op

  if ($op -eq "fg") {
    $h = [AgyWin32Helper]::GetForegroundWindow()
    if ($h -eq [IntPtr]::Zero) {
      Write-Output (@{ id=$id; isFullscreen=$false; processName=""; title="" } | ConvertTo-Json -Compress)
      continue
    }
    $cls = New-Object System.Text.StringBuilder 128
    [void][AgyWin32Helper]::GetClassName($h, $cls, 128)
    $c = $cls.ToString()
    $ttl = New-Object System.Text.StringBuilder 256
    [void][AgyWin32Helper]::GetWindowText($h, $ttl, 256)
    $title = $ttl.ToString()
    $pidOut = 0
    [void][AgyWin32Helper]::GetWindowThreadProcessId($h, [ref]$pidOut)
    $procName = ""
    try { $procName = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName } catch {}

    $isFs = $false
    if ($c -notin @("Progman","WorkerW","Shell_TrayWnd","Shell_SecondaryTrayWnd")) {
      $r = New-Object AGY_RECT
      if ([AgyWin32Helper]::GetWindowRect($h, [ref]$r)) {
        $m = [AgyWin32Helper]::MonitorFromWindow($h, 2)
        $mi = New-Object AGY_MONITORINFO
        $mi.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($mi)
        if ([AgyWin32Helper]::GetMonitorInfo($m, [ref]$mi)) {
          $mr = $mi.rcMonitor
          if ($r.Left -le $mr.Left -and $r.Top -le $mr.Top -and $r.Right -ge $mr.Right -and $r.Bottom -ge $mr.Bottom) {
            $isFs = $true
          }
        }
      }
    }
    $cid = ""
    if ($req.readConversation -and $procName -in @('Antigravity Lab','AGY Lab','Antigravity')) {
      try { $cid = Active-Conversation ([System.Windows.Automation.AutomationElement]::FromHandle($h)) } catch {}
    }
    Write-Output (@{ id=$id; isFullscreen=$isFs; processName=$procName; title=$title; conversationId=$cid } | ConvertTo-Json -Compress)
  }
  elseif ($op -eq "strip") {
    $h = [IntPtr][long]$req.hwnd
    $GWL_STYLE = -16
    $WS_CAPTION = 0x00C00000L
    $WS_THICKFRAME = 0x00040000L
    $WS_BORDER = 0x00800000L
    $cur = [AgyWin32Helper]::GetWindowLongPtr64($h, $GWL_STYLE).ToInt64()
    $next = $cur -band (-bnot ($WS_CAPTION -bor $WS_THICKFRAME -bor $WS_BORDER))
    if ($next -ne $cur) {
      [void][AgyWin32Helper]::SetWindowLongPtr64($h, $GWL_STYLE, [IntPtr]$next)
    }
    [void][AgyWin32Helper]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, 0, 0, 0x0037)
    Write-Output (@{ id=$id; ok=$true } | ConvertTo-Json -Compress)
  }
  elseif ($op -eq "select") {
    $h = [IntPtr][long]$req.hwnd
    $direct = $false
    if ([AgyWin32Helper]::WindowPid($h) -eq $req.pid -and [AgyWin32Helper]::IsAppWindow($h)) {
      try { $direct = Select-Conversation $h $req.conversationId $req.title } catch {}
    }
    Write-Output (@{ id=$id; direct=($direct -eq $true); focused=([AgyWin32Helper]::GetForegroundWindow() -eq $h) } | ConvertTo-Json -Compress)
  }
  elseif ($op -eq "windows") {
    $script:apps = @{}
    $names = if ($req.standard) { 'Antigravity' } else { 'Antigravity Lab','AGY Lab' }
    foreach ($app in (Get-Process -Name $names -ErrorAction SilentlyContinue)) {
      $script:apps[$app.Id] = $app.Path
    }
    $script:windows = New-Object System.Collections.ArrayList
    $cb = [AgyWin32Helper+EnumWindowsProc]{
      param($hWnd, $lParam)
      $owner = [int][AgyWin32Helper]::WindowPid($hWnd)
      if ($script:apps.ContainsKey($owner) -and [AgyWin32Helper]::IsAppWindow($hWnd)) {
        $sb = New-Object System.Text.StringBuilder 1024
        [void][AgyWin32Helper]::GetWindowText($hWnd, $sb, $sb.Capacity)
        [void]$script:windows.Add(@{ hwnd=$hWnd.ToInt64().ToString(); pid=$owner; path=$script:apps[$owner]; title=$sb.ToString() })
      }
      return $true
    }
    if (-not [AgyWin32Helper]::EnumWindows($cb, [IntPtr]::Zero)) { $script:windows.Clear() }
    Write-Output (@{ id=$id; windows=$script:windows.ToArray(); executable=[AgyWin32Helper]::HostExecutable([bool]$req.standard) } | ConvertTo-Json -Depth 4 -Compress)
  }
  elseif ($op -eq "focus") {
    $h = [IntPtr][long]$req.hwnd
    $app = Get-Process -Id $req.pid -ErrorAction SilentlyContinue
    $names = if ($req.standard) { 'Antigravity' } else { 'Antigravity Lab','AGY Lab' }
    if (-not $app -or $app.Path -ne $req.path -or $app.ProcessName -notin $names -or
        [AgyWin32Helper]::WindowPid($h) -ne $req.pid -or -not [AgyWin32Helper]::IsAppWindow($h)) {
      Write-Output (@{ id=$id; reason='stale-window' } | ConvertTo-Json -Compress)
      continue
    }
    if ([AgyWin32Helper]::IsIconic($h)) { [void][AgyWin32Helper]::ShowWindowAsync($h, 9) }
    [void][AgyWin32Helper]::SetForegroundWindow($h)
    $focused = $false
    for ($i=0; $i -le 10; $i++) {
      if ($i -gt 0) { Start-Sleep -Milliseconds 25 }
      if ([AgyWin32Helper]::GetForegroundWindow() -eq $h -and -not [AgyWin32Helper]::IsIconic($h) -and
          [AgyWin32Helper]::WindowPid($h) -eq $req.pid) {
        $focused = $true
        break
      }
    }
    $exe = [AgyWin32Helper]::HostExecutable([bool]$req.standard)
    if ([AgyWin32Helper]::WindowPid($h) -ne $req.pid -or -not [AgyWin32Helper]::IsAppWindow($h) -or $app.HasExited) {
      Write-Output (@{ id=$id; reason='stale-window' } | ConvertTo-Json -Compress)
      continue
    }
    Write-Output (@{ id=$id; focused=$focused; live=$true; executable=$exe } | ConvertTo-Json -Compress)
  }
}
`;

let helperProc = null;
let helperReady = false;
let helperStarting = null;
let stdoutBuf = "";
let nextReqId = 1;
const pendingReqs = new Map();

function resetHelper() {
  for (const [, p] of pendingReqs) {
    clearTimeout(p.timer);
    p.resolve(null);
  }
  pendingReqs.clear();
  helperReady = false;
  helperStarting = null;
  helperProc = null;
  stdoutBuf = "";
}

function ensureHelper() {
  if (process.platform !== "win32") return Promise.resolve(false);
  if (helperProc && helperReady && !helperProc.killed) return Promise.resolve(true);
  if (helperStarting) return helperStarting;

  helperStarting = new Promise((resolve) => {
    const encoded = Buffer.from(PERSISTENT_PS_SCRIPT, "utf16le").toString("base64");
    const proc = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true }
    );
    helperProc = proc;

    const readyTimer = setTimeout(() => {
      if (!helperReady && helperProc === proc) {
        proc.kill();
        resetHelper();
        resolve(false);
      }
    }, 5000);
    if (readyTimer.unref) readyTimer.unref();

    proc.stdin.on("error", () => { if (helperProc === proc) resetHelper(); });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      stdoutBuf += chunk;
      let idx;
      while ((idx = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.ready) {
          helperReady = true;
          clearTimeout(readyTimer);
          resolve(true);
          continue;
        }
        if (msg.id !== undefined && pendingReqs.has(msg.id)) {
          const entry = pendingReqs.get(msg.id);
          pendingReqs.delete(msg.id);
          clearTimeout(entry.timer);
          entry.resolve(msg);
        }
      }
    });

    proc.on("exit", () => {
      clearTimeout(readyTimer);
      if (helperProc === proc) resetHelper();
      resolve(false);
    });
    proc.on("error", () => {
      clearTimeout(readyTimer);
      if (helperProc === proc) resetHelper();
      resolve(false);
    });
  });

  return helperStarting;
}

async function sendHelperOp(op, payload = {}, timeoutMs = 1500) {
  const ready = await ensureHelper();
  if (!ready || !helperProc || helperProc.killed) return null;

  const id = nextReqId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      resolve(null);
    }, timeoutMs);
    if (timer.unref) timer.unref();

    pendingReqs.set(id, { resolve, timer });
    try {
      helperProc.stdin.write(JSON.stringify({ id, op, ...payload }) + "\n");
    } catch {
      pendingReqs.delete(id);
      clearTimeout(timer);
      resolve(null);
    }
  });
}

const windowsNavigator = createNavigator(sendHelperOp, payload => sendHelperOp("select", payload, 3000));

async function navigateToConversation(target = {}, options = {}) {
  if (process.platform === "win32") return windowsNavigator.navigateToConversation(target, options);
  if (process.platform === "darwin") return focusAntigravityWindow(target);
  return { ok: false, focused: false, dispatched: false, direct: false, reason: "unsupported-platform" };
}

// Keep legacy macOS activation separate from the Windows-only Lab route.
function focusAntigravityWindow(target = {}) {
  if (process.platform === "darwin") {
    const { conversationId = "", workspacePath = "" } = target;
    return new Promise((resolve) => {
      execFile("osascript", ["-e", 'tell application "Antigravity" to activate'], { timeout: 2000 }, (err) => {
        resolve({ ok: !err, detail: err ? err.message : "MACOS_ACTIVATED", conversationId, workspacePath });
      });
    });
  }
  return navigateToConversation(target);
}

async function getForegroundState(readConversation = false) {
  if (process.platform !== "win32") {
    return { isFullscreen: false, processName: "", title: "" };
  }
  const res = await sendHelperOp("fg", { readConversation }, 1800);
  if (!res) return { isFullscreen: false, processName: "", title: "" };
  return {
    conversationId: res.conversationId || "",
    isFullscreen: Boolean(res.isFullscreen),
    processName: String(res.processName || ""),
    title: String(res.title || "")
  };
}

function isForegroundFullscreen() {
  return getForegroundState().then((s) => s.isFullscreen);
}

async function stripOverlayFrame(nativeHandleBuf) {
  if (process.platform !== "win32" || !nativeHandleBuf) return false;
  const hwnd = process.arch === "x64" || process.arch === "arm64"
    ? nativeHandleBuf.readBigInt64LE(0).toString()
    : String(nativeHandleBuf.readInt32LE(0));
  const res = await sendHelperOp("strip", { hwnd }, 2000);
  return Boolean(res?.ok);
}

function closeBridge() {
  if (helperProc && !helperProc.killed) {
    try {
      helperProc.stdin.end();
      helperProc.kill();
    } catch {}
  }
  resetHelper();
}

module.exports = {
  focusAntigravityWindow,
  navigateToConversation,
  inspectNavigationTarget: windowsNavigator.inspectNavigationTarget,
  isForegroundFullscreen,
  getForegroundState,
  stripOverlayFrame,
  closeBridge
};
