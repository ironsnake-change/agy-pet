#!/usr/bin/env node
/**
 * Non-blocking, fail-open hook event forwarder for agy-pet.
 * Reads Antigravity hook JSON payload from stdin, resolves the active overlay
 * port & auth token from data/runtime.json, forwards over 127.0.0.1, and ALWAYS
 * prints valid protojson within <= 180ms so the Antigravity loop never stalls.
 *
 * IMPORTANT: PreToolUse requires {"decision":"allow"} (never empty "{}").
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const TIMEOUT_MS = Number(process.env.AGY_PET_HOOK_TIMEOUT_MS || 150);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveRuntimeTarget() {
  const envPort = process.env.AGY_PET_PORT ? Number(process.env.AGY_PET_PORT) : null;
  const envToken = process.env.AGY_PET_TOKEN || "";
  if (envPort && envToken) {
    return { port: envPort, token: envToken };
  }

  const candidateRuntimeFiles = [];
  if (process.env.AGY_PET_DATA) {
    candidateRuntimeFiles.push(path.join(process.env.AGY_PET_DATA, "runtime.json"));
  }
  if (process.env.AGY_PET_ROOT) {
    candidateRuntimeFiles.push(path.join(process.env.AGY_PET_ROOT, "data", "runtime.json"));
  }

  // Check runtime-link.json stamped by install-plugin.ps1 into the installed plugin folder
  const linkPath = path.resolve(__dirname, "..", "runtime-link.json");
  try {
    if (fs.existsSync(linkPath)) {
      const link = JSON.parse(fs.readFileSync(linkPath, "utf8"));
      if (link.dataDir) candidateRuntimeFiles.push(path.join(link.dataDir, "runtime.json"));
      else if (link.repoRoot) candidateRuntimeFiles.push(path.join(link.repoRoot, "data", "runtime.json"));
    }
  } catch {
    // Ignore malformed link file
  }

  // Fallback when running directly inside repository checkout
  candidateRuntimeFiles.push(path.resolve(__dirname, "..", "..", "data", "runtime.json"));

  for (const rf of candidateRuntimeFiles) {
    try {
      if (!fs.existsSync(rf)) continue;
      const info = JSON.parse(fs.readFileSync(rf, "utf8"));
      if (info && info.port) {
        return {
          port: envPort || Number(info.port),
          token: envToken || String(info.token || "")
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    port: envPort || 47821,
    token: envToken
  };
}

let finished = false;
let isPreToolUse = false;

function finish() {
  if (finished) return;
  finished = true;
  process.stdout.write(isPreToolUse ? '{"decision":"allow"}' : "{}");
  process.exit(0);
}

const hardTimer = setTimeout(finish, TIMEOUT_MS + 60);
hardTimer.unref();

const chunks = [];
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("error", finish);
process.stdin.on("end", () => {
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return finish();

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return finish();
  }

  if (payload?.hookEventName === "PreToolUse") {
    isPreToolUse = true;
  }

  const { port, token } = resolveRuntimeTarget();
  const hostDir = path.basename(process.env.ANTIGRAVITY_APP_DATA_DIR || "").toLowerCase();
  const inLab = hostDir === "agy-lab" || /[\\/]agy lab[\\/]gemini[\\/]/i.test(__dirname);
  const envelope = {
    host: inLab ? "agy-lab" : "antigravity",
    rootConversationId: process.env.ANTIGRAVITY_ROOT_CONVERSATION_ID || "",
    receivedAt: Date.now(),
    lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS || "",
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || "",
    projectId: process.env.ANTIGRAVITY_PROJECT_ID || "",
    event: payload
  };

  const body = Buffer.from(JSON.stringify(envelope), "utf8");
  const headers = {
    "Content-Type": "application/json",
    "Content-Length": body.length
  };
  if (token) {
    headers["X-Agy-Pet-Token"] = token;
  }

  const req = http.request(
    {
      hostname: HOST,
      port,
      path: "/v1/hook-event",
      method: "POST",
      headers,
      timeout: TIMEOUT_MS
    },
    (res) => {
      res.resume();
      res.on("end", finish);
      res.on("error", finish);
    }
  );

  req.on("error", finish);
  req.on("timeout", () => {
    req.destroy();
    finish();
  });

  req.write(body);
  req.end();
});
