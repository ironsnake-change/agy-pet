import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../overlay/renderer/js/live2d-lite.js", import.meta.url), "utf8");

// Sample the renderer's actual canvas operations with an in-memory image and a controlled clock.
function fixture() {
  const window = { devicePixelRatio: 1 };
  let frame, state, time = 0;
  const transforms = [];
  let angle = 0, scale = 1, body;
  const context = {
    save() { transforms.push({ angle, scale }); },
    restore() { ({ angle, scale } = transforms.pop()); },
    rotate(value) { angle += value; },
    scale(x) { scale *= x; },
    drawImage(image, ...args) {
      const [width, height] = args.slice(-2);
      body = { angle, scale, width, height, image: image.src };
    },
    createRadialGradient() { return { addColorStop() {} }; },
    clearRect() {}, translate() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
    setLineDash() {}, moveTo() {}, lineTo() {}, closePath() {}
  };
  runInNewContext(source, {
    window, performance: { now: () => time },
    Image: class { complete = true; naturalWidth = 64; },
    requestAnimationFrame(cb) { frame = cb; return 1; },
    cancelAnimationFrame() { frame = null; }
  });
  const renderer = window.AgyOverlay.createLive2dLiteRenderer({ style: {}, getContext: () => context }, () => state);
  const pet = { id: "fixture", states: { idle: { url: "rest" }, done: { url: "smile" }, error: { url: "frown" } } };
  const resize = (width, height) => renderer.start(pet, width, height);
  resize(100, 150);
  return {
    resize,
    sample(ms, nextState = "idle") {
      time = ms;
      state = nextState;
      body = null;
      frame(time);
      assert.ok(body, `missing draw at ${ms}ms`);
      return body;
    }
  };
}

test("state updates keep the same sway and never resize the body", () => {
  const reference = fixture();
  const pet = fixture();
  const states = ["wake", "reading", "working", "waiting_approval", "done", "error", "drag", "click", "sleep", "thinking"];
  for (let i = 1; i <= 300; ++i) {
    const state = states[Math.floor((i - 1) / 30)];
    const actual = pet.sample(i * 40, state);
    const expected = reference.sample(i * 40);
    assert.equal(actual.scale, 1, state);
    assert.equal(actual.angle, expected.angle, state);
    if (state === "done") assert.equal(actual.image, "smile");
    if (state === "error") assert.equal(actual.image, "frown");
  }
});

test("low frame rates and dropped frames do not slow the idle clock", () => {
  const dense = fixture();
  const sparse = fixture();
  for (let t = 40; t <= 12000; t += 40) {
    const actual = dense.sample(t);
    if (t % 200 === 0) assert.ok(Math.abs(actual.angle - sparse.sample(t).angle) < 1e-10, `at ${t}ms`);
  }
});

test("manual resize is preserved through approval and return to idle", () => {
  const pet = fixture();
  pet.sample(50);
  pet.resize(160, 240);
  for (const [time, state] of [[100, "waiting_approval"], [1100, "waiting_approval"], [2100, "idle"]]) {
    const { width, height, scale } = pet.sample(time, state);
    assert.deepEqual([width, height, scale], [160, 240, 1]);
  }
});
