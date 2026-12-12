import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { StateStore } = require("../overlay/main/state-store.js");

test("Requirement 4: zero active projects produces empty bubbles and idle state", () => {
  const store = new StateStore();
  const snap = store.getSnapshot();
  assert.equal(snap.bubbles.length, 0);
  assert.equal(snap.hasActiveWork, false);
  assert.equal(snap.petState, "idle");
});

test("Requirement 2 & 5: lifecycle hooks drive pet actions and completion state", () => {
  const store = new StateStore({ stateCooldownMs: 0 });
  const base = {
    conversationId: "conv-1",
    workspacePaths: ["E:\\study\\demo-app"],
    lastUserInput: "Refactor auth module"
  };

  store.handleHookEnvelope({ event: { ...base, hookEventName: "SessionStart" } });
  assert.equal(store.resolvePetState(), "wake");
  assert.equal(store.getVisibleBubbles()[0].projectName, "demo-app");

  // Expire transient wake
  store.transientPetState = null;
  store.handleHookEnvelope({ event: { ...base, hookEventName: "PreInvocation", invocationNum: 0 } });
  assert.equal(store.resolvePetState(), "thinking");

  store.handleHookEnvelope({
    event: { ...base, hookEventName: "PreToolUse", toolCall: { name: "read_file" } }
  });
  assert.equal(store.resolvePetState(), "reading");

  store.handleHookEnvelope({
    event: { ...base, hookEventName: "PreToolUse", toolCall: { name: "edit_file" } }
  });
  assert.equal(store.resolvePetState(), "working");

  store.handleHookEnvelope({
    event: { ...base, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL", fullyIdle: true }
  });
  assert.equal(store.resolvePetState(), "done");
  assert.equal(store.getVisibleBubbles()[0].status, "completed");
});

test("Requirement 6 & 7: multi-project stacking priority and dismiss behavior", () => {
  const store = new StateStore({ resurfaceOnComplete: true });

  store.handleHookEnvelope({
    receivedAt: 1000,
    event: { conversationId: "p-run", workspacePaths: ["E:\\proj\\alpha"], hookEventName: "PreInvocation" }
  });
  store.handleHookEnvelope({
    receivedAt: 2000,
    event: { conversationId: "p-done", workspacePaths: ["E:\\proj\\beta"], hookEventName: "Stop", terminationReason: "NO_TOOL_CALL" }
  });
  store.handleHookEnvelope({
    receivedAt: 3000,
    event: { conversationId: "p-wait", workspacePaths: ["E:\\proj\\gamma"], hookEventName: "PreToolUse", toolCall: { name: "ask_question" } }
  });

  const bubbles = store.getVisibleBubbles();
  assert.equal(bubbles.length, 3);
  assert.deepEqual(
    bubbles.map((b) => b.projectName),
    ["gamma", "beta", "alpha"]
  );

  // Dismiss running project -> hidden until it completes
  store.dismissBubble("p-run");
  assert.equal(store.getVisibleBubbles().length, 2);

  // When dismissed running project completes, resurfaceOnComplete brings it back with checkmark
  store.handleHookEnvelope({
    receivedAt: 4000,
    event: { conversationId: "p-run", workspacePaths: ["E:\\proj\\alpha"], hookEventName: "Stop", terminationReason: "NO_TOOL_CALL" }
  });
  assert.equal(store.getVisibleBubbles().length, 3);
  assert.equal(store.getVisibleBubbles().find((b) => b.conversationId === "p-run").status, "completed");

  // Dismiss completed project -> removed cleanly
  store.dismissBubble("p-run");
  store.dismissBubble("p-done");
  store.dismissBubble("p-wait");
  assert.equal(store.getVisibleBubbles().length, 0);
});

test("Anti-thrashing debounce holds rapid active substate switches for 1.5s while letting urgent states bypass", () => {
  const store = new StateStore({ stateCooldownMs: 1500 });
  const base = { conversationId: "c-deb", workspacePaths: ["E:\\proj\\deb"] };

  store.handleHookEnvelope({ receivedAt: 1000, event: { ...base, hookEventName: "PreInvocation" } });
  assert.equal(store.resolvePetState(1000), "thinking");

  // Rapid tool call 200ms later -> held at thinking to avoid jitter
  store.handleHookEnvelope({ receivedAt: 1200, event: { ...base, hookEventName: "PreToolUse", toolCall: { name: "edit_file" } } });
  assert.equal(store.resolvePetState(1200), "thinking");

  // After 1500ms cooldown -> smoothly switches to working
  assert.equal(store.resolvePetState(2600), "working");

  // Urgent Stop/done bypasses cooldown immediately
  store.handleHookEnvelope({ receivedAt: 2700, event: { ...base, hookEventName: "Stop", terminationReason: "NO_TOOL_CALL" } });
  assert.equal(store.resolvePetState(2700), "done");
});
