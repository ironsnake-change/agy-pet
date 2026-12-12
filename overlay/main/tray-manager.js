"use strict";

const { Menu, Tray, nativeImage } = require("electron");

function createTrayIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="3" y="3" width="26" height="26" rx="7" fill="#101318" stroke="#8cb4d8" stroke-width="2"/>
    <circle cx="12" cy="14" r="2" fill="#e6ebf2"/>
    <circle cx="20" cy="14" r="2" fill="#e6ebf2"/>
    <path d="M12 20.5 Q16 22.8 20 20.5" stroke="#8cb4d8" stroke-width="1.8" stroke-linecap="round" fill="none"/>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`)
    .resize({ width: 16, height: 16 });
}

function createTrayManager({
  configStore,
  stateStore,
  getFlags,
  onOpenSettings,
  onToggleResizeMode,
  onToggleUserHidden,
  onConfigUpdated,
  onQuit
}) {
  let tray = null;

  function buildContextMenu() {
    const cfg = configStore.get();
    const { resizeMode, userHidden } = getFlags();
    return Menu.buildFromTemplate([
      { label: "打开宠物工坊与设置", click: () => onOpenSettings() },
      { type: "separator" },
      {
        label: resizeMode ? "退出调整大小模式" : "调整宠物大小（拖拽角标）",
        type: "checkbox",
        checked: resizeMode,
        click: () => onToggleResizeMode()
      },
      {
        label: "隐私模式（隐藏回复正文）",
        type: "checkbox",
        checked: Boolean(cfg.bubble?.privacyMode),
        click: () => {
          const updated = configStore.update({
            bubble: { privacyMode: !cfg.bubble?.privacyMode }
          });
          onConfigUpdated(updated);
        }
      },
      {
        label: "完成提示音",
        type: "checkbox",
        checked: Boolean(cfg.behavior?.soundEnabled),
        click: () => {
          const updated = configStore.update({
            behavior: { soundEnabled: !cfg.behavior?.soundEnabled }
          });
          onConfigUpdated(updated);
        }
      },
      {
        label: "无边框 / 全屏时保留宠物置顶",
        type: "checkbox",
        checked: Boolean(cfg.behavior?.keepAboveFullscreen),
        click: () => {
          const next = !cfg.behavior?.keepAboveFullscreen;
          const updated = configStore.update({
            behavior: {
              keepAboveFullscreen: next,
              hideOnFullscreen: next ? false : cfg.behavior?.hideOnFullscreen
            }
          });
          onConfigUpdated(updated);
        }
      },
      {
        label: "全屏应用时自动隐藏",
        type: "checkbox",
        checked: cfg.behavior?.hideOnFullscreen !== false && !cfg.behavior?.keepAboveFullscreen,
        click: () => {
          const next = !(cfg.behavior?.hideOnFullscreen !== false && !cfg.behavior?.keepAboveFullscreen);
          const updated = configStore.update({
            behavior: {
              hideOnFullscreen: next,
              keepAboveFullscreen: next ? false : cfg.behavior?.keepAboveFullscreen
            }
          });
          onConfigUpdated(updated);
        }
      },
      { type: "separator" },
      {
        label: userHidden ? "显示桌面宠物" : "隐藏桌面宠物 (Alt+Shift+P)",
        click: () => onToggleUserHidden()
      },
      { label: "清空所有气泡", click: () => stateStore.clearAll() },
      { type: "separator" },
      { label: "退出 Antigravity Pet", click: () => onQuit() }
    ]);
  }

  function rebuild() {
    if (tray) tray.setContextMenu(buildContextMenu());
  }

  function setup() {
    tray = new Tray(createTrayIcon());
    tray.setToolTip("Antigravity Desktop Pet");
    tray.on("double-click", () => onOpenSettings());
    rebuild();
  }

  function popup(win) {
    if (win && !win.isDestroyed()) {
      buildContextMenu().popup({ window: win });
    }
  }

  return { setup, rebuild, popup };
}

module.exports = { createTrayManager };
