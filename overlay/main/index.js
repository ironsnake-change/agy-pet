"use strict";

const path = require("node:path");
const { app, BrowserWindow, screen, globalShortcut } = require("electron");

const { ConfigStore, getDataDir } = require("./config-store");
const { StateStore } = require("./state-store");
const { TranscriptTailer } = require("./transcript-tailer");
const { ConversationSync } = require("./conversation-sync");
const { PetManager } = require("./pet-manager");
const { HookServer } = require("./hook-server");
const { stripOverlayFrame, closeBridge } = require("./win32-bridge");
const { createTrayManager } = require("./tray-manager");
const { createForegroundMonitor } = require("./foreground-monitor");
const { registerIpcHandlers } = require("./ipc-handlers");

// Keep Electron userData strictly inside the configured dataDir (portable, avoids polluting OS profile)
const dataDir = getDataDir();
app.setPath("userData", path.join(dataDir, ".electron-userdata"));

const OVERLAY_WIDTH = 440;
const OVERLAY_HEIGHT = 660;

let overlayWin = null;
let settingsWin = null;
let trayManager = null;
let fgMonitor = null;
let configStore = null;
let stateStore = null;
let transcriptTailer = null;
let conversationSync = null;
let petManager = null;
let hookServer = null;

let userHidden = false;
let fullscreenHidden = false;
let resizeMode = false;

function resolveOverlayBounds(cfg) {
  const displays = screen.getAllDisplays();
  let target = screen.getPrimaryDisplay();
  if (cfg.position?.monitorId && cfg.position.monitorId !== "primary") {
    const found = displays.find((d) => String(d.id) === String(cfg.position.monitorId));
    if (found) target = found;
  }

  const wa = target.workArea;
  const normX = Math.max(0, Math.min(1, Number(cfg.position?.normX ?? 0.88)));
  const normY = Math.max(0, Math.min(1, Number(cfg.position?.normY ?? 0.82)));
  const maxX = wa.x + wa.width - OVERLAY_WIDTH;
  const maxY = wa.y + wa.height - OVERLAY_HEIGHT;

  return {
    x: Math.round(Math.max(wa.x - 40, Math.min(maxX + 40, wa.x + normX * (wa.width - OVERLAY_WIDTH)))),
    y: Math.round(Math.max(wa.y - 40, Math.min(maxY + 20, wa.y + normY * (wa.height - OVERLAY_HEIGHT)))),
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT
  };
}

function clampAndSaveOverlayPosition() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const cfg = configStore.get();
  const bounds = overlayWin.getBounds();
  const center = {
    x: bounds.x + Math.round(bounds.width / 2),
    y: bounds.y + Math.round(bounds.height * 0.78)
  };
  const display = screen.getDisplayNearestPoint(center);
  const wa = display.workArea;

  let nx = bounds.x;
  let ny = bounds.y;

  if (cfg.behavior?.snapToEdges) {
    const snapThreshold = 20;
    const rightEdge = wa.x + wa.width - bounds.width;
    const bottomEdge = wa.y + wa.height - bounds.height;
    if (Math.abs(nx - wa.x) <= snapThreshold) nx = wa.x;
    else if (Math.abs(nx - rightEdge) <= snapThreshold) nx = rightEdge;
    if (Math.abs(ny - wa.y) <= snapThreshold) ny = wa.y;
    else if (Math.abs(ny - bottomEdge) <= snapThreshold) ny = bottomEdge;
  }

  nx = Math.max(wa.x - 60, Math.min(wa.x + wa.width - bounds.width + 60, nx));
  ny = Math.max(wa.y - 80, Math.min(wa.y + wa.height - bounds.height + 20, ny));

  if (nx !== bounds.x || ny !== bounds.y) {
    overlayWin.setBounds({ x: Math.round(nx), y: Math.round(ny), width: bounds.width, height: bounds.height });
  }

  const denomX = Math.max(1, wa.width - bounds.width);
  const denomY = Math.max(1, wa.height - bounds.height);
  configStore.update({
    position: {
      monitorId: String(display.id),
      normX: Math.max(0, Math.min(1, (nx - wa.x) / denomX)),
      normY: Math.max(0, Math.min(1, (ny - wa.y) / denomY))
    }
  });
}

