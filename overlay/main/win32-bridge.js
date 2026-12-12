"use strict";

const { spawn, execFile } = require("node:child_process");

/**
 * Persistent lightweight Win32 helper process.
 * Compiles P/Invoke definitions ONCE at startup and communicates over stdin/stdout JSON lines,
 * eliminating repeated powershell.exe + Add-Type spawns (low CPU, avoids EDR false positives).
 */
const PERSISTENT_PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public struct AGY_RECT { public int Left; public int Top; public int Right; public int Bottom; }
public struct AGY_MONITORINFO { public int cbSize; public AGY_RECT rcMonitor; public AGY_RECT rcWork; public uint dwFlags; }
public class AgyWin32Helper {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out AGY_RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref AGY_MONITORINFO lpmi);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
"@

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
    Write-Output (@{ id=$id; isFullscreen=$isFs; processName=$procName; title=$title } | ConvertTo-Json -Compress)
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
  elseif ($op -eq "focus") {
    $targetProj = if ($req.projectName) { ([string]$req.projectName).ToLower() } else { "" }
    $script:bestHwnd = [IntPtr]::Zero
    $script:bestScore = -1
    $cb = [AgyWin32Helper+EnumWindowsProc]{
      param($hWnd, $lParam)
      if (-not [AgyWin32Helper]::IsWindowVisible($hWnd)) { return $true }
      $len = [AgyWin32Helper]::GetWindowTextLength($hWnd)
      if ($len -le 0) { return $true }
      $sb = New-Object System.Text.StringBuilder ($len + 1)
      [void][AgyWin32Helper]::GetWindowText($hWnd, $sb, $sb.Capacity)
      $titleLow = $sb.ToString().ToLower()
      if ($titleLow -like "*antigravity desktop pet*" -or $titleLow -like "*agy-pet*") { return $true }

      $pidOut = 0
      [void][AgyWin32Helper]::GetWindowThreadProcessId($hWnd, [ref]$pidOut)
      $procName = ""
      try { $procName = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName.ToLower() } catch {}

      $score = -1
      $isAgy = ($procName -like "*antigravity*") -or ($titleLow -like "*antigravity*")
      if ($isAgy) {
        $score = 10
        if ($targetProj -and $titleLow.Contains($targetProj)) { $score = 100 }
      } elseif ($targetProj -and $titleLow.Contains($targetProj) -and ($procName -in @("code","cursor","windsurf","electron"))) {
        $score = 50
      }

      if ($score -gt $script:bestScore) {
        $script:bestScore = $score
        $script:bestHwnd = $hWnd
      }
      return $true
    }
    [void][AgyWin32Helper]::EnumWindows($cb, [IntPtr]::Zero)
    if ($script:bestHwnd -ne [IntPtr]::Zero) {
      if ([AgyWin32Helper]::IsIconic($script:bestHwnd)) {
        [void][AgyWin32Helper]::ShowWindowAsync($script:bestHwnd, 9)
      }
      $fg = [AgyWin32Helper]::GetForegroundWindow()
      $fgPid = 0
      $fgTid = [AgyWin32Helper]::GetWindowThreadProcessId($fg, [ref]$fgPid)
      $curTid = [AgyWin32Helper]::GetCurrentThreadId()
      if ($fgTid -ne $curTid) { [void][AgyWin32Helper]::AttachThreadInput($curTid, $fgTid, $true) }
      [void][AgyWin32Helper]::BringWindowToTop($script:bestHwnd)
      [void][AgyWin32Helper]::SetForegroundWindow($script:bestHwnd)
      if ($fgTid -ne $curTid) { [void][AgyWin32Helper]::AttachThreadInput($curTid, $fgTid, $false) }
      Write-Output (@{ id=$id; ok=$true; detail="FOCUSED:$($script:bestScore)" } | ConvertTo-Json -Compress)
    } else {
      Write-Output (@{ id=$id; ok=$false; detail="NOT_FOUND" } | ConvertTo-Json -Compress)
    }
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
      if (!helperReady) resolve(false);
    }, 5000);
    if (readyTimer.unref) readyTimer.unref();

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
      resetHelper();
      resolve(false);
    });
    proc.on("error", () => {
      clearTimeout(readyTimer);
      resetHelper();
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

async function focusAntigravityWindow({ projectName = "", workspacePath = "", conversationId = "" } = {}) {
  if (process.platform === "darwin") {
    return new Promise((resolve) => {
      execFile("osascript", ["-e", 'tell application "Antigravity" to activate'], { timeout: 2000 }, (err) => {
        resolve({ ok: !err, detail: err ? err.message : "MACOS_ACTIVATED", conversationId, workspacePath });
      });
    });
  }
  if (process.platform !== "win32") {
    return { ok: false, reason: "unsupported-platform" };
  }
  const res = await sendHelperOp("focus", { projectName }, 2500);
  if (!res) return { ok: false, reason: "helper-timeout", conversationId, workspacePath };
  return { ok: Boolean(res.ok), detail: res.detail || "", conversationId, workspacePath };
}

async function getForegroundState() {
  if (process.platform !== "win32") {
    return { isFullscreen: false, processName: "", title: "" };
  }
  const res = await sendHelperOp("fg", {}, 1200);
  if (!res) return { isFullscreen: false, processName: "", title: "" };
  return {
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
  isForegroundFullscreen,
  getForegroundState,
  stripOverlayFrame,
  closeBridge
};
