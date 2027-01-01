"use strict";

const { win32: path } = require("node:path");

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const LAB_EXE = /^(?:Antigravity Lab|AGY Lab)\.exe$/i;

function isHost(exe, standard) {
  return typeof exe === "string" && /^[a-z]:\\/i.test(exe) && (standard ? /^Antigravity\.exe$/i : LAB_EXE).test(path.basename(exe));
}

function sameExecutable(a, b, standard) {
  return isHost(a, standard) && isHost(b, standard) && a.toLowerCase() === b.toLowerCase();
}

function selectWindow(snapshot, target) {
  if (!snapshot) return { reason: "helper-timeout" };
  if (!Array.isArray(snapshot.windows)) return { reason: "invalid-window-list" };
  const standard = target.host === "antigravity";
  const candidates = snapshot.windows.filter(w => isHost(w.path, standard) && w.pid > 0 && /^[1-9]\d*$/.test(w.hwnd));
  if (!candidates.length) return { reason: "lab-not-found" };
  // The protocol cannot address an individual instance. Never guess between PIDs.
  if (new Set(candidates.map(w => w.pid)).size !== 1) return { reason: "ambiguous-instance" };
  const window = candidates[0];
  if (isHost(snapshot.executable, standard) && !sameExecutable(snapshot.executable, window.path, standard)) {
    return { reason: "lab-install-mismatch" };
  }
  if (candidates.length === 1) return { window };
  for (const hint of [target.conversationTitle, target.workspacePath, target.projectName]) {
    if (typeof hint !== "string" || !hint.trim()) continue;
    const matches = candidates.filter(w => w.title.trim().toLowerCase() === hint.trim().toLowerCase());
    if (matches.length === 1) return { window: matches[0] };
    if (matches.length > 1) break;
  }
  return { reason: "ambiguous-window" };
}

function createNavigator(send, selectConversation) {
  async function inspectNavigationTarget(target = {}) {
    const snapshot = await send("windows", { standard: target.host === "antigravity" }, 2500);
    const { window, reason } = selectWindow(snapshot, target);
    if (!window) return { reason, protocolMatches: false };
    const { hwnd, pid, path } = window;
    return { hwnd, pid, path, protocolMatches: sameExecutable(snapshot.executable, path, target.host === "antigravity") };
  }

  async function navigateToConversation(target = {}, { openExternal } = {}) {
    const { conversationId = "", workspacePath = "" } = target;
    const result = { ok: false, focused: false, dispatched: false, direct: false, conversationId, workspacePath };
    const selected = await inspectNavigationTarget(target);
    if (selected.reason) return { ...result, reason: selected.reason };
    const { hwnd, pid, path } = selected;
    const standard = target.host === "antigravity";
    const reply = await send("focus", { hwnd, pid, path, ...(standard && { standard }) }, 2500);
    if (!reply || reply.reason) return { ...result, reason: reply?.reason || "helper-timeout" };
    if (reply.live !== true) return { ...result, reason: "stale-window" };
    result.focused = reply.focused === true;
    result.ok = result.focused; // Legacy focus contract, not a conversation acknowledgement.
    result.detail = result.focused ? "FOCUSED" : "FOCUS_DENIED";
    // The OS may deny a foreground change even though the verified host can receive a link.
    if (!result.focused) result.reason = "focus-denied";
    if (!openExternal) return result;
    if (typeof conversationId !== "string" || !UUID.test(conversationId)) {
      return { ...result, reason: "invalid-conversation-id" };
    }
    if (selectConversation && result.focused) {
      const selectedTab = await selectConversation({ hwnd, pid, conversationId, title: target.conversationTitle || "" });
      if (selectedTab?.direct && selectedTab.focused) return { ...result, direct: true };
      if (!selectedTab?.focused) return { ...result, ok: false, focused: false, reason: "focus-lost" };
    }
    if (!selected.protocolMatches || !sameExecutable(reply.executable, path, standard)) {
      return { ...result, reason: "protocol-mismatch" };
    }
    // Shell acceptance is not acknowledgement from the conversation UI.
    try {
      const scheme = standard ? "antigravity" : "agy-lab";
      await openExternal(`${scheme}://conversation/${conversationId}`);
      result.dispatched = true;
    } catch {
      result.reason = "dispatch-failed";
    }
    return result;
  }

  return { inspectNavigationTarget, navigateToConversation };
}

module.exports = { createNavigator };