function broadcast(channel, payload) {
  for (const win of [overlayWin, settingsWin]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function syncVisibility() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const cfg = configStore.get();
  const hasPet = Boolean(cfg.activePetId && petManager.getPet(cfg.activePetId));
  const shouldShow = hasPet && !userHidden && !fullscreenHidden;
  if (shouldShow) {
    if (!overlayWin.isVisible()) overlayWin.showInactive();
    overlayWin.setOpacity(1);
  } else if (overlayWin.isVisible()) {
    overlayWin.setOpacity(0);
    overlayWin.setIgnoreMouseEvents(true, { forward: false });
  }
}

function applyOverlayWindowFlags(cfg) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const keepFs = Boolean(cfg.behavior?.keepAboveFullscreen);
  overlayWin.setAlwaysOnTop(cfg.behavior?.alwaysOnTop !== false || keepFs, "screen-saver", 1);
  if (process.platform === "darwin") {
    overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: keepFs });
  }
  if (keepFs) {
    fullscreenHidden = false;
    syncVisibility();
    if (overlayWin.isVisible()) overlayWin.moveTop();
  }
}

function createOverlayWindow() {
  const cfg = configStore.get();
  const bounds = resolveOverlayBounds(cfg);

  overlayWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    title: "",
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    movable: true,
    alwaysOnTop: cfg.behavior?.alwaysOnTop !== false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  applyOverlayWindowFlags(cfg);
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  overlayWin.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  overlayWin.once("ready-to-show", async () => {
    await stripOverlayFrame(overlayWin.getNativeWindowHandle());
    syncVisibility();
  });

  overlayWin.on("closed", () => {
    overlayWin = null;
  });
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 820,
    height: 620,
    minWidth: 720,
    minHeight: 540,
    title: "Pet",
    backgroundColor: "#0a0c0f",
    autoHideMenuBar: true,
    show: true,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  settingsWin.loadFile(path.join(__dirname, "..", "renderer", "settings.html"));
  settingsWin.once("ready-to-show", () => {
    settingsWin.show();
    settingsWin.setAlwaysOnTop(true);
    settingsWin.focus();
    setTimeout(() => {
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.setAlwaysOnTop(false);
    }, 300);
  });
  settingsWin.on("closed", () => {
    settingsWin = null;
  });
}

