"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const AdmZip = require("adm-zip");
const { STATE_FALLBACK_CHAIN } = require("./state-store");

const IMAGE_EXTS = new Set([".png", ".gif", ".webp", ".apng", ".jpg", ".jpeg", ".svg"]);

const STATE_NAME_ALIASES = {
  idle: ["idle", "stand", "default", "normal", "rest", "wait"],
  sleep: ["sleep", "sleeping", "zzz", "nap"],
  wake: ["wake", "wakeup", "hello", "wave", "start"],
  thinking: ["thinking", "think", "ponder", "loading"],
  reading: ["reading", "read", "search", "book", "inspect"],
  working: ["working", "work", "typing", "type", "code", "coding", "run", "busy"],
  waiting_approval: ["waiting_approval", "approval", "waiting", "alert", "knock", "ask"],
  done: ["done", "complete", "completed", "celebrate", "happy", "success", "finish"],
  error: ["error", "fail", "failed", "dizzy", "sweat", "sad", "warn"],
  drag: ["drag", "dragging", "lift", "grab"],
  click: ["click", "pet", "pat", "poke", "tap"]
};

function sanitizeId(raw) {
  const cleaned = String(raw || "custom-pet")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || `pet-${Date.now()}`;
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function inferStateFromFilename(filename) {
  const base = path.basename(filename, path.extname(filename)).toLowerCase();
  for (const [state, aliases] of Object.entries(STATE_NAME_ALIASES)) {
    if (aliases.some((a) => base === a || base.startsWith(`${a}_`) || base.startsWith(`${a}-`))) {
      return state;
    }
  }
  return null;
}

class PetManager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.petsDir = path.join(dataDir, "pets");
    fs.mkdirSync(this.petsDir, { recursive: true });
  }

  /**
   * Lists all user-imported custom pets. Returns [] on fresh install (no default pet).
   */
  listPets() {
    if (!fs.existsSync(this.petsDir)) return [];
    const results = [];
    for (const entry of fs.readdirSync(this.petsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pet = this.getPet(entry.name);
      if (pet) results.push(pet);
    }
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  getPet(petId) {
    if (!petId) return null;
    const petRoot = path.join(this.petsDir, petId);
    const manifestPath = path.join(petRoot, "pet.json");
    if (!fs.existsSync(manifestPath)) return null;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      return this._hydrateManifest(petId, petRoot, manifest);
    } catch {
      return null;
    }
  }

  _hydrateManifest(petId, petRoot, manifest) {
    const resolvedStates = {};
    const rawStates = manifest.states || {};
    for (const [stateName, cfg] of Object.entries(rawStates)) {
      if (!cfg || !cfg.src) continue;
      const absPath = path.resolve(petRoot, cfg.src);
      if (!absPath.startsWith(path.resolve(petRoot))) continue;
      if (!fs.existsSync(absPath)) continue;
      resolvedStates[stateName] = {
        ...cfg,
        url: pathToFileURL(absPath).href
      };
    }

    const resolvedLayers = {};
    const rawLayers = manifest.layers || {};
    for (const [layerName, cfg] of Object.entries(rawLayers)) {
      if (!cfg || !cfg.src) continue;
      const absPath = path.resolve(petRoot, cfg.src);
      if (!absPath.startsWith(path.resolve(petRoot))) continue;
      if (!fs.existsSync(absPath)) continue;
      resolvedLayers[layerName] = {
        ...cfg,
        url: pathToFileURL(absPath).href
      };
    }

    const previewState = resolvedStates.idle || Object.values(resolvedStates)[0] || null;

    return {
      schemaVersion: manifest.schemaVersion || 1,
      id: petId,
      name: manifest.name || petId,
      author: manifest.author || "user",
      renderer: manifest.renderer || "frames",
      pixelated: Boolean(manifest.pixelated ?? manifest.spriteSheet?.pixelated),
      baseSize: {
        width: Number(manifest.baseSize?.width) || 128,
        height: Number(manifest.baseSize?.height) || 128
      },
      bubbleAnchor: {
        offsetX: Number(manifest.bubbleAnchor?.offsetX) || 0,
        offsetY: Number.isFinite(manifest.bubbleAnchor?.offsetY) ? manifest.bubbleAnchor.offsetY : -8
      },
      spriteSheet: manifest.spriteSheet || null,
      live2dLite: manifest.live2dLite || null,
      layers: resolvedLayers,
      states: resolvedStates,
      availableStates: Object.keys(resolvedStates),
      previewUrl: previewState ? previewState.url : null,
      fallbackChain: STATE_FALLBACK_CHAIN
    };
  }

  /**
   * Import a single image/GIF/WebP file as a custom pet (procedural CSS motion handles states).
   */
  importSingleFile(filePath, customName) {
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error("File not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    if (!IMAGE_EXTS.has(ext)) {
      throw new Error(`Unsupported image format: ${ext}`);
    }
    const baseName = customName || path.basename(filePath, ext);
    const id = this._uniqueId(sanitizeId(baseName));
    const targetDir = path.join(this.petsDir, id);
    const assetsDir = path.join(targetDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    const destFile = `idle${ext}`;
    fs.copyFileSync(filePath, path.join(assetsDir, destFile));

    const manifest = {
      schemaVersion: 1,
      id,
      name: baseName,
      author: "user",
      renderer: "frames",
      baseSize: { width: 128, height: 128 },
      bubbleAnchor: { offsetX: 0, offsetY: -8 },
      pixelated: false,
      states: {
        idle: { src: `assets/${destFile}`, loop: true }
      }
    };
    fs.writeFileSync(path.join(targetDir, "pet.json"), JSON.stringify(manifest, null, 2), "utf8");
    return this.getPet(id);
  }

  /**
   * Import a folder containing either pet.json + assets OR raw state-named image files.
   */
  importFolder(folderPath, customName) {
    if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      throw new Error("Folder not found");
    }

    const existingManifestPath = path.join(folderPath, "pet.json");
    if (fs.existsSync(existingManifestPath)) {
      const rawManifest = JSON.parse(fs.readFileSync(existingManifestPath, "utf8"));
      const id = this._uniqueId(sanitizeId(customName || rawManifest.id || path.basename(folderPath)));
      const targetDir = path.join(this.petsDir, id);
      copyDirRecursive(folderPath, targetDir);
      rawManifest.id = id;
      if (customName) rawManifest.name = customName;
      fs.writeFileSync(path.join(targetDir, "pet.json"), JSON.stringify(rawManifest, null, 2), "utf8");
      const pet = this.getPet(id);
      if (!pet || pet.availableStates.length === 0) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        throw new Error("pet.json has no valid state assets");
      }
      return pet;
    }

    // Auto-discover image files in folder (and optional assets/ subfolder)
    const candidates = [];
    const scanDirs = [folderPath];
    const subAssets = path.join(folderPath, "assets");
    if (fs.existsSync(subAssets) && fs.statSync(subAssets).isDirectory()) {
      scanDirs.push(subAssets);
    }

    for (const dir of scanDirs) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (IMAGE_EXTS.has(ext)) {
          candidates.push(path.join(dir, entry.name));
        }
      }
    }

    if (candidates.length === 0) {
      throw new Error("No supported image/GIF/WebP files found in folder");
    }

    const displayName = customName || path.basename(folderPath);
    const id = this._uniqueId(sanitizeId(displayName));
    const targetDir = path.join(this.petsDir, id);
    const assetsDir = path.join(targetDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });

    const states = {};
    for (const srcFile of candidates) {
      const fileName = path.basename(srcFile);
      fs.copyFileSync(srcFile, path.join(assetsDir, fileName));
      const inferred = inferStateFromFilename(fileName);
      if (inferred && !states[inferred]) {
        states[inferred] = {
          src: `assets/${fileName}`,
          loop: inferred !== "done" && inferred !== "error" && inferred !== "wake" && inferred !== "click"
        };
      }
    }

    // Guarantee at least `idle` exists by falling back to first image
    if (!states.idle) {
      const firstFile = path.basename(candidates[0]);
      states.idle = { src: `assets/${firstFile}`, loop: true };
    }

    const manifest = {
      schemaVersion: 1,
      id,
      name: displayName,
      author: "user",
      renderer: "frames",
      baseSize: { width: 128, height: 128 },
      bubbleAnchor: { offsetX: 0, offsetY: -8 },
      pixelated: false,
      states
    };

    fs.writeFileSync(path.join(targetDir, "pet.json"), JSON.stringify(manifest, null, 2), "utf8");
    return this.getPet(id);
  }

  /**
   * Import a .agypet or .zip archive into data/pets/<id>.
   */
  importArchive(archivePath, customName) {
    if (!archivePath || !fs.existsSync(archivePath)) {
      throw new Error("Archive not found");
    }
    const tmpDir = path.join(this.dataDir, `.extract-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const zip = new AdmZip(archivePath);
      zip.extractAllTo(tmpDir, true);

      // If archive has a single top-level folder, descend into it
      let root = tmpDir;
      const entries = fs.readdirSync(tmpDir, { withFileTypes: true });
      if (entries.length === 1 && entries[0].isDirectory()) {
        root = path.join(tmpDir, entries[0].name);
      }
      const fallbackName = customName || path.basename(archivePath, path.extname(archivePath));
      return this.importFolder(root, fallbackName);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /**
   * Export an existing pet pack as a portable .agypet archive.
   */
  exportArchive(petId, outputPath) {
    const petRoot = path.join(this.petsDir, petId);
    if (!fs.existsSync(petRoot)) {
      throw new Error(`Pet not found: ${petId}`);
    }
    const zip = new AdmZip();
    zip.addLocalFolder(petRoot);
    zip.writeZip(outputPath);
    return outputPath;
  }

  deletePet(petId) {
    const petRoot = path.join(this.petsDir, petId);
    if (!fs.existsSync(petRoot)) return false;
    fs.rmSync(petRoot, { recursive: true, force: true });
    return true;
  }

  _uniqueId(baseId) {
    if (!fs.existsSync(path.join(this.petsDir, baseId))) return baseId;
    let i = 2;
    while (fs.existsSync(path.join(this.petsDir, `${baseId}-${i}`))) {
      i++;
    }
    return `${baseId}-${i}`;
  }
}

module.exports = {
  PetManager,
  inferStateFromFilename,
  sanitizeId
};
