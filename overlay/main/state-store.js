"use strict";

const path = require("node:path");
const { EventEmitter } = require("node:events");

const STATUS_PRIORITY = {
  waiting_approval: 4,
  error: 3,
  completed: 2,
  running: 1
};

const STATE_FALLBACK_CHAIN = {
  reading: ["reading", "working", "thinking", "idle"],
  working: ["working", "thinking", "idle"],
  thinking: ["thinking", "working", "idle"],
  waiting_approval: ["waiting_approval", "thinking", "working", "idle"],
  wake: ["wake", "idle"],
  done: ["done", "idle"],
  error: ["error", "idle"],
  sleep: ["sleep", "idle"],
  drag: ["drag", "idle"],
  click: ["click", "idle"],
  idle: ["idle"]
};

function classifyToolAction(toolName) {
  if (!toolName) return "working";
  const name = String(toolName).toLowerCase();
  if (name === "ask_question") return "waiting_approval";
  if (
    name.includes("read") ||
    name.includes("view") ||
    name.includes("search") ||
    name.includes("grep") ||
    name.includes("find") ||
    name.includes("list")
  ) {
    return "reading";
  }
  return "working";
}

function deriveProjectName(event) {
  if (event.projectName && typeof event.projectName === "string") {
    return event.projectName.trim();
  }
  if (Array.isArray(event.workspacePaths) && event.workspacePaths.length > 0) {
    const p = event.workspacePaths[0].replace(/[\\/]+$/, "");
    const base = path.basename(p);
    if (base) return base;
  }
  if (event.cwd) {
    const p = event.cwd.replace(/[\\/]+$/, "");
    const base = path.basename(p);
    // Avoid generic user home / system root names as project title
    if (base && base.toLowerCase() !== "users" && base.toLowerCase() !== "windows") {
      return base;
    }
  }
  return "Antigravity 对话";
}

class StateStore extends EventEmitter {
  constructor(options = {}) {
    super();
    this.idleToSleepMs = (options.idleToSleepSec || 600) * 1000;
    this.approvalWaitMs = (options.approvalWaitSec || 4) * 1000;
    this.resurfaceOnComplete = options.resurfaceOnComplete !== false;
    this.stateCooldownMs = Number(options.stateCooldownMs ?? 1500);

    /** @type {Map<string, object>} */
    this.projects = new Map();
    this.transientPetState = null; // { state, until }
    this._lastStablePetState = "idle";
    this._lastPetStateChangeAt = 0;
    this.lastActivityAt = Date.now();
    this.lsCredentials = { lsAddress: "", csrfToken: "" };
    this._tickTimer = null;
  }

  startTimers() {
    if (this._tickTimer) return;
    this._tickTimer = setInterval(() => this.tick(), 1000);
    if (this._tickTimer.unref) this._tickTimer.unref();
  }

