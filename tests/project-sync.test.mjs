import test from "node:test";
import assert from "node:assert/strict";
import { StateStore } from "../overlay/main/state-store.js";
import { ConversationSync } from "../overlay/main/conversation-sync.js";

function fixture() {
  const store = new StateStore();
  const sync = new ConversationSync(store);
  const requests = [];
  sync._callRpc = (_address, _token, method, { conversationId }) => new Promise(resolve => {
    requests.push({ method, conversationId, resolve });
  });
  function hook(conversationId, receivedAt, projectId = "", fields = {}) {
    return store.handleHookEnvelope({
      lsAddress: "mock", receivedAt, projectId,
      event: { conversationId, projectName: "initial", hookEventName: "PreInvocation", ...fields }
    });
  }
  return { store, sync, requests, hook };
}

const idle = { state: { runState: "RUN_STATE_IDLE" }, annotations: { title: "obsolete" } };

test("unwrapped and wrapped metadata merge by original hook order, not RPC completion time", async () => {
  const { store, sync, requests, hook } = fixture();
  hook("a", 10);
  hook("b", 10);
  const a = sync.syncConversation("a");
  const b = sync.syncConversation("b");
  requests[1].resolve({ conversation: { id: "b", metadata: { projectId: "p" }, annotations: { title: "winner" } } });
  await b;
  requests[0].resolve({ id: "a", metadata: { projectId: "p" }, ...idle });
  await a;
  assert.deepEqual(store.getVisibleBubbles().map(b => [b.conversationId, b.projectName, b.status]),
    [["b", "winner", "running"]]);
  assert.equal(store.projects.size, 1);
  hook("c", 11, "p");
  assert.deepEqual([...store.projects.keys()], ["c"]);
});

test("a newer late-bound project supersedes a known error, but the no-project sentinel stays separate", async () => {
  const { store, sync, requests, hook } = fixture();
  hook("a", 1, "p", { hookEventName: "Stop", error: "bad" });
  hook("b", 2);
  hook("c", 3, "outside-of-project");
  hook("d", 4);
  for (const id of ["b", "c", "d"]) {
    const pending = sync.syncConversation(id);
    requests.at(-1).resolve({ id, metadata: { projectId: id === "b" ? "p" : "outside-of-project" } });
    await pending;
  }
  assert.deepEqual(store.getVisibleBubbles().map(b => b.conversationId), ["d", "c", "b"]);
  assert.equal(store.resolvePetState(5), "thinking");
});

for (const mode of ["new hook", "clear and reuse", "newer RPC", "wrong ID", "stale server clock"]) {
  test(`ignore obsolete reconciliation: ${mode}`, async () => {
    const { store, sync, requests, hook } = fixture();
    hook("a", 1000);
    const first = sync.syncConversation("a");
    if (mode === "clear and reuse") store.clearAll();
    if (mode === "new hook" || mode === "clear and reuse") hook("a", 1000);
    if (mode === "newer RPC") {
      const second = sync.syncConversation("a");
      requests[1].resolve({ id: "a", state: { runState: "RUN_STATE_RUNNING" } });
      await second;
    }
    let changes = 0;
    store.on("change", () => changes++);
    requests[0].resolve(mode === "stale server clock"
      ? { id: "a", ...idle, state: { ...idle.state, updateTime: new Date(900).toISOString() } }
      : { id: mode === "wrong ID" ? "b" : "a", ...idle });
    await first;
    const [b] = store.getVisibleBubbles();
    assert.deepEqual([b.status, b.projectName, changes], ["running", "initial", 0]);
  });
}

test("polling only queries live owners; a current idle reply still completes the winner", async () => {
  const { store, sync, requests, hook } = fixture();
  hook("a", 10, "p");
  hook("b", 11, "p", { hookEventName: "PreToolUse", toolCall: { name: "read_file" } });
  const pending = sync.syncOnce();
  assert.deepEqual(requests.map(r => [r.method, r.conversationId]), [["GetConversation", "b"]]);
  requests[0].resolve({ id: "b", ...idle });
  await pending;
  const [b] = store.getVisibleBubbles();
  assert.deepEqual([b.status, b.activeTool, b.updatedAt], ["completed", "", 11]);
});

test("an in-flight idle reply cannot undo a newer dismissal; a fresh poll can still resurface completion", async () => {
  const { store, sync, hook, requests } = fixture();
  hook("a", 1, "p");
  const pending = sync.syncConversation("a");
  store.dismissBubble("a");
  requests[0].resolve(idle);
  await pending;
  assert.deepEqual(store.getVisibleBubbles(), []);
  const current = sync.syncConversation("a");
  requests[1].resolve(idle);
  await current;
  assert.equal(store.getVisibleBubbles()[0].status, "completed");
});

test("title metadata is a navigation hint, not a replacement for a workspace name or a project key", async () => {
  const { store, sync, hook, requests } = fixture();
  hook("a", 1, "p", { workspacePaths: ["D:/demo"], projectName: "demo" });
  const pending = sync.syncConversation("a");
  requests[0].resolve({ id: "a", annotations: { title: "  current   title  " } });
  await pending;
  const [bubble] = store.getVisibleBubbles();
  assert.equal(bubble.projectName, "demo");
  assert.equal(bubble.conversationTitle, "current title");
  assert.equal(bubble.conversationId, "a");
  assert.equal(bubble.workspacePath, "D:/demo");
  assert.ok(!("revision" in bubble || "transcriptPath" in bubble || "projectKey" in bubble));
});

test("a completed workspace fallback can still acquire the real ID; do not poll the retired error", async () => {
  const { store, sync, hook, requests } = fixture();
  hook("a", 1, "p", { workspacePaths: ["D:/old"], hookEventName: "Stop", error: "bad" });
  hook("b", 2, "", { workspacePaths: ["D:/new"], hookEventName: "Stop" });
  const pending = sync.syncOnce();
  assert.deepEqual(requests.map(r => r.conversationId), ["b"]);
  requests[0].resolve({ id: "b", metadata: { projectId: "p" } });
  await pending;
  await sync.syncOnce();
  assert.equal(requests.length, 1);
  assert.deepEqual([...store.projects.keys()], ["b"]);
});

test("a saved title is available for navigation even when the run clock trails the hook", async () => {
  const {store, sync, requests, hook} = fixture();
  hook("a", 1000);
  const pending = sync.syncConversation("a");
  requests[0].resolve({id: "a", metadata: {rootConversationId: "a"}, annotations: {title: "Saved name"},
    state: {runState: "RUN_STATE_IDLE", updateTime: new Date(653).toISOString()}});
  await pending;
  const [bubble] = store.getVisibleBubbles();
  assert.equal(bubble.conversationTitle, "Saved name");
  assert.equal(bubble.status, "running");
});
