/**
 * End-to-end verification script:
 * Spawns HookServer + StateStore + TranscriptTailer (or targets an already-running daemon
 * if `--live` is passed), feeds real Antigravity hook payloads through `plugin/scripts/emit.mjs`,
 * and verifies all core requirements end-to-end.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { ConfigStore } = require("../overlay/main/config-store.js");
const { StateStore } = require("../overlay/main/state-store.js");
const { TranscriptTailer } = require("../overlay/main/transcript-tailer.js");
const { PetManager } = require("../overlay/main/pet-manager.js");
const { HookServer } = require("../overlay/main/hook-server.js");

const EMIT_SCRIPT = path.resolve(__dirname, "..", "plugin", "scripts", "emit.mjs");

function sendViaEmitScript(dataDir, hookPayload) {
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [EMIT_SCRIPT], {
    input: JSON.stringify(hookPayload),
    encoding: "utf8",
    env: {
      ...process.env, AGY_PET_DATA: dataDir, AGY_PET_PORT: "", AGY_PET_TOKEN: "",
      ANTIGRAVITY_PROJECT_ID: "", ANTIGRAVITY_ROOT_CONVERSATION_ID: hookPayload.conversationId,
      ANTIGRAVITY_APP_DATA_DIR: "agy-lab", ANTIGRAVITY_LS_ADDRESS: "", ANTIGRAVITY_CSRF_TOKEN: ""
    }
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.status, 0, `emit.mjs failed: ${res.stderr}`);
  const expectedStdout = hookPayload.hookEventName === "PreToolUse" ? '{"decision":"allow"}' : "{}";
  assert.equal(res.stdout.trim(), expectedStdout, `emit.mjs stdout mismatch for ${hookPayload.hookEventName}`);
  return elapsed;
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pet-e2e-"));
  const transcriptA = path.join(tmpRoot, "a.jsonl");
  const transcriptB = path.join(tmpRoot, "b.jsonl");

  fs.writeFileSync(
    transcriptA,
    JSON.stringify({
      role: "assistant",
      content: "正在重构登录鉴权中间件并补充完整的单元测试，确保边界条件与异常分支全部通过验证，这是一段刻意写得很长的回复文本用来验证气泡截断省略号效果。"
    }) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    transcriptB,
    JSON.stringify({
      role: "assistant",
      content: "前端构建产物已全部生成并通过类型检查。"
    }) + "\n",
    "utf8"
  );

  const configStore = new ConfigStore(tmpRoot);
  const stateStore = new StateStore();
  const tailer = new TranscriptTailer();
  const petManager = new PetManager(tmpRoot);
  tailer.on("response", ({ conversationId, text }) => stateStore.updateLatestResponse(conversationId, text));

  const server = new HookServer({
    port: 0, // ephemeral port for isolated E2E test
    dataDir: tmpRoot,
    stateStore,
    transcriptTailer: tailer,
    petManager,
    configStore
  });

  const port = await server.start();
  const authHeaders = {
    "Content-Type": "application/json",
    "X-Agy-Pet-Token": server.token
  };

  try {
    // 0. Verify token auth blocks unauthenticated requests (P1)
    const unauthRes = await fetch(`http://127.0.0.1:${port}/v1/state`);
    assert.equal(unauthRes.status, 401, "Unauthenticated /v1/state must return 401");

    // 0b. Verify EADDRINUSE dynamic port fallback (P1)
    const collidingServer = new HookServer({
      port, // intentionally collide with running server's port
      dataDir: path.join(tmpRoot, "collide"),
      stateStore,
      transcriptTailer: tailer,
      petManager,
      configStore
    });
    const fallbackPort = await collidingServer.start();
    assert.notEqual(fallbackPort, port, "Colliding server must fall back to another free port");
    await collidingServer.stop();

    // 1. Verify fail-open & runtime.json auto-discovery via emit.mjs
    const ms1 = sendViaEmitScript(tmpRoot, {
      hookEventName: "PreInvocation",
      conversationId: "proj-a",
      workspacePaths: ["E:\\workspace\\auth-service"],
      transcriptPath: transcriptA,
      invocationNum: 0
    });
    assert.ok(ms1 < 1000, `emit.mjs took too long: ${ms1}ms`);

    sendViaEmitScript(tmpRoot, {
      hookEventName: "PreToolUse",
      conversationId: "proj-a",
      workspacePaths: ["E:\\workspace\\auth-service"],
      transcriptPath: transcriptA,
      toolCall: { name: "edit_file" }
    });

    // 2. Project B runs & finishes -> stacked bubbles + checkmark
    sendViaEmitScript(tmpRoot, {
      hookEventName: "PreInvocation",
      conversationId: "proj-b",
      workspacePaths: ["E:\\workspace\\web-portal"],
      transcriptPath: transcriptB,
      invocationNum: 0
    });
    sendViaEmitScript(tmpRoot, {
      hookEventName: "Stop",
      conversationId: "proj-b",
      workspacePaths: ["E:\\workspace\\web-portal"],
      transcriptPath: transcriptB,
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true
    });

    const stateRes = await fetch(`http://127.0.0.1:${port}/v1/state`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(stateRes.state.bubbles.length, 2, "Should have 2 stacked project bubbles");
    assert.equal(stateRes.state.bubbles[0].projectName, "web-portal", "Completed project should sort above running");
    assert.equal(stateRes.state.bubbles[0].status, "completed");
    assert.equal(stateRes.state.bubbles[0].host, "agy-lab");
    assert.equal(stateRes.state.bubbles[0].rootConversationId, "proj-b");
    assert.ok(stateRes.state.bubbles[0].latestResponse.includes("前端构建产物"));
    assert.equal(stateRes.state.bubbles[1].projectName, "auth-service");
    assert.ok(stateRes.state.bubbles[1].latestResponse.includes("正在重构登录鉴权"));

    // 3. Dismiss both -> zero bubbles (Requirement 4)
    await fetch(`http://127.0.0.1:${port}/v1/dismiss`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ conversationId: "proj-b" })
    });
    await fetch(`http://127.0.0.1:${port}/v1/dismiss`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ conversationId: "proj-a" })
    });

    const afterDismiss = await fetch(`http://127.0.0.1:${port}/v1/state`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(afterDismiss.state.bubbles.length, 0, "Bubbles must hide when all dismissed / idle");

    // 4. Verify emit.mjs fail-open when daemon is stopped
    await server.stop();
    const failOpenMs = sendViaEmitScript(tmpRoot, {
      hookEventName: "PreInvocation",
      conversationId: "proj-c",
      workspacePaths: ["E:\\workspace\\offline-test"]
    });
    assert.ok(failOpenMs < 1000, "Fail-open should return fast when daemon is offline");

    console.log(`E2E PASS: auth=401-enforced, fallbackPort=${fallbackPort}, hook=${ms1}ms, fail-open=${failOpenMs}ms.`);
  } finally {
    await server.stop();
    tailer.closeAll();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
