"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { ipcMain, dialog, shell } = require("electron");
const { focusAntigravityWindow } = require("./win32-bridge");

function registerIpcHandlers({
  dataDir,
  configStore,
  petManager,
  stateStore,
  transcriptTailer,
  getHookServer,
  getOverlayWindow,
  broadcast,
  syncVisibility,
  applyOverlayWindowFlags,
  registerHotkey,
  rebuildTrayMenu,
  clampAndSaveOverlayPosition,
  openSettingsWindow,
  popupContextMenu
}) {
  ipcMain.handle("pet:bootstrap", () => {
    const config = configStore.get();
    const pets = petManager.listPets();
    const activePet = config.activePetId ? petManager.getPet(config.activePetId) : null;
    if (config.activePetId && !activePet) {
      configStore.update({ activePetId: null });
    }
    return {
      config: configStore.get(),
      pets,
      activePet,
      state: stateStore.getSnapshot(),
      dataDir,
      port: getHookServer()?.port || config.port
    };
  });

  ipcMain.handle("pet:list", () => petManager.listPets());

  ipcMain.handle("pet:set-active", (_e, petId) => {
    const pet = petId ? petManager.getPet(petId) : null;
    const updated = configStore.update({ activePetId: pet ? pet.id : null });
    broadcast("config:update", updated);
    broadcast("pets:update", { pets: petManager.listPets(), activePet: pet });
    syncVisibility();
    return { config: updated, activePet: pet };
  });

  ipcMain.handle("pet:delete", (_e, petId) => {
    const ok = petManager.deletePet(petId);
    const cfg = configStore.get();
    if (cfg.activePetId === petId) {
      const updated = configStore.update({ activePetId: null });
      broadcast("config:update", updated);
    }
    const pets = petManager.listPets();
    const latestActiveId = configStore.get().activePetId;
    const activePet = latestActiveId ? petManager.getPet(latestActiveId) : null;
    broadcast("pets:update", { pets, activePet });
    syncVisibility();
    return { ok, pets, activePet };
  });

  const handleImportedPet = (pet) => {
    const updated = configStore.update({ activePetId: pet.id });
    const pets = petManager.listPets();
    broadcast("config:update", updated);
    broadcast("pets:update", { pets, activePet: pet });
    syncVisibility();
    return { ok: true, pet, pets, config: updated };
  };

  ipcMain.handle("pet:pick-file", async () => {
    const res = await dialog.showOpenDialog({
      title: "选择自定义宠物图片或动图",
      properties: ["openFile"],
      filters: [{ name: "Images & Animations", extensions: ["png", "gif", "webp", "apng", "jpg", "jpeg", "svg"] }]
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      return handleImportedPet(petManager.importSingleFile(res.filePaths[0]));
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("pet:pick-folder", async () => {
    const res = await dialog.showOpenDialog({
      title: "选择自定义宠物文件夹（含状态图或 pet.json）",
      properties: ["openDirectory"]
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      return handleImportedPet(petManager.importFolder(res.filePaths[0]));
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("pet:pick-archive", async () => {
    const res = await dialog.showOpenDialog({
      title: "导入 .agypet / .zip 宠物包",
      properties: ["openFile"],
      filters: [{ name: "Antigravity Pet Pack", extensions: ["agypet", "zip"] }]
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      return handleImportedPet(petManager.importArchive(res.filePaths[0]));
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("pet:import-path", async (_e, targetPath) => {
    if (!targetPath || !fs.existsSync(targetPath)) {
      return { ok: false, error: "路径不存在" };
    }
    try {
      const stat = fs.statSync(targetPath);
      let pet;
      if (stat.isDirectory()) {
        pet = petManager.importFolder(targetPath);
      } else {
        const ext = path.extname(targetPath).toLowerCase();
        pet = (ext === ".agypet" || ext === ".zip")
          ? petManager.importArchive(targetPath)
          : petManager.importSingleFile(targetPath);
      }
      return handleImportedPet(pet);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("pet:export-archive", async (_e, petId) => {
    const pet = petManager.getPet(petId);
    if (!pet) return { ok: false, error: "未找到该宠物" };
    const res = await dialog.showSaveDialog({
      title: "导出为 .agypet 宠物包",
      defaultPath: `${pet.id}.agypet`,
      filters: [{ name: "Antigravity Pet Pack", extensions: ["agypet"] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      return { ok: true, outputPath: petManager.exportArchive(petId, res.filePath) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle("config:update", (_e, patch) => {
    const prev = configStore.get();
    const updated = configStore.update(patch);
    stateStore.updateOptions({
      idleToSleepSec: updated.behavior.idleToSleepSec,
      approvalWaitSec: updated.behavior.approvalWaitSec,
      resurfaceOnComplete: updated.bubble.resurfaceOnComplete
    });
    if (transcriptTailer) {
      transcriptTailer.setStripPrefixPatterns(updated.bubble?.stripPrefixPatterns || []);
    }
    if (prev.hotkeyToggle !== updated.hotkeyToggle) {
      registerHotkey(updated.hotkeyToggle);
    }
    applyOverlayWindowFlags(updated);
    broadcast("config:update", updated);
    rebuildTrayMenu();
    syncVisibility();
    return updated;
  });

  ipcMain.handle("bubble:dismiss", (_e, conversationId) => ({
    ok: stateStore.dismissBubble(conversationId)
  }));

  ipcMain.handle("bubble:focus-project", async (_e, bubble) => {
    const cfg = configStore.get();
    const result = await focusAntigravityWindow({
      projectName: bubble?.projectName || "",
      workspacePath: bubble?.workspacePath || "",
      conversationId: bubble?.conversationId || ""
    });

    if (!result.ok && bubble?.conversationId) {
      try {
        await shell.openExternal(`antigravity://conversation/${bubble.conversationId}`);
      } catch {}
    }

    if (cfg.bubble?.autoDismissOnFocus && bubble?.status === "completed") {
      stateStore.dismissBubble(bubble.conversationId);
    }
    return result;
  });

  ipcMain.on("overlay:ignore-mouse", (_e, ignore) => {
    const win = getOverlayWindow();
    if (!win || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(Boolean(ignore), ignore ? { forward: true } : undefined);
  });

  ipcMain.on("overlay:move-by", (_e, { dx, dy }) => {
    const win = getOverlayWindow();
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    win.setPosition(Math.round(b.x + dx), Math.round(b.y + dy));
  });

  ipcMain.handle("overlay:end-drag", () => {
    clampAndSaveOverlayPosition();
    return configStore.get().position;
  });

  ipcMain.on("overlay:context-menu", () => popupContextMenu());
  ipcMain.on("window:open-settings", () => openSettingsWindow());
  ipcMain.on("pet:interact", (_e, state) => {
    if (state === "click") stateStore.setTransientPetState("click", 800);
    else if (state === "drag") stateStore.setTransientPetState("drag", 500);
  });
}

module.exports = { registerIpcHandlers };
