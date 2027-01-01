import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Exercise the actual PowerShell branches, but never load their native bindings.
// HWNDs 1/2/3 represent Lab, regular Antigravity and a browser respectively.
const fakeWindows = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type @'
using System;
using System.Text;
public class AgyWin32Helper {
  public delegate bool EnumWindowsProc(IntPtr h,IntPtr param);
  public static int[] order;
  public static int target, foreground = 99;
  public static bool EnumWindows(EnumWindowsProc cb,IntPtr param){foreach(int i in order) cb((IntPtr)i,param);return true;}
  public static bool IsWindowVisible(IntPtr h){return true;}
  public static bool IsAppWindow(IntPtr h){return true;}
  public static int GetWindowTextLength(IntPtr h){return 64;}
  public static void GetWindowText(IntPtr h,StringBuilder sb,int len){sb.Append(h.ToInt32()==1?"Other task":"pet - Antigravity");}
  public static uint GetWindowThreadProcessId(IntPtr h,out uint p){p=WindowPid(h);return 0;}
  public static uint WindowPid(IntPtr h){return (uint)h.ToInt32();}
  public static string HostExecutable(bool standard = false){return @"C:\Apps\Antigravity Lab.exe";}
  public static bool IsIconic(IntPtr h){return false;}
  public static IntPtr GetForegroundWindow(){return (IntPtr)foreground;}
  public static uint GetCurrentThreadId(){return 0;}
  public static bool BringWindowToTop(IntPtr h){return false;}
  public static bool SetForegroundWindow(IntPtr h){target=h.ToInt32();return false;}
}
'@
function Get-Process {
  [CmdletBinding()] param([int]$Id, [string[]]$Name)
  if ($Name) { $Id=1 }
  [pscustomobject]@{Id=$Id;ProcessName=@('none','Antigravity Lab','Antigravity','chrome')[$Id];Path=[AgyWin32Helper]::HostExecutable($false);HasExited=$false}
}
$id=1
$req=@{projectName='pet';hwnd='1';pid=1;path=[AgyWin32Helper]::HostExecutable($false)}
`;

const baseline = process.env.AGY_PET_NAV_BASELINE === "1";
const file = "overlay/main/win32-bridge.js";
const root = new URL("../", import.meta.url);
let rows;
function replay() {
  if (rows) return rows;
  const source = baseline ? execFileSync("git", ["show", `05d5641:${file}`], { cwd: root, encoding: "utf8" })
    : readFileSync(new URL(file, root), "utf8");
  const branches = source.replaceAll("\r\n", "\n").match(/  elseif \(\$op -eq "(?:windows|focus)"\) \{[\s\S]*?\n  \}\n(?=\}\n`;)/)?.[0];
  assert.ok(branches);
  assert.doesNotMatch(branches, /Add-Type|DllImport|Start-Process|New-Object -ComObject/i);
  const script = fakeWindows + `
foreach ($case in @('1,2','1,3','1','1')) {
  [AgyWin32Helper]::order = [int[]]$case.Split(',')
  if ($id -eq 4) { [AgyWin32Helper]::foreground=1 }
  foreach ($op in @('windows','focus')) {
    if ($false) {}
${branches}
  }
  Write-Output (@{id=$id;target=[AgyWin32Helper]::target} | ConvertTo-Json -Compress)
  $id++
}`;
  const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64")], { encoding: "utf8", windowsHide: true, timeout: 10000 });
  rows = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
  return rows;
}

const winTest = process.platform === "win32" ? test : test.skip;
for (const [i, name] of ["ordinary Antigravity", "browser title"].entries()) {
  winTest(`Win32: never choose ${name} over Lab`, () => {
    const replies = replay().filter(row => row.id === i + 1);
    assert.equal(replies.at(-1).target, 1);
    assert.deepEqual(replies[0].windows.map(w => w.hwnd), ["1"]);
  });
}
winTest("Win32: denied foreground change vs already foreground", () => {
  const focusReply = id => replay().find(row => row.id === id && ("focused" in row || "ok" in row));
  const denied = focusReply(3);
  assert.equal(denied.focused ?? denied.ok, false, JSON.stringify(denied));
  assert.equal(focusReply(4).focused, true);
});
