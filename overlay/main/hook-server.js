"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

class HookServer {
  constructor({
    port = 47821,
    dataDir = "",
    token,
    stateStore,
    transcriptTailer,
    conversationSync,
    petManager,
    configStore,
    onOpenSettings,
    onPetsChanged,
    onReload,
    onShutdown
  }) {
    this.port = port;
    this.dataDir = dataDir || configStore?.dataDir || "";
    this.token = token !== undefined ? token : crypto.randomBytes(24).toString("hex");
    this.runtimeFile = this.dataDir ? path.join(this.dataDir, "runtime.json") : "";
    this.stateStore = stateStore;
    this.transcriptTailer = transcriptTailer;
    this.conversationSync = conversationSync || null;
    this.petManager = petManager;
    this.configStore = configStore;
    this.onOpenSettings = onOpenSettings || (() => {});
    this.onPetsChanged = onPetsChanged || (() => {});
    this.onReload = onReload || (() => {});
    this.onShutdown = onShutdown || (() => {});
    this.server = null;
  }

  _writeRuntimeInfo() {
    if (!this.runtimeFile) return;
    try {
      fs.mkdirSync(path.dirname(this.runtimeFile), { recursive: true });
      const payload = JSON.stringify(
        {
          port: this.port,
          token: this.token,
          pid: process.pid,
          updatedAt: Date.now()
        },
        null,
        2
      );
      const tmp = `${this.runtimeFile}.tmp`;
      fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, this.runtimeFile);
    } catch {
      // Non-fatal
    }
  }

  _removeRuntimeInfo() {
    if (!this.runtimeFile) return;
    try {
      if (fs.existsSync(this.runtimeFile)) {
        const current = JSON.parse(fs.readFileSync(this.runtimeFile, "utf8"));
        if (current.pid === process.pid) {
          fs.unlinkSync(this.runtimeFile);
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  _listenOn(bindPort) {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this._handle(req, res));
      srv.once("error", reject);
      srv.listen(bindPort, "127.0.0.1", () => {
        srv.removeListener("error", reject);
        this.server = srv;
        const addr = srv.address();
        this.port = typeof addr === "object" && addr ? addr.port : bindPort;
        this._writeRuntimeInfo();
        resolve(this.port);
      });
    });
  }

  async start() {
    try {
      return await this._listenOn(this.port);
    } catch (err) {
      // Dynamic port fallback when default 47821 is occupied by another app
      if (err && err.code === "EADDRINUSE" && this.port !== 0) {
        return await this._listenOn(0);
      }
      throw err;
    }
  }

  stop() {
    return new Promise((resolve) => {
      this._removeRuntimeInfo();
      if (!this.server) return resolve();
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }

  _isAuthorized(req) {
    if (!this.token) return true;
    const provided = String(req.headers["x-agy-pet-token"] || "");
    if (!provided || provided.length !== this.token.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(this.token, "utf8"));
    } catch {
      return false;
    }
  }

  _sendJson(res, statusCode, obj) {
    const body = Buffer.from(JSON.stringify(obj), "utf8");
    res.writeHead(statusCode, {
      "Content-Type": "application/json",
      "Content-Length": body.length
    });
    res.end(body);
  }

  _readJson(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size > 2 * 1024 * 1024) {
          req.destroy();
          return reject(new Error("Payload too large"));
        }
        chunks.push(c);
      });
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        if (!raw) return resolve({});
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          reject(e);
        }
      });
      req.on("error", reject);
    });
  }

  async _handle(req, res) {
    const url = (req.url || "/").split("?")[0];

    // Public read-only health probe
    if (req.method === "GET" && url === "/health") {
      const cfg = this.configStore.get();
      return this._sendJson(res, 200, {
        ok: true,
        port: this.port,
        authRequired: Boolean(this.token),
        activePetId: cfg.activePetId,
        petCount: this.petManager.listPets().length,
        activeBubbles: this.stateStore.getVisibleBubbles().length
      });
    }

    // All state reads & mutating endpoints require local runtime token
    if (!this._isAuthorized(req)) {
      return this._sendJson(res, 401, { ok: false, error: "Unauthorized" });
    }

    if (req.method === "GET" && url === "/v1/state") {
      return this._sendJson(res, 200, {
        state: this.stateStore.getSnapshot(),
        config: this.configStore.get()
      });
    }

    if (req.method === "POST" && url === "/v1/hook-event") {
      try {
        const body = await this._readJson(req);
        const project = this.stateStore.handleHookEnvelope(body);
        if (project?.transcriptPath) {
          this.transcriptTailer.watch(project.conversationId, project.transcriptPath);
        }
        if (project && this.conversationSync && (!project.conversationTitle || !project.workspacePath || !project.projectId)) {
          this.conversationSync.syncConversation(project.conversationId).catch(() => {});
        }
        return this._sendJson(res, 200, { ok: true, petState: this.stateStore.resolvePetState() });
      } catch (e) {
        return this._sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (req.method === "POST" && url === "/v1/dismiss") {
      try {
        const body = await this._readJson(req);
        const ok = this.stateStore.dismissBubble(body.conversationId);
        return this._sendJson(res, 200, { ok });
      } catch (e) {
        return this._sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (req.method === "POST" && url === "/v1/clear") {
      this.stateStore.clearAll();
      return this._sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url === "/v1/import-folder") {
      try {
        const body = await this._readJson(req);
        const pet = this.petManager.importFolder(body.folderPath, body.name);
        if (body.activate !== false) {
          this.configStore.update({ activePetId: pet.id });
        }
        this.onPetsChanged();
        return this._sendJson(res, 200, { ok: true, pet });
      } catch (e) {
        return this._sendJson(res, 400, { ok: false, error: e.message });
      }
    }

    if (req.method === "POST" && url === "/v1/open-settings") {
      this.onOpenSettings();
      return this._sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url === "/v1/reload") {
      this.onReload();
      return this._sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url === "/v1/shutdown") {
      this._sendJson(res, 200, { ok: true });
      setTimeout(() => this.onShutdown(), 60);
      return;
    }

    this._sendJson(res, 404, { ok: false, error: "Not found" });
  }
}

module.exports = { HookServer };
