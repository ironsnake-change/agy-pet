"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_DATA_DIR = path.resolve(__dirname, "..", "..", "data");

function getDataDir() {
  const dir = process.env.AGY_PET_DATA
    ? path.resolve(process.env.AGY_PET_DATA)
    : DEFAULT_DATA_DIR;
  fs.mkdirSync(path.join(dir, "pets"), { recursive: true });
  return dir;
}

function getDefaultConfig() {
  return {
    schemaVersion: 1,
    activePetId: null, // Requirement 1: no default pet
    scale: 1.0,        // Requirement 8: 0.4 ~ 2.5
    position: {
      monitorId: "primary",
      normX: 0.88,
      normY: 0.82
    },
    bubble: {
      maxWidthPx: 280,
      maxLines: 2,
      maxCollapsedLayers: 3,
      privacyMode: false,
      autoDismissOnFocus: true,
      resurfaceOnComplete: true,
      stripPrefixPatterns: []
    },
    behavior: {
      idleToSleepSec: 600,
      approvalWaitSec: 4,
      hideOnFullscreen: true,
      keepAboveFullscreen: false,
      soundEnabled: false,
      snapToEdges: true,
      alwaysOnTop: true
    },
    hotkeyToggle: "Alt+Shift+P",
    port: Number(process.env.AGY_PET_PORT || 47821)
  };
}

function deepMerge(target, source) {
  if (!source || typeof source !== "object") return target;
  const out = { ...target };
  for (const key of Object.keys(source)) {
    const val = source[key];
    if (
      val &&
      typeof val === "object" &&
      !Array.isArray(val) &&
      target[key] &&
      typeof target[key] === "object" &&
      !Array.isArray(target[key])
    ) {
      out[key] = deepMerge(target[key], val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

class ConfigStore {
  constructor(dataDir = getDataDir()) {
    this.dataDir = dataDir;
    fs.mkdirSync(path.join(this.dataDir, "pets"), { recursive: true });
    this.configPath = path.join(this.dataDir, "config.json");
    this.config = this._load();
  }

  _load() {
    const defaults = getDefaultConfig();
    if (!fs.existsSync(this.configPath)) {
      this._write(defaults);
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      return deepMerge(defaults, parsed);
    } catch {
      this._write(defaults);
      return defaults;
    }
  }

  _write(cfg) {
    const tmp = `${this.configPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), "utf8");
    fs.renameSync(tmp, this.configPath);
  }

  get() {
    return structuredClone(this.config);
  }

  reload() {
    this.config = this._load();
    return this.get();
  }

  update(patch) {
    // Studio and the overlay are separate processes with independent snapshots.
    this.config = deepMerge(this._load(), patch);
    // Clamp scale safely (Requirement 8)
    this.config.scale = Math.max(0.4, Math.min(2.5, Number(this.config.scale) || 1.0));
    this.config.bubble.maxWidthPx = Math.max(180, Math.min(380, Number(this.config.bubble.maxWidthPx) || 280));
    this.config.bubble.maxLines = Math.max(1, Math.min(4, Number(this.config.bubble.maxLines) || 2));
    this._write(this.config);
    return this.get();
  }
}

module.exports = {
  ConfigStore,
  getDataDir,
  getDefaultConfig
};
