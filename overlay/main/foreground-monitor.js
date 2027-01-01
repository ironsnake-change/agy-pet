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

      const fg = await getForegroundState(autoDismiss && completedBubbles.length > 0);
      if (autoDismiss && fg.conversationId) {
        const matched = completedBubbles.find(b => (b.rootConversationId || b.conversationId) === fg.conversationId &&
          (b.host === "antigravity" ? /^Antigravity$/i : /^(Antigravity Lab|AGY Lab)$/i).test(fg.processName));
        if (matched && Date.now() - (matched.completedAt || matched.updatedAt) >= 1500) {
          const current = stateStore.projects.get(matched.conversationId);
          if (current?.status === "completed" && current.updatedAt === matched.updatedAt) {
            stateStore.dismissBubble(matched.conversationId);
          }
        }
      }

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
