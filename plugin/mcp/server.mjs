#!/usr/bin/env node
/**
 * Antigravity Built-in MCP App Server for agy-pet (v2).
 *
 * When the agy-pet plugin is enabled in Antigravity:
 * 1. Registers a native Antigravity sidebar ("global") & side-pane ("aux_pane") Pet Studio UI.
 * 2. Lets users import custom pets (PNG/GIF/WebP/APNG/SVG or .agypet), resize pets,
 *    configure bubbles/privacy/sound, and toggle the desktop floating pet right inside Antigravity.
 * 3. Automatically starts/syncs the desktop floating overlay (no external .bat needed).
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve repository root dynamically via AGY_PET_ROOT (stamped by install-plugin.ps1)
// or relative to __dirname when running directly from the repo checkout.
const REAL_DIR = fs.realpathSync(__dirname);
const CANDIDATE_ROOT = path.resolve(REAL_DIR, "..", "..");
const PROJECT_ROOT = process.env.AGY_PET_ROOT
  ? path.resolve(process.env.AGY_PET_ROOT)
  : CANDIDATE_ROOT;
if (!fs.existsSync(path.join(PROJECT_ROOT, "overlay", "package.json"))) {
  throw new Error(
    `Unable to locate agy-pet overlay directory under "${PROJECT_ROOT}". ` +
    `Run install-plugin.ps1 from your repository root or set AGY_PET_ROOT.`
  );
}
const OVERLAY_DIR = path.join(PROJECT_ROOT, "overlay");
const OVERLAY_NODE_MODULES = path.join(OVERLAY_DIR, "node_modules");
const require = createRequire(path.join(OVERLAY_DIR, "package.json"));

const { Server } = require(path.join(OVERLAY_NODE_MODULES, "@modelcontextprotocol/sdk/dist/cjs/server/index.js"));
const { StdioServerTransport } = require(path.join(OVERLAY_NODE_MODULES, "@modelcontextprotocol/sdk/dist/cjs/server/stdio.js"));
const {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema
} = require(path.join(OVERLAY_NODE_MODULES, "@modelcontextprotocol/sdk/dist/cjs/types.js"));

const { ConfigStore } = require(path.join(OVERLAY_DIR, "main", "config-store.js"));
const { PetManager, inferStateFromFilename, sanitizeId } = require(path.join(OVERLAY_DIR, "main", "pet-manager.js"));

const DATA_DIR = process.env.AGY_PET_DATA || path.join(PROJECT_ROOT, "data");
const TEMP_DIR = path.join(PROJECT_ROOT, ".cache", "tmp");
const STUDIO_HTML_PATH = path.join(REAL_DIR, "dist", "studio.html");
const APP_URI = "ui://agy-pet/studio.html";

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(TEMP_DIR, { recursive: true });

const configStore = new ConfigStore(DATA_DIR);
const petManager = new PetManager(DATA_DIR);

const MIME_MAP = {
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".apng": "image/apng",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml"
};

function fileToDataUrl(absPath) {
  try {
    if (!absPath || !fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (stat.size > 4 * 1024 * 1024) return null;
    const ext = path.extname(absPath).toLowerCase();
    const mime = MIME_MAP[ext] || "application/octet-stream";
    const b64 = fs.readFileSync(absPath).toString("base64");
    return `data:${mime};base64,${b64}`;
  } catch {
    return null;
  }
}

function serializePetForApp(pet) {
  const petRoot = path.join(petManager.petsDir, pet.id);
  const previewSrc = pet.states?.idle?.src || Object.values(pet.states || {})[0]?.src;
  const previewDataUrl = previewSrc ? fileToDataUrl(path.resolve(petRoot, previewSrc)) : null;
  return {
    id: pet.id,
    name: pet.name,
    availableStates: pet.availableStates,
    baseSize: pet.baseSize,
    renderer: pet.renderer,
    previewDataUrl
  };
}

function readOverlayRuntime() {
  const runtimePath = path.join(DATA_DIR, "runtime.json");
  try {
    if (fs.existsSync(runtimePath)) {
      const info = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
      if (info && info.port) {
        return { port: Number(info.port), token: String(info.token || "") };
      }
    }
  } catch {
    // Fallback to config port
  }
  const cfg = configStore.reload();
  return { port: cfg.port || 47821, token: "" };
}

function callOverlayHttp(method, urlPath, bodyObj) {
  const { port, token } = readOverlayRuntime();
  return new Promise((resolve) => {
    const body = bodyObj ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;
    const headers = {};
    if (body) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = body.length;
    }
    if (token) {
      headers["X-Agy-Pet-Token"] = token;
    }
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        headers,
        timeout: 600
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            resolve({ ok: true, data: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
          } catch {
            resolve({ ok: true, data: {} });
          }
        });
      }
    );
    req.on("error", () => resolve({ ok: false }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false });
    });
    if (body) req.write(body);
    req.end();
  });
}

async function isOverlayRunning() {
  const res = await callOverlayHttp("GET", "/health");
  return Boolean(res.ok && res.data?.ok);
}

async function ensureOverlayRunning() {
  if (await isOverlayRunning()) {
    await callOverlayHttp("POST", "/v1/reload");
    return true;
  }
  const electronExe = path.join(OVERLAY_NODE_MODULES, "electron", "dist", "electron.exe");
  if (!fs.existsSync(electronExe)) return false;

  const child = spawn(electronExe, [OVERLAY_DIR, "--no-auto-settings"], {
    cwd: OVERLAY_DIR,
    detached: true,
    stdio: "ignore",
    windowsHide: false,
    env: {
      ...process.env,
      AGY_PET_DATA: DATA_DIR,
      TEMP: TEMP_DIR,
      TMP: TEMP_DIR
    }
  });
  child.unref();

  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isOverlayRunning()) return true;
  }
  return false;
}

async function buildPayload() {
  const cfg = configStore.reload();
  const pets = petManager.listPets().map(serializePetForApp);
  const running = await isOverlayRunning();
  let liveBubbles = [];
  if (running) {
    const st = await callOverlayHttp("GET", "/v1/state");
    liveBubbles = st.data?.state?.bubbles || [];
  }
  return {
    config: cfg,
    pets,
    overlayRunning: running,
    bubbles: liveBubbles,
    dataDir: DATA_DIR
  };
}

function importUploadedFiles({ name, files }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("未收到任何文件");
  }

  // Single .agypet / .zip archive upload
  if (files.length === 1 && /\.(agypet|zip)$/i.test(files[0].filename || "")) {
    const tmpArchive = path.join(TEMP_DIR, `upload-${Date.now()}-${path.basename(files[0].filename)}`);
    fs.writeFileSync(tmpArchive, Buffer.from(files[0].base64, "base64"));
    try {
      return petManager.importArchive(tmpArchive, name || undefined);
    } finally {
      fs.rmSync(tmpArchive, { force: true });
    }
  }

  // Multi-file or single image upload
  const tmpFolder = path.join(TEMP_DIR, `upload-dir-${Date.now()}`);
  fs.mkdirSync(tmpFolder, { recursive: true });
  try {
    for (const f of files) {
      const safeName = path.basename(f.filename || "idle.png");
      fs.writeFileSync(path.join(tmpFolder, safeName), Buffer.from(f.base64, "base64"));
    }
    const inferredName =
      (name && name.trim()) ||
      path.basename(files[0].filename || "custom-pet", path.extname(files[0].filename || ".png"));
    return petManager.importFolder(tmpFolder, inferredName);
  } finally {
    fs.rmSync(tmpFolder, { recursive: true, force: true });
  }
}

const server = new Server(
  { name: "agy-pet", version: "2.0.0" },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: "Pet Studio",
      description: "Minimalist cool-toned desktop pet manager built into Antigravity",
      mimeType: "text/html;profile=mcp-app",
      _meta: {
        ui: {
          prefersBorder: false
        }
      }
    }
  ]
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`Unknown resource: ${req.params.uri}`);
  }
  const html = fs.existsSync(STUDIO_HTML_PATH)
    ? fs.readFileSync(STUDIO_HTML_PATH, "utf8")
    : "<!doctype html><html><body>Studio bundle missing. Run build-app.mjs.</body></html>";
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: "text/html;profile=mcp-app",
        text: html
      }
    ]
  };
});

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Pet" },
      { type: "global", title: "Pet" }
    ]
  }
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] }
};

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "open_pet_studio",
      title: "Pet",
      description: "Open the built-in Antigravity Pet Studio to import custom pets, adjust size, and control the desktop companion overlay.",
      inputSchema: { type: "object", properties: {} },
      _meta: PANE_META
    },
    {
      name: "app_get_state",
      description: "Read current pets, config, and overlay status",
      inputSchema: { type: "object", properties: {} },
      _meta: APP_ONLY_META
    },
    {
      name: "app_import_pet_files",
      description: "Import custom pet image(s) or .agypet archive from the built-in UI",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          files: {
            type: "array",
            items: {
              type: "object",
              properties: {
                filename: { type: "string" },
                base64: { type: "string" }
              },
              required: ["filename", "base64"]
            }
          }
        },
        required: ["files"]
      },
      _meta: APP_ONLY_META
    },
    {
      name: "app_set_active_pet",
      description: "Set active custom pet",
      inputSchema: {
        type: "object",
        properties: { petId: { type: ["string", "null"] } }
      },
      _meta: APP_ONLY_META
    },
    {
      name: "app_delete_pet",
      description: "Delete a custom pet",
      inputSchema: {
        type: "object",
        properties: { petId: { type: "string" } },
        required: ["petId"]
      },
      _meta: APP_ONLY_META
    },
    {
      name: "app_update_config",
      description: "Update pet size, bubble, or behavior config",
      inputSchema: {
        type: "object",
        properties: { patch: { type: "object" } },
        required: ["patch"]
      },
      _meta: APP_ONLY_META
    },
    {
      name: "app_toggle_overlay",
      description: "Start or stop the desktop floating pet overlay",
      inputSchema: {
        type: "object",
        properties: { enabled: { type: "boolean" } },
        required: ["enabled"]
      },
      _meta: APP_ONLY_META
    }
  ]
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;

  if (name === "open_pet_studio" || name === "app_get_state") {
    const payload = await buildPayload();
    return {
      content: [
        {
          type: "text",
          text: payload.config.activePetId
            ? `Pet Studio ready (active pet: ${payload.config.activePetId}, overlay: ${payload.overlayRunning ? "running" : "stopped"}).`
            : "Pet Studio ready. No custom pet imported yet."
        }
      ],
      structuredContent: payload
    };
  }

  if (name === "app_import_pet_files") {
    const pet = importUploadedFiles(args);
    configStore.update({ activePetId: pet.id });
    await ensureOverlayRunning();
    const payload = await buildPayload();
    return {
      content: [{ type: "text", text: `Imported pet: ${pet.name}` }],
      structuredContent: { ...payload, importedPetId: pet.id }
    };
  }

  if (name === "app_set_active_pet") {
    const petId = args.petId || null;
    configStore.update({ activePetId: petId });
    if (petId) {
      await ensureOverlayRunning();
    } else {
      await callOverlayHttp("POST", "/v1/reload");
    }
    const payload = await buildPayload();
    return {
      content: [{ type: "text", text: petId ? `Active pet: ${petId}` : "Pet deactivated" }],
      structuredContent: payload
    };
  }

  if (name === "app_delete_pet") {
    petManager.deletePet(args.petId);
    const cfg = configStore.reload();
    if (cfg.activePetId === args.petId) {
      configStore.update({ activePetId: null });
    }
    await callOverlayHttp("POST", "/v1/reload");
    const payload = await buildPayload();
    return {
      content: [{ type: "text", text: `Deleted pet: ${args.petId}` }],
      structuredContent: payload
    };
  }

  if (name === "app_update_config") {
    configStore.update(args.patch || {});
    await callOverlayHttp("POST", "/v1/reload");
    const payload = await buildPayload();
    return {
      content: [{ type: "text", text: "Config updated" }],
      structuredContent: payload
    };
  }

  if (name === "app_toggle_overlay") {
    if (args.enabled) {
      await ensureOverlayRunning();
    } else {
      await callOverlayHttp("POST", "/v1/shutdown");
      await new Promise((r) => setTimeout(r, 200));
    }
    const payload = await buildPayload();
    return {
      content: [{ type: "text", text: payload.overlayRunning ? "Overlay started" : "Overlay stopped" }],
      structuredContent: payload
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Auto-boot desktop overlay silently if user already has a custom pet configured
  const cfg = configStore.reload();
  if (cfg.activePetId && petManager.getPet(cfg.activePetId)) {
    ensureOverlayRunning().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