  stopTimers() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
  }

  updateOptions(options = {}) {
    if (options.idleToSleepSec !== undefined) {
      this.idleToSleepMs = Math.max(30, Number(options.idleToSleepSec) || 600) * 1000;
    }
    if (options.approvalWaitSec !== undefined) {
      this.approvalWaitMs = Math.max(1, Number(options.approvalWaitSec) || 4) * 1000;
    }
    if (options.resurfaceOnComplete !== undefined) {
      this.resurfaceOnComplete = Boolean(options.resurfaceOnComplete);
    }
  }

  setTransientPetState(state, durationMs = 2000) {
    this.transientPetState = {
      state,
      until: Date.now() + durationMs
    };
    this._emitChange();
  }

  handleHookEnvelope(envelope) {
    const now = envelope?.receivedAt || Date.now();
    if (envelope?.lsAddress) {
      this.lsCredentials.lsAddress = envelope.lsAddress;
    }
    if (envelope?.csrfToken) {
      this.lsCredentials.csrfToken = envelope.csrfToken;
    }

    const event = envelope?.event || envelope;
    if (!event || typeof event !== "object") return null;

    const conversationId = event.conversationId;
    if (!conversationId) return null;

    this.lastActivityAt = now;
    const hookName = event.hookEventName || "PreInvocation";
    const existing = this.projects.get(conversationId);

    const project = existing || {
      conversationId,
      projectName: deriveProjectName(event),
      workspacePath: (Array.isArray(event.workspacePaths) && event.workspacePaths[0]) || "",
      transcriptPath: event.transcriptPath || "",
      modelName: event.modelName || "",
      status: "running",
      petAction: "thinking",
      activeTool: "",
      toolStartedAt: 0,
      subagentCount: 0,
      latestResponse: "",
      lastUserInput: event.lastUserInput || "",
      updatedAt: now,
      completedAt: null,
      dismissed: false
    };

    // Update metadata
    if (event.workspacePaths?.[0]) {
      project.workspacePath = event.workspacePaths[0];
      project.projectName = deriveProjectName(event);
    }
    if (event.projectName) {
      project.projectName = event.projectName;
    }
    if (event.transcriptPath) {
      project.transcriptPath = event.transcriptPath;
    }
    if (event.lastUserInput) {
      project.lastUserInput = event.lastUserInput;
    }
    if (event.latestResponse && typeof event.latestResponse === "string") {
      project.latestResponse = event.latestResponse;
    }
    project.updatedAt = now;

    switch (hookName) {
      case "SessionStart":
        project.status = "running";
        project.petAction = "thinking";
        project.dismissed = false;
        project.completedAt = null;
        this.transientPetState = { state: "wake", until: now + 1200 };
        break;

      case "PreInvocation":
        project.status = "running";
        project.petAction = "thinking";
        project.activeTool = "";
        project.toolStartedAt = 0;
        if (event.invocationNum === 0) {
          project.dismissed = false;
          project.completedAt = null;
        }
        break;

      case "PreToolUse": {
        const toolName = event.toolCall?.name || "";
        project.activeTool = toolName;
        project.toolStartedAt = now;
        const action = classifyToolAction(toolName);
        if (toolName === "invoke_subagent") {
          project.subagentCount = (project.subagentCount || 0) + 1;
        }
        if (action === "waiting_approval") {
          project.status = "waiting_approval";
          project.petAction = "waiting_approval";
          project.dismissed = false;
        } else {
          project.status = "running";
          project.petAction = action;
        }
        break;
      }

      case "PostToolUse": {
        project.toolStartedAt = 0;
        project.activeTool = "";
        if (event.error) {
          project.status = "error";
          project.petAction = "error";
          project.latestResponse = project.latestResponse || `Tool error: ${event.error}`;
          this.transientPetState = { state: "error", until: now + 2500 };
        } else {
          project.status = "running";
          project.petAction = "thinking";
        }
        break;
      }

      case "PostInvocation":
        if (project.status !== "error") {
          project.status = "running";
          project.petAction = "thinking";
        }
        break;

      case "Stop": {
        project.toolStartedAt = 0;
        project.activeTool = "";
        const reason = event.terminationReason || "NO_TOOL_CALL";
        if (reason === "ERROR" || event.error) {
          project.status = "error";
          project.petAction = "error";
          if (event.error) {
            project.latestResponse = `Error: ${event.error}`;
          }
          project.dismissed = false;
          this.transientPetState = { state: "error", until: now + 2500 };
        } else if (reason === "USER_CANCELED") {
          project.status = "completed";
          project.petAction = "idle";
          project.completedAt = now;
          project.dismissed = true;
        } else {
          project.status = "completed";
          project.petAction = "done";
          project.completedAt = now;
          if (this.resurfaceOnComplete) {
            project.dismissed = false;
          }
          this.transientPetState = { state: "done", until: now + 2600 };
        }
        break;
      }

      default:
        break;
    }

    this.projects.set(conversationId, project);
    this._emitChange(now);
    return project;
  }

  updateLatestResponse(conversationId, text) {
    const project = this.projects.get(conversationId);
    if (!project || !text) return;
    if (project.latestResponse !== text) {
      project.latestResponse = text;
      project.updatedAt = Date.now();
      this._emitChange();
    }
  }

  updateProjectTitle(conversationId, title) {
    const project = this.projects.get(conversationId);
    if (!project || !title) return;
    const cleanTitle = String(title).replace(/\s+/g, " ").trim();
    if (!cleanTitle) return;
    if (!project.workspacePath && project.projectName !== cleanTitle) {
      project.projectName = cleanTitle;
      this._emitChange();
    }
  }

  reconcileRunState(conversationId, runState) {
    const project = this.projects.get(conversationId);
    if (!project) return;
    if (runState === "RUN_STATE_IDLE" && (project.status === "running" || project.status === "waiting_approval")) {
      project.status = "completed";
      project.petAction = "done";
      project.toolStartedAt = 0;
      project.completedAt = Date.now();
      if (this.resurfaceOnComplete) {
        project.dismissed = false;
      }
      this._emitChange();
    }
  }

  dismissBubble(conversationId) {
    const project = this.projects.get(conversationId);
    if (!project) return false;
    project.dismissed = true;
    // Remove completed/error records once dismissed so memory stays tiny
    if (project.status === "completed" || project.status === "error") {
      this.projects.delete(conversationId);
    }
    this._emitChange();
    return true;
  }

  clearAll() {
    this.projects.clear();
    this.transientPetState = null;
    this._emitChange();
  }

  tick(now = Date.now()) {
    let changed = false;

    if (this.transientPetState && now >= this.transientPetState.until) {
      this.transientPetState = null;
      changed = true;
    }

    for (const project of this.projects.values()) {
      // Detect long-stalled PreToolUse -> waiting_approval
      if (
        project.status === "running" &&
        project.toolStartedAt > 0 &&
        now - project.toolStartedAt >= this.approvalWaitMs &&
        project.activeTool &&
        project.activeTool !== "run_command"
      ) {
        project.status = "waiting_approval";
        project.petAction = "waiting_approval";
        changed = true;
      }
    }

    // Check idle -> sleep transition
    const snapshot = this.getSnapshot(now);
    if (changed || snapshot.petState === "sleep") {
      this._emitChange(now);
    }
  }

  getVisibleBubbles() {
    const list = [];
    for (const p of this.projects.values()) {
      if (p.dismissed) continue;
      list.push({
        conversationId: p.conversationId,
        projectName: p.projectName,
        workspacePath: p.workspacePath,
        status: p.status,
        activeTool: p.activeTool,
        subagentCount: p.subagentCount || 0,
        latestResponse: p.latestResponse || p.lastUserInput || "",
        updatedAt: p.updatedAt,
        completedAt: p.completedAt
      });
    }

    list.sort((a, b) => {
      const pa = STATUS_PRIORITY[a.status] || 0;
      const pb = STATUS_PRIORITY[b.status] || 0;
      if (pa !== pb) return pb - pa;
      return b.updatedAt - a.updatedAt;
    });

    return list;
  }

  resolvePetState(now = Date.now()) {
    if (this.transientPetState && now < this.transientPetState.until) {
      this._lastStablePetState = this.transientPetState.state;
      this._lastPetStateChangeAt = now;
      return this.transientPetState.state;
    }

    let hasWaiting = false;
    let hasError = false;
    let hasWorking = false;
    let hasReading = false;
    let hasThinking = false;

    for (const p of this.projects.values()) {
      if (p.status === "waiting_approval") hasWaiting = true;
      else if (p.status === "error" && !p.dismissed) hasError = true;
      else if (p.status === "running") {
        if (p.petAction === "working") hasWorking = true;
        else if (p.petAction === "reading") hasReading = true;
        else hasThinking = true;
      }
    }

    let rawState = "idle";
    if (hasWaiting) rawState = "waiting_approval";
    else if (hasError) rawState = "error";
    else if (hasWorking) rawState = "working";
    else if (hasReading) rawState = "reading";
    else if (hasThinking) rawState = "thinking";
    else if (now - this.lastActivityAt >= this.idleToSleepMs) rawState = "sleep";

    // Anti-thrashing debounce: rapid thinking <-> reading <-> working swaps hold minimum dwell time;
    // urgent states (waiting_approval, error, idle, sleep) apply immediately.
    const isUrgent = rawState === "waiting_approval" || rawState === "error" || rawState === "idle" || rawState === "sleep";
    const isActiveSubstate = (s) => s === "thinking" || s === "reading" || s === "working";
    if (
      !isUrgent &&
      this.stateCooldownMs > 0 &&
      isActiveSubstate(this._lastStablePetState) &&
      isActiveSubstate(rawState) &&
      rawState !== this._lastStablePetState &&
      now - this._lastPetStateChangeAt < this.stateCooldownMs
    ) {
      return this._lastStablePetState;
    }

    if (rawState !== this._lastStablePetState) {
      this._lastStablePetState = rawState;
      this._lastPetStateChangeAt = now;
    }
    return rawState;
  }

  getSnapshot(now = Date.now()) {
    const bubbles = this.getVisibleBubbles();
    const petState = this.resolvePetState(now);
    return {
      petState,
      bubbles,
      hasActiveWork: bubbles.length > 0,
      timestamp: now
    };
  }

  _emitChange(now = Date.now()) {
    this.emit("change", this.getSnapshot(now));
  }
}

module.exports = {
  StateStore,
  STATE_FALLBACK_CHAIN,
  classifyToolAction,
  deriveProjectName
};
