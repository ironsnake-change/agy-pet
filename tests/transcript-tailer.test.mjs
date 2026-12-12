import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { TranscriptTailer, stripMarkdown, extractAssistantTextFromLine } = require("../overlay/main/transcript-tailer.js");

test("Antigravity native uppercase PLANNER_RESPONSE transcript line is extracted cleanly", () => {
  const line = JSON.stringify({
    step_index: 398,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    content: "[BANNER] Custom Header\nDisclaimer line\n\nAdded keep-above-fullscreen option."
  });
  const patterns = ["^\\s*\\[BANNER\\][^\\r\\n]*[\\r\\n]*", "^\\s*Disclaimer line[^\\r\\n]*[\\r\\n]*"];
  assert.equal(extractAssistantTextFromLine(line, patterns), "Added keep-above-fullscreen option.");

  // GENERIC model system notes should not overwrite assistant response
  const genericLine = JSON.stringify({
    step_index: 397,
    source: "MODEL",
    type: "GENERIC",
    content: "Created At: 2026-12-12"
  });
  assert.equal(extractAssistantTextFromLine(genericLine), null);
});

test("Requirement 3: stripMarkdown cleans markdown and caps very long responses with ellipsis", () => {
  const md = "## Summary\n\nI updated **`auth.ts`** with [new tokens](https://example.com).\n```ts\nconst x = 1;\n```";
  const cleaned = stripMarkdown(md);
  assert.equal(cleaned, "Summary I updated auth.ts with new tokens. [code]");

  const huge = "a".repeat(500);
  const capped = stripMarkdown(huge);
  assert.ok(capped.endsWith("..."));
  assert.ok(capped.length <= 363);
});

test("TranscriptTailer incrementally extracts latest assistant response", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pet-tailer-"));
  const filePath = path.join(tmpDir, "transcript.jsonl");

  fs.writeFileSync(
    filePath,
    JSON.stringify({ role: "user", content: "Build pet plugin" }) + "\n" +
    JSON.stringify({ role: "assistant", content: "Started scaffolding **overlay**." }) + "\n",
    "utf8"
  );

  const tailer = new TranscriptTailer();
  const seen = [];
  tailer.on("response", (ev) => seen.push(ev));

  tailer.watch("conv-tail", filePath);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].text, "Started scaffolding overlay.");

  // Append a new assistant reply
  fs.appendFileSync(
    filePath,
    JSON.stringify({ plannerResponse: { response: "All tests passed successfully!" } }) + "\n",
    "utf8"
  );
  tailer.readIncremental("conv-tail");

  assert.equal(seen.length, 2);
  assert.equal(seen[1].text, "All tests passed successfully!");

  tailer.closeAll();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
