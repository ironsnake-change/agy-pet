import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { PetManager } = require("../overlay/main/pet-manager.js");
const { ConfigStore } = require("../overlay/main/config-store.js");

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

test("Requirement 1: fresh installation has zero default pets and activePetId is null", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pet-mgr-"));
  try {
    const cfgStore = new ConfigStore(tmpRoot);
    const petMgr = new PetManager(tmpRoot);
    assert.equal(cfgStore.get().activePetId, null);
    assert.equal(petMgr.listPets().length, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Requirement 1 & Phase 3: folder import, state auto-mapping, .agypet export and re-import", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pet-pack-"));
  const srcFolder = path.join(tmpRoot, "raw-cat");
  const exportFile = path.join(tmpRoot, "cat.agypet");
  fs.mkdirSync(srcFolder, { recursive: true });
  fs.writeFileSync(path.join(srcFolder, "idle.png"), TINY_PNG);
  fs.writeFileSync(path.join(srcFolder, "working.png"), TINY_PNG);
  fs.writeFileSync(path.join(srcFolder, "done.png"), TINY_PNG);

  try {
    const petMgr = new PetManager(path.join(tmpRoot, "data"));
    const imported = petMgr.importFolder(srcFolder, "My Custom Cat");
    assert.equal(imported.name, "My Custom Cat");
    assert.ok(imported.availableStates.includes("idle"));
    assert.ok(imported.availableStates.includes("working"));
    assert.ok(imported.availableStates.includes("done"));

    // Export to .agypet and re-import
    petMgr.exportArchive(imported.id, exportFile);
    assert.ok(fs.existsSync(exportFile));

    const reimported = petMgr.importArchive(exportFile, "Cloned Cat");
    assert.equal(reimported.name, "Cloned Cat");
    assert.equal(petMgr.listPets().length, 2);

    assert.equal(petMgr.deletePet(reimported.id), true);
    assert.equal(petMgr.listPets().length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
