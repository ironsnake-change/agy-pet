import test from "node:test";
import assert from "node:assert/strict";
import { StateStore } from "../overlay/main/state-store.js";

// Baseline 05d5641: both project suites together fail 22/23. The 64-error
// sequence below returned [64, 64]; a subsequent running hook left 65 bubbles.
function hook(store, conversationId, receivedAt, fields = {}, projectId = "") {
  return store.handleHookEnvelope({
    receivedAt, projectId, event: { conversationId, hookEventName: "PreInvocation", ...fields }
  });
}

function ids(store) {
  return store.getVisibleBubbles().map(b => b.conversationId);
}

const failure = { hookEventName: "Stop", terminationReason: "ERROR", error: "failed" };

test("64 failing conversations in one project leave one owner, not a hidden error backlog", () => {
  const store = new StateStore();
  for (let i = 1; i <= 64; i++) hook(store, `c${i}`, i, failure, "project-a");
  assert.deepEqual([store.projects.size, ids(store).length], [1, 1]);
  assert.deepEqual(ids(store), ["c64"]);
  assert.equal(store.dismissBubble("c64"), true);
  assert.deepEqual(ids(store), []);
  assert.equal(store.resolvePetState(65), "idle");
});

test("the newest hook beats errors and approval; IPC targets the current conversation only", () => {
  const store = new StateStore();
  hook(store, "old", 100, failure, "p");
  hook(store, "next", 101, { hookEventName: "PreToolUse", toolCall: { name: "ask_question" } }, "p");
  hook(store, "last", 102, { latestResponse: "fresh" }, "p");
  assert.equal(store.resolvePetState(102), "thinking");
  assert.equal(store.dismissBubble("old"), false);
  store.updateLatestResponse("old", "late");
  store.reconcileRunState("next", "RUN_STATE_IDLE");
  store.updateProjectTitle("next", "late");
  assert.deepEqual(ids(store), ["last"]);
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "fresh");
  store.dismissBubble("last");
  assert.deepEqual(ids(store), []);
  hook(store, "last", 103, { hookEventName: "Stop" });
  assert.deepEqual(ids(store), ["last"]);
});

test("real IDs override paths, distinct IDs never collapse even with identical workspace and title", () => {
  const store = new StateStore();
  const fields = { projectName: "pet", workspacePaths: ["E:/repo/pet"] };
  hook(store, "a", 1, fields, "p1");
  hook(store, "b", 2, { ...fields, projectId: "p2" });
  hook(store, "c", 3, { workspacePaths: ["E:/other/worktree"] }, "p1");
  assert.deepEqual(ids(store), ["c", "b"]);
  assert.equal(store.getVisibleBubbles()[0].workspacePath, "E:/other/worktree");
});

test("outside-of-project, empty IDs, shared cwd and identical titles do not identify a project", () => {
  const store = new StateStore();
  const fields = { projectName: "same", cwd: "E:/shared", workspacePaths: [] };
  for (const id of ["a", "b", "c"]) hook(store, id, 1, fields, "outside-of-project");
  hook(store, "d", 2, fields, "  ");
  hook(store, "e", 3, fields);
  assert.equal(ids(store).length, 5);
});

test("workspace fallback compares full normalized root sets, not basenames or one common root", () => {
  const store = new StateStore();
  hook(store, "a", 1, { workspacePaths: ["E:\\Repo\\Pet\\", "D:\\lib"] });
  hook(store, "b", 2, { workspacePaths: ["d:/lib/.", "e:/repo/x/../pet", "E:/repo/pet"] });
  hook(store, "c", 3, { workspacePaths: ["D:/lib", "e:/other/pet"] });
  hook(store, "d", 4, { workspacePaths: ["E:/repo/pet"] });
  hook(store, "e", 5, { workspacePaths: ["/src/Pet"] });
  hook(store, "f", 6, { workspacePaths: ["/src/pet"] });
  assert.deepEqual(ids(store), ["f", "e", "d", "c", "b"]);
});

