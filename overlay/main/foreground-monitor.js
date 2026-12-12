"use strict";

const { getForegroundState } = require("./win32-bridge");

function createForegroundMonitor({
  configStore,
  stateStore,
  getOverlayWindow,
  getFullscreenHidden,
  setFullscreenHidden
}) {
  let timer = null;
  let prevFgWasAntigravity = false;

  function start(intervalMs = 1500) {
    if (timer) return;
    timer = setInterval(async () => {
      const cfg = configStore.get();
      const keepFs = Boolean(cfg.behavior?.keepAboveFullscreen);
      const hideFs = cfg.behavior?.hideOnFullscreen !== false;
      const autoDismiss = cfg.bubble?.autoDismissOnFocus !== false;
      const bubbles = stateStore ? stateStore.getVisibleBubbles() : [];
      const completedBubbles = bubbles.filter((b) => b.status === "completed");

      if (!keepFs && !hideFs && (!autoDismiss || completedBubbles.length === 0)) {
        if (getFullscreenHidden()) setFullscreenHidden(false);
        return;
      }

      const fg = await getForegroundState();
      const procLow = fg.processName.toLowerCase();
      const titleLow = fg.title.toLowerCase();
      const isAgyForeground = procLow.includes("antigravity") || titleLow.includes("antigravity");

      // Auto-dismiss completed bubbles when user manually switches to / views the project in Antigravity
      if (autoDismiss && completedBubbles.length > 0 && isAgyForeground) {
        const now = Date.now();
        const justSwitchedIntoAgy = !prevFgWasAntigravity;
        for (const b of completedBubbles) {
          const elapsed = now - (b.completedAt || b.updatedAt || 0);
          const projLow = String(b.projectName || "").toLowerCase();
          const titleMatches = projLow && titleLow.includes(projLow);
          if (
            (justSwitchedIntoAgy && elapsed >= 1500) ||
            (titleMatches && elapsed >= 4500) ||
            (completedBubbles.length === 1 && elapsed >= 5000)
          ) {
            stateStore.dismissBubble(b.conversationId);
          }
        }
      }
      prevFgWasAntigravity = isAgyForeground;

      if (keepFs) {
        if (getFullscreenHidden()) setFullscreenHidden(false);
        const win = getOverlayWindow();
        if (win && !win.isDestroyed() && win.isVisible() && fg.isFullscreen) {
          win.moveTop();
        }
        return;
      }

      if (!hideFs) {
        if (getFullscreenHidden()) setFullscreenHidden(false);
        return;
      }

      if (fg.isFullscreen !== getFullscreenHidden()) {
        setFullscreenHidden(fg.isFullscreen);
      }
    }, intervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop };
}

module.exports = { createForegroundMonitor };
