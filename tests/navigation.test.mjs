import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const baseline = process.env.AGY_PET_NAV_BASELINE === "1";
const id = "12345678-1234-4321-8123-123456789abc";
const bubble = { projectName: "pet", workspacePath: "E:\\Study\\pet", conversationId: id, status: "completed" };
const lab = { hwnd: "330124", pid: 4092, path: "C:\\Programs\\Antigravity Lab\\Antigravity Lab.exe", title: "Other task" };
const ordinary = { hwnd: "2", pid: 42, path: "C:\\Programs\\antigravity\\Antigravity.exe", title: "pet - Antigravity" };

// In PowerShell: $env:AGY_PET_NAV_BASELINE='1'; node --test tests/navigation*.test.mjs
// Remove-Item Env:AGY_PET_NAV_BASELINE to test the new navigator. Replay the original
// IPC and bridge with recorded helper results; navigation-win32 tests the helper itself.
function legacyClick(reply, openExternal) {
  function load(file, modules, overrides = "") {
    const source = execFileSync("git", ["show", `05d5641:overlay/main/${file}.js`], {
      cwd: new URL("../", import.meta.url), encoding: "utf8"
    });
    const module = { exports: {} };
    runInNewContext(source + overrides, {
      module, process: { platform: "win32" }, reply,
      require(name) { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; }
    });
    return module.exports;
  }
  const bridge = load("win32-bridge", { "node:child_process": {} }, "\nsendHelperOp = async () => reply;");
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on() {} };
  const ipc = load("ipc-handlers", {
    electron: { ipcMain, shell: { openExternal } }, "./win32-bridge": bridge, "node:fs": {}, "node:path": {}
  });
  ipc.registerIpcHandlers({ configStore: { get: () => ({}) } });
  return handlers.get("bubble:focus-project")(null, bubble);
}

async function click({ windows = [lab], foreground = true, timeout = false, legacyScore = 10 } = {}) {
  const urls = [];
  const attempts = [];
  const openExternal = async url => { urls.push(url); };
  let result;
  if (baseline) {
    const reply = timeout ? null : windows.length ? { ok: true, detail: `FOCUSED:${legacyScore}` } : { ok: false, detail: "NOT_FOUND" };
    result = await legacyClick(reply, openExternal);
  } else {
    const { createNavigator } = require("../overlay/main/navigation.js");
    const nav = createNavigator(async (op, payload) => {
      if (timeout) return null;
      if (op === "windows") return { executable: lab.path, windows };
      assert.equal(op, "focus");
      attempts.push(payload.hwnd);
      return { focused: foreground, live: true, executable: lab.path };
    });
    result = await nav.navigateToConversation(bubble, { openExternal });
  }
  return { urls, attempts, result };
}

test("a generic Lab foreground success must not swallow the conversation request", async () => {
  const { urls, result } = await click();
  assert.deepEqual(urls, [`agy-lab://conversation/${id}`]);
  assert.equal(result.focused, true);
  assert.equal(result.dispatched, true);
  assert.equal(result.direct, false);
});

test("a denied foreground change must not report success", async () => {
  const { result, urls } = await click({ foreground: false });
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.focused, false);
  assert.equal(result.direct, false);
  assert.equal(result.reason, "focus-denied");
  assert.deepEqual(urls, [`agy-lab://conversation/${id}`]);
});

for (const [name, fixture] of Object.entries({
  "no window": { windows: [] },
  "helper timeout": { timeout: true },
  "only ordinary Antigravity": { windows: [ordinary], legacyScore: 100 }
})) {
  test(`${name}: no launch and no false success`, async () => {
    const { urls, attempts, result } = await click(fixture);
    assert.deepEqual(urls, []);
    assert.deepEqual(attempts, []);
    assert.equal(result.ok, false, JSON.stringify(result));
  });
}

test("exact Lab process beats ordinary Antigravity even with an exact project title", async () => {
  const { attempts, urls } = await click({ windows: [ordinary, lab], legacyScore: 100 });
  assert.deepEqual(urls, [`agy-lab://conversation/${id}`]);
  assert.deepEqual(attempts, [lab.hwnd]);
});