test("late hooks cannot rewind a conversation, resurrect a loser or undo a dismissal", () => {
  const store = new StateStore();
  hook(store, "a", 10, {}, "p");
  hook(store, "b", 30, {}, "p");
  let changes = 0;
  store.on("change", () => changes++);
  hook(store, "b", 21, failure);
  hook(store, "a", 20, failure);
  hook(store, "unknown", 25, failure, "p");
  assert.equal(changes, 0);
  assert.equal(store.lastActivityAt, 30);
  assert.deepEqual(ids(store), ["b"]);
  hook(store, "a", 31, { invocationNum: 0 });
  assert.deepEqual(ids(store), ["a"]);
  hook(store, "a", 32, failure);
  store.dismissBubble("a");
  hook(store, "b", 30, failure, "p");
  assert.deepEqual(ids(store), []);
});

test("equal milliseconds use hook arrival order; transcript callbacks never advance the project clock", () => {
  const store = new StateStore();
  hook(store, "a", 20, {}, "p");
  store.updateLatestResponse("a", "text");
  assert.equal(store.getVisibleBubbles()[0].updatedAt, 20);
  hook(store, "b", 20, {}, "p");
  assert.deepEqual(ids(store), ["b"]);
});

test("error previews and completed timestamps cannot leak into the next run", () => {
  const store = new StateStore();
  hook(store, "a", 1, { hookEventName: "Stop", latestResponse: "old" });
  hook(store, "a", 2, { invocationNum: 0, lastUserInput: "retry" });
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "retry");
  hook(store, "a", 3, { hookEventName: "PostToolUse", error: "first" });
  hook(store, "a", 4, { hookEventName: "PostToolUse", error: "second" });
  store.updateLatestResponse("a", "stale transcript");
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "Tool error: second");
  hook(store, "a", 5, { invocationNum: 1, latestResponse: "recovered" });
  assert.equal(store.resolvePetState(5), "thinking");
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "recovered");
  assert.equal(store.getVisibleBubbles()[0].completedAt, null);
});

test("optional hook revision fences delayed transcript reads even across clear and ID reuse", () => {
  const store = new StateStore();
  const { revision } = hook(store, "a", 1, {}, "p");
  store.clearAll();
  const next = hook(store, "a", 2, { latestResponse: "new" }, "p");
  store.updateLatestResponse("a", "old", revision);
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "new");
  store.updateLatestResponse("a", "current", next.revision);
  assert.equal(store.getVisibleBubbles()[0].latestResponse, "current");
});

test("removal event releases only evicted, deleted or cleared conversation watchers", () => {
  const store = new StateStore();
  const removed = [];
  store.on("projectRemoved", id => removed.push(id));
  hook(store, "a", 1, {}, "p");
  store.dismissBubble("a");
  hook(store, "b", 2, failure, "p");
  store.dismissBubble("b");
  hook(store, "c", 3);
  store.clearAll();
  assert.deepEqual(removed, ["a", "b", "c"]);
});

test("a sparse provisional conversation identified by a late hook cannot shadow a newer owner", () => {
  const store = new StateStore();
  hook(store, "a", 10);
  hook(store, "b", 30, {}, "p");
  hook(store, "a", 20, failure, "p");
  assert.deepEqual(ids(store), ["b"]);
  hook(store, "a", 40);
  assert.deepEqual(ids(store), ["a"]);
});

test("unrelated project errors, click animations and resurface settings survive replacement", () => {
  const store = new StateStore({ resurfaceOnComplete: false });
  hook(store, "other", 1, failure, "other");
  hook(store, "a", 2, {}, "p");
  store.setTransientPetState("click", 2000);
  hook(store, "b", 3, {}, "p");
  assert.equal(store.resolvePetState(4), "click");
  store.dismissBubble("b");
  hook(store, "b", 5, { hookEventName: "Stop" });
  assert.deepEqual(ids(store), ["other"]);
  assert.equal(store.resolvePetState(5000), "error");
});
