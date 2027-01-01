"use strict";

const http = require("node:http");

/**
 * Fallback reconciler against Antigravity's local ConversationService Connect RPC.
 * Ensures bubbles never get stuck in "running" if Antigravity crashes or misses a Stop hook.
 */
class ConversationSync {
  constructor(stateStore) {
    this.stateStore = stateStore;
    this._timer = null;
    this._pending = new Map();
  }

  start(intervalMs = 15000) {
    if (this._timer) return;
    this._timer = setInterval(() => this.syncOnce(), intervalMs);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    this._pending.clear();
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  async syncConversation(conversationId) {
    const { lsAddress, csrfToken } = this.stateStore.lsCredentials;
    const project = this.stateStore.projects.get(conversationId);
    if (!lsAddress || !project) return;
    const { revision, updatedAt, dismissed } = project;
    const request = Symbol();
    this._pending.set(conversationId, request);
    try {
      const res = await this._callRpc(lsAddress, csrfToken, "GetConversation", {
        conversationId
      });
      const conv = res?.conversation || res;
      if (this._pending.get(conversationId) !== request || !conv || (conv.id && conv.id !== conversationId)) return;
      // Creation metadata is immutable, even if the RPC still describes a previous turn.
      const stale = Date.parse(conv.state?.updateTime) < updatedAt ||
        this.stateStore.projects.get(conversationId)?.dismissed !== dismissed;
      this.stateStore.applyConversationSync(conversationId, {
        projectId: conv.metadata?.projectId,
        rootConversationId: conv.metadata?.rootConversationId,
        runState: stale ? undefined : conv.state?.runState,
        // updateTime refers to run state, not the saved conversation title.
        title: stale ? (!project.conversationTitle && conv.metadata?.rootConversationId ? conv.annotations?.title : "")
          : conv.annotations?.title || String(conv.state?.summary || "").slice(0, 36)
      }, revision);
    } catch {
      // Ignore transient RPC failures
    } finally {
      if (this._pending.get(conversationId) === request) this._pending.delete(conversationId);
    }
  }

  async syncOnce() {
    const { lsAddress } = this.stateStore.lsCredentials;
    if (!lsAddress) return;

    const ids = [];
    for (const p of this.stateStore.projects.values()) {
      if (p.status === "running" || p.status === "waiting_approval" || !p.workspacePath || !p.projectId) {
        ids.push(p.conversationId);
      }
    }
    for (const id of ids) {
      await this.syncConversation(id);
    }
  }

  _callRpc(lsAddress, csrfToken, method, bodyObj) {
    return new Promise((resolve, reject) => {
      const [rawHost, portStr] = lsAddress.split(":");
      const host = !rawHost || rawHost === "localhost" ? "127.0.0.1" : rawHost;
      const port = Number(portStr) || 5387;
      const body = Buffer.from(JSON.stringify(bodyObj), "utf8");
      const req = http.request(
        {
          hostname: host,
          port,
          path: `/product.v1.ConversationService/${method}`,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrfToken || "",
            "Content-Length": body.length
          },
          timeout: 2000
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            if (res.statusCode && res.statusCode >= 400) {
              return reject(new Error(`HTTP ${res.statusCode}`));
            }
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (e) {
              reject(e);
            }
          });
        }
      );
      req.on("error", reject);
      req.on("timeout", () => {
        req.destroy();
        reject(new Error("RPC timeout"));
      });
      req.write(body);
      req.end();
    });
  }
}

module.exports = { ConversationSync };