function registerHotkey(hotkey) {
  globalShortcut.unregisterAll();
  if (!hotkey) return;
  try {
    globalShortcut.register(hotkey, () => {
      userHidden = !userHidden;
      syncVisibility();
      if (trayManager) trayManager.rebuild();
    });
  } catch {}
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => openSettingsWindow());

  app.whenReady().then(async () => {
    configStore = new ConfigStore(dataDir);
    const cfg = configStore.get();

    petManager = new PetManager(dataDir);
    stateStore = new StateStore({
      idleToSleepSec: cfg.behavior.idleToSleepSec,
      approvalWaitSec: cfg.behavior.approvalWaitSec,
      resurfaceOnComplete: cfg.bubble.resurfaceOnComplete
    });
    transcriptTailer = new TranscriptTailer({
      stripPrefixPatterns: cfg.bubble?.stripPrefixPatterns || []
    });
    conversationSync = new ConversationSync(stateStore);

    transcriptTailer.on("response", ({ conversationId, text }) => {
      stateStore.updateLatestResponse(conversationId, text);
    });
    stateStore.on("change", (snapshot) => broadcast("state:update", snapshot));

    hookServer = new HookServer({
      port: cfg.port,
      dataDir,
      stateStore,
      transcriptTailer,
      conversationSync,
      petManager,
      configStore,
      onOpenSettings: () => openSettingsWindow(),
      onPetsChanged: () => {
        const latestCfg = configStore.get();
        const activePet = latestCfg.activePetId ? petManager.getPet(latestCfg.activePetId) : null;
        broadcast("config:update", latestCfg);
        broadcast("pets:update", { pets: petManager.listPets(), activePet });
        syncVisibility();
      },
      onReload: () => {
        const latestCfg = configStore.reload();
        stateStore.updateOptions({
          idleToSleepSec: latestCfg.behavior.idleToSleepSec,
          approvalWaitSec: latestCfg.behavior.approvalWaitSec,
          resurfaceOnComplete: latestCfg.bubble.resurfaceOnComplete
        });
        transcriptTailer.setStripPrefixPatterns(latestCfg.bubble?.stripPrefixPatterns || []);
        const activePet = latestCfg.activePetId ? petManager.getPet(latestCfg.activePetId) : null;
        broadcast("config:update", latestCfg);
        broadcast("pets:update", { pets: petManager.listPets(), activePet });
        applyOverlayWindowFlags(latestCfg);
        if (trayManager) trayManager.rebuild();
        syncVisibility();
      },
      onShutdown: () => {
        app.isQuitting = true;
        app.quit();
      }
    });

    await hookServer.start();
    stateStore.startTimers();
    conversationSync.start(15000);

    trayManager = createTrayManager({
      configStore,
      stateStore,
      getFlags: () => ({ resizeMode, userHidden }),
      onOpenSettings: () => openSettingsWindow(),
      onToggleResizeMode: () => {
        resizeMode = !resizeMode;
        if (overlayWin && !overlayWin.isDestroyed()) {
          overlayWin.webContents.send("overlay:resize-mode", resizeMode);
        }
        trayManager.rebuild();
      },
      onToggleUserHidden: () => {
        userHidden = !userHidden;
        syncVisibility();
        trayManager.rebuild();
      },
      onConfigUpdated: (updated) => {
        applyOverlayWindowFlags(updated);
        broadcast("config:update", updated);
        trayManager.rebuild();
      },
      onQuit: () => {
        app.isQuitting = true;
        app.quit();
      }
    });

    registerIpcHandlers({
      dataDir,
      configStore,
      petManager,
      stateStore,
      transcriptTailer,
      getHookServer: () => hookServer,
      getOverlayWindow: () => overlayWin,
      broadcast,
      syncVisibility,
      applyOverlayWindowFlags,
      registerHotkey,
      rebuildTrayMenu: () => trayManager.rebuild(),
      clampAndSaveOverlayPosition,
      openSettingsWindow,
      popupContextMenu: () => trayManager.popup(overlayWin)
    });

    trayManager.setup();
    createOverlayWindow();
    registerHotkey(cfg.hotkeyToggle);

    fgMonitor = createForegroundMonitor({
      configStore,
      stateStore,
      getOverlayWindow: () => overlayWin,
      getFullscreenHidden: () => fullscreenHidden,
      setFullscreenHidden: (val) => {
        fullscreenHidden = val;
        syncVisibility();
      }
    });
    fgMonitor.start(1500);

    screen.on("display-removed", () => {
      if (!overlayWin || overlayWin.isDestroyed()) return;
      overlayWin.setBounds(resolveOverlayBounds(configStore.get()));
    });

    const noAutoSettings = process.argv.includes("--no-auto-settings");
    if (!noAutoSettings && (!cfg.activePetId || !petManager.getPet(cfg.activePetId))) {
      openSettingsWindow();
    }
  });

  app.on("window-all-closed", (e) => {
    if (!app.isQuitting) e.preventDefault();
  });

  app.on("will-quit", async () => {
    globalShortcut.unregisterAll();
    if (fgMonitor) fgMonitor.stop();
    if (stateStore) stateStore.stopTimers();
    if (conversationSync) conversationSync.stop();
    if (transcriptTailer) transcriptTailer.closeAll();
    closeBridge();
    if (hookServer) await hookServer.stop();
  });
}
