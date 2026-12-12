"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agyPet", {
  // Initial bootstrap & state
  getBootstrap: () => ipcRenderer.invoke("pet:bootstrap"),
  getPets: () => ipcRenderer.invoke("pet:list"),
  setActivePet: (petId) => ipcRenderer.invoke("pet:set-active", petId),
  deletePet: (petId) => ipcRenderer.invoke("pet:delete", petId),

  // Importers / exporters
  pickAndImportFile: () => ipcRenderer.invoke("pet:pick-file"),
  pickAndImportFolder: () => ipcRenderer.invoke("pet:pick-folder"),
  pickAndImportArchive: () => ipcRenderer.invoke("pet:pick-archive"),
  importDroppedPath: (filePath) => ipcRenderer.invoke("pet:import-path", filePath),
  exportPetArchive: (petId) => ipcRenderer.invoke("pet:export-archive", petId),

  // Config & sizing
  updateConfig: (patch) => ipcRenderer.invoke("config:update", patch),
  saveNormalizedPosition: (pos) => ipcRenderer.invoke("window:save-position", pos),

  // Bubble actions
  dismissBubble: (conversationId) => ipcRenderer.invoke("bubble:dismiss", conversationId),
  focusProject: (bubble) => ipcRenderer.invoke("bubble:focus-project", bubble),

  // Overlay window controls
  setIgnoreMouseEvents: (ignore) => ipcRenderer.send("overlay:ignore-mouse", ignore),
  moveOverlayBy: (dx, dy) => ipcRenderer.send("overlay:move-by", { dx, dy }),
  endOverlayDrag: () => ipcRenderer.invoke("overlay:end-drag"),
  openContextMenu: () => ipcRenderer.send("overlay:context-menu"),
  openSettings: () => ipcRenderer.send("window:open-settings"),
  triggerPetInteraction: (state) => ipcRenderer.send("pet:interact", state),

  // Subscriptions
  onStateUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("state:update", handler);
    return () => ipcRenderer.removeListener("state:update", handler);
  },
  onConfigUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("config:update", handler);
    return () => ipcRenderer.removeListener("config:update", handler);
  },
  onPetsUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("pets:update", handler);
    return () => ipcRenderer.removeListener("pets:update", handler);
  },
  onResizeModeToggle: (cb) => {
    const handler = (_e, enabled) => cb(enabled);
    ipcRenderer.on("overlay:resize-mode", handler);
    return () => ipcRenderer.removeListener("overlay:resize-mode", handler);
  }
});