if (!baseline) {
  const { createNavigator } = require("../overlay/main/navigation.js");
  const second = { ...lab, hwnd: "900", title: "pet" };
  const browser = { ...ordinary, path: "C:\\Apps\\chrome.exe", title: "pet - Antigravity Lab" };
  const otherLab = "D:\\Other\\Antigravity Lab.exe";

  for (const [name, windows, reason, executable = lab.path] of [
    ["browser", [browser], "lab-not-found"],
    ["near name", [{ ...lab, path: "C:\\Apps\\Antigravity Lab Helper.exe" }], "lab-not-found"],
    ["distinct Lab processes", [lab, { ...second, pid: 4900 }], "ambiguous-instance"],
    ["two generic windows", [lab, { ...second, title: "pet shop" }], "ambiguous-window"],
    ["two exact matches", [{ ...lab, title: "pet" }, second], "ambiguous-window"],
    ["different Lab installation", [lab], "lab-install-mismatch", otherLab]
  ]) {
    test(`${name}: fail closed before focus`, async () => {
      const nav = createNavigator(async op => {
        assert.equal(op, "windows");
        return { windows, executable };
      });
      const result = await nav.navigateToConversation(bubble, { openExternal: assert.fail });
      assert.equal(result.reason, reason);
      assert.equal(result.ok, false);
      assert.equal(result.dispatched, false);
    });
  }

  test("read-only selection uses a unique exact hint within one process", async () => {
    const nav = createNavigator(async op => {
      assert.equal(op, "windows");
      return { windows: [browser, lab, second], executable: lab.path.toUpperCase() };
    });
    assert.deepEqual(await nav.inspectNavigationTarget(bubble), {
      hwnd: second.hwnd, pid: lab.pid, path: lab.path, protocolMatches: true
    });
  });

  const live = { focused: true, live: true, executable: lab.path };
  for (const [name, reply, reason, executable = lab.path] of [
    ["stale HWND", { reason: "stale-window" }, "stale-window"],
    ["unverified helper success", { ok: true, focused: true }, "stale-window"],
    ["focus timed out", null, "helper-timeout"],
    ["unregistered protocol", live, "protocol-mismatch", ""],
    ["ordinary handler", live, "protocol-mismatch", ordinary.path],
    ["changed handler", { ...live, executable: otherLab }, "protocol-mismatch"]
  ]) {
    test(`${name}: no protocol request`, async () => {
      const nav = createNavigator(async (op, args) => {
        if (op === "windows") return { windows: [lab], executable };
        assert.deepEqual(args, { hwnd: lab.hwnd, pid: lab.pid, path: lab.path });
        return reply;
      });
      const result = await nav.navigateToConversation(bubble, { openExternal: assert.fail });
      assert.equal(result.reason, reason);
      assert.equal(result.focused, reason === "protocol-mismatch");
      assert.equal(result.dispatched, false);
      assert.equal(result.direct, false);
    });
  }

  const nav = createNavigator(async op => op === "windows" ? { windows: [lab], executable: lab.path } : live);
  test("focus-only use never implies a conversation switch", async () => {
    const result = await nav.navigateToConversation(bubble);
    assert.equal(result.focused, true);
    assert.equal(result.dispatched, false);
    assert.equal(result.direct, false);
  });
  test("malformed, non-string and non-UUID IDs never form URLs", async () => {
    for (const conversationId of ["", "abc", `${id}?x`, `${id}/..`, ` ${id}`, [id], null]) {
      const result = await nav.navigateToConversation({ conversationId }, { openExternal: assert.fail });
      assert.equal(result.reason, "invalid-conversation-id");
      assert.equal(result.dispatched, false);
    }
  });
  test("rejected dispatch retains the verified focus only, without any retry", async () => {
    let calls = 0;
    const result = await nav.navigateToConversation(bubble, { openExternal: async () => { calls++; throw Error(); } });
    assert.equal(calls, 1);
    assert.equal(result.reason, "dispatch-failed");
    assert.equal(result.focused, true);
    assert.equal(result.dispatched, false);
    assert.equal(result.direct, false);
  });
}
