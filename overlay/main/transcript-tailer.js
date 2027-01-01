"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

function compilePrefixPatterns(patterns) {
  if (!Array.isArray(patterns) || patterns.length === 0) return [];
  const compiled = [];
  for (const pat of patterns) {
    if (pat instanceof RegExp) {
      compiled.push(pat);
    } else if (typeof pat === "string" && pat.trim()) {
      try {
        compiled.push(new RegExp(pat, "i"));
      } catch {
        // Skip invalid user-supplied regex safely
      }
    }
  }
  return compiled;
}

/**
 * Strip markdown syntax into clean single-paragraph plain text for bubble preview.
 * Optionally removes leading user-configured boilerplate prefix lines before formatting.
 */
function stripMarkdown(input, stripPrefixPatterns = []) {
  if (!input || typeof input !== "string") return "";
  let text = input;
  for (const rx of compilePrefixPatterns(stripPrefixPatterns)) {
    text = text.replace(rx, "");
  }
  text = text
    // Remove fenced code blocks -> replace with concise label
    .replace(/```[\w-]*\n?[\s\S]*?```/g, " [code] ")
    // Remove inline code backticks
    .replace(/`([^`]+)`/g, "$1")
    // Convert markdown links [label](url) -> label
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    // Remove headings, blockquotes, list bullets
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, "")
    // Remove bold/italic/strikethrough markers
    .replace(/(\*\*|__|\*|_|~~)/g, "")
    // Remove HTML tags
    .replace(/<[^>]+>/g, "")
    // Collapse whitespace
    .replace(/\s+/g, " ")
    .trim();

  if (text.length > 360) {
    text = text.slice(0, 360).trimEnd() + "...";
  }
  return text;
}

/**
 * Extract assistant text from a single Antigravity transcript.jsonl line.
 * Supports multiple transcript shapes (role/content, message, assistantResponse, step payloads).
 */
function extractAssistantTextFromLine(line, stripPrefixPatterns = []) {
  if (!line || !line.trim()) return null;
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }

  // Case 1: Antigravity native transcript.jsonl format:
  // { source: "MODEL", type: "PLANNER_RESPONSE", content: "..." }
  // Plus generic { role: "assistant" | "model", content: "..." }
  if (!obj || typeof obj !== "object") return null;
  const role = String(obj.role || obj.author || obj.sender || "").toLowerCase();
  const typeUpper = String(obj.type || "").toUpperCase();
  const sourceUpper = String(obj.source || "").toUpperCase();

  if (obj.plannerResponse) {
    const pr = obj.plannerResponse;
    const raw = pr.response || pr.modifiedResponse || pr.text || "";
    const cleaned = stripMarkdown(raw, stripPrefixPatterns);
    return cleaned || null;
  }

  const isAssistant =
    typeUpper === "PLANNER_RESPONSE" ||
    typeUpper === "CORTEX_STEP_TYPE_PLANNER_RESPONSE" ||
    (sourceUpper === "MODEL" && typeUpper !== "GENERIC" && obj.content !== undefined) ||
    role === "assistant" ||
    role === "model";

  if (isAssistant) {
    const content = obj.content ?? obj.text ?? obj.message ?? obj.response;
    if (typeof content === "string") {
      const cleaned = stripMarkdown(content, stripPrefixPatterns);
      return cleaned || null;
    }
    if (Array.isArray(content)) {
      const joined = content
        .map((part) => (typeof part === "string" ? part : part?.text || ""))
        .filter(Boolean)
        .join(" ");
      const cleaned = stripMarkdown(joined, stripPrefixPatterns);
      return cleaned || null;
    }
  }

  // Case 2: nested message object { message: { role: "assistant", content: ... } }
  if (obj.message && typeof obj.message === "object") {
    return extractAssistantTextFromLine(JSON.stringify(obj.message), stripPrefixPatterns);
  }

  return null;
}

class TranscriptTailer extends EventEmitter {
  constructor(options = {}) {
    super();
    /** @type {Map<string, { filePath: string, offset: number, watcher: fs.FSWatcher | null, latest: string, activeUntil: number }>} */
    this.entries = new Map();
    this._pollTimer = null;
    this.stripPrefixPatterns = compilePrefixPatterns(options.stripPrefixPatterns);
  }

  setStripPrefixPatterns(patterns) {
    this.stripPrefixPatterns = compilePrefixPatterns(patterns);
  }

  _ensurePoll() {
    if (this._pollTimer) return;
    // Fast 300ms poll for active transcripts to eliminate Windows fs.watch flush lag
    this._pollTimer = setInterval(() => {
      const now = Date.now();
      let anyActive = false;
      for (const [id, entry] of this.entries.entries()) {
        if (now <= entry.activeUntil) {
          anyActive = true;
          this.readIncremental(id);
        }
      }
      if (!anyActive && this._pollTimer) {
        clearInterval(this._pollTimer);
        this._pollTimer = null;
      }
    }, 300);
    if (this._pollTimer.unref) this._pollTimer.unref();
  }

  watch(conversationId, filePath) {
    if (!conversationId || !filePath) return;
    const existing = this.entries.get(conversationId);
    if (existing && existing.filePath === filePath) {
      existing.activeUntil = Date.now() + 8000;
      this.readIncremental(conversationId);
      this._ensurePoll();
      return;
    }
    if (existing) {
      this.unwatch(conversationId);
    }

    const entry = {
      filePath,
      offset: 0,
      watcher: null,
      latest: "",
      activeUntil: Date.now() + 8000
    };
    this.entries.set(conversationId, entry);

    this.readIncremental(conversationId);
    this._ensurePoll();

    try {
      const dir = path.dirname(filePath);
      const base = path.basename(filePath);
      if (fs.existsSync(dir)) {
        entry.watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
          if (!filename || filename === base) {
            this.readIncremental(conversationId);
          }
        });
        entry.watcher.on("error", () => {});
      }
    } catch {
      // Directory may not exist yet; readIncremental will retry on next hook event
    }
  }

  readIncremental(conversationId) {
    const entry = this.entries.get(conversationId);
    if (!entry || !entry.filePath) return null;
    if (!fs.existsSync(entry.filePath)) return null;

    let stat;
    try {
      stat = fs.statSync(entry.filePath);
    } catch {
      return null;
    }

    // Handle file truncation/rotation
    if (stat.size < entry.offset) {
      entry.offset = 0;
      entry.latest = "";
      entry.partial = null;
    }
    if (stat.size === entry.offset) {
      return entry.latest || null;
    }

    // On first read of a huge transcript, jump to last 64KB
    if (entry.offset === 0 && stat.size > 65536) {
      entry.offset = stat.size - 65536;
    }

    const length = stat.size - entry.offset;
    let buffer = Buffer.alloc(length);
    let fd;
    try {
      fd = fs.openSync(entry.filePath, "r");
      const bytes = fs.readSync(fd, buffer, 0, length, entry.offset);
      entry.offset += bytes;
      buffer = buffer.subarray(0, bytes);
    } catch {
      return null;
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }
    }

    // A write can stop mid-codepoint or mid-record. Preserve bytes until the next newline.
    if (entry.partial) buffer = Buffer.concat([entry.partial, buffer]);
    const tail = buffer.subarray(buffer.lastIndexOf(10) + 1);
    entry.partial = tail.length && tail.length <= 1024 * 1024 ? Buffer.from(tail) : null;
    const chunk = buffer.toString("utf8");
    const lines = chunk.split(/\r?\n/);
    let found = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      const text = extractAssistantTextFromLine(lines[i], this.stripPrefixPatterns);
      if (text) {
        found = text;
        break;
      }
    }

    if (found && found !== entry.latest) {
      entry.latest = found;
      this.emit("response", { conversationId, text: found });
    }
    return entry.latest || null;
  }

  unwatch(conversationId) {
    const entry = this.entries.get(conversationId);
    if (!entry) return;
    if (entry.watcher) {
      try { entry.watcher.close(); } catch {}
    }
    this.entries.delete(conversationId);
  }

  closeAll() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    for (const id of [...this.entries.keys()]) {
      this.unwatch(id);
    }
  }
}

module.exports = {
  TranscriptTailer,
  stripMarkdown,
  extractAssistantTextFromLine
};
