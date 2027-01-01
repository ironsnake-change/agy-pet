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

function realProjectId(value) {
  const id = typeof value === "string" ? value.trim() : "";
  return id === "outside-of-project" ? "" : id;
}

function workspaceKey(paths) {
  if (!Array.isArray(paths) || !paths.length) return "";
  const roots = new Set();
  for (const raw of paths) {
    if (typeof raw !== "string") return "";
    const windows = /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(raw);
    if (!windows && !path.posix.isAbsolute(raw)) return "";
    const normalized = windows ? path.win32.normalize(raw).toLowerCase() : path.posix.normalize(raw);
    roots.add(windows ? normalized.replace(/\\+$/, "") : normalized.replace(/\/+$/, "") || "/");
  }
  return `workspace:${JSON.stringify([...roots].sort())}`;
}

// Keep only routing information for a bounded number of delayed/sparse hooks.
function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 512) map.delete(map.keys().next().value);
}

function deriveProjectName(event) {
  if (event.projectName && typeof event.projectName === "string") {
    return event.projectName.trim();
  }
  if (Array.isArray(event.workspacePaths) && typeof event.workspacePaths[0] === "string") {
    const p = event.workspacePaths[0].replace(/[\\/]+$/, "");
    const base = path.win32.basename(p);
    if (base) return base;
  }
  if (typeof event.cwd === "string") {
    const p = event.cwd.replace(/[\\/]+$/, "");
    const base = path.win32.basename(p);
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
    this.projects = new Map(); // Current owners only, indexed by IPC conversationId.
    this._owners = new Map(); // project key -> current conversationId
    this._retired = new Map();
    this._dismissed = new Map();
    this._revision = 0;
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

  _remove(project, retainedIdentity = project) {
    const { conversationId, projectKey, updatedAt, revision } = project;
    this.projects.delete(conversationId);
    this._owners.delete(projectKey);
    this._rememberIdentity(retainedIdentity);
    if (project.dismissed && projectKey === retainedIdentity.projectKey) {
      remember(this._dismissed, projectKey, { updatedAt, revision });
    }
    if (this.transientPetState?.conversationId === conversationId) this.transientPetState = null;
    this.emit("projectRemoved", conversationId);
  }

  _rememberIdentity({ conversationId, projectKey, projectId, workspacePath, updatedAt, rootConversationId }) {
    remember(this._retired, conversationId, { projectKey, projectId, workspacePath, updatedAt, rootConversationId });
  }

  // Late metadata must compete using the original hook's timestamp and arrival order.
  _claim(project) {
    const { projectKey, conversationId, updatedAt, revision } = project;
    const existing = this.projects.get(conversationId);
    const owner = this.projects.get(this._owners.get(projectKey));
    const previous = owner || this._dismissed.get(projectKey);
    if (previous && (updatedAt < previous.updatedAt ||
        (updatedAt === previous.updatedAt && revision < previous.revision))) {
      // A provisional bubble can lose when its real project becomes known.
      // Unlink its original key, never the winner's key.
      if (existing) {
        this._remove(existing, project);
        this._emitChange();
      } else {
        this._rememberIdentity(project);
      }
      return false;
    }

    if (existing && existing.projectKey !== projectKey) this._owners.delete(existing.projectKey);
    if (owner && owner.conversationId !== conversationId) this._remove(owner);
    this._retired.delete(conversationId);
    this._dismissed.delete(projectKey);
    this._owners.set(projectKey, conversationId);
    this.projects.set(conversationId, project);
    return true;
  }

  handleHookEnvelope(envelope) {
    const now = Number.isFinite(envelope?.receivedAt) ? envelope.receivedAt : Date.now();
    const event = envelope?.event || envelope;
    const conversationId = event?.conversationId;
    if (typeof conversationId !== "string" || !conversationId.trim()) return null;

    const hookName = event.hookEventName || "PreInvocation";
    const existing = this.projects.get(conversationId);
    const known = existing || this._retired.get(conversationId);
    if (known && now < known.updatedAt) return null;
    const projectId = known?.projectId || realProjectId(envelope.projectId) || realProjectId(event.projectId);
    const rootConversationId = event.rootConversationId || envelope.rootConversationId || known?.rootConversationId || conversationId;
    const projectKey = projectId ? `id:${projectId}` :
      workspaceKey(event.workspacePaths) || known?.projectKey || `conversation:${rootConversationId}`;
    const newTurn = hookName === "SessionStart" || (hookName === "PreInvocation" && event.invocationNum === 0);
    const firstPath = Array.isArray(event.workspacePaths) && typeof event.workspacePaths[0] === "string"
      ? event.workspacePaths[0] : "";
    const workspacePath = firstPath || known?.workspacePath || "";
    const project = existing ? { ...existing } : {
      conversationId,
      host: envelope.host === "antigravity" ? "antigravity" : "agy-lab",
      projectName: deriveProjectName({ ...event, workspacePaths: [workspacePath] }),
      transcriptPath: event.transcriptPath || "",
      modelName: event.modelName || "",
      status: "running",
      petAction: "thinking",
      activeTool: "",
      toolStartedAt: 0,
      subagentCount: 0,
      latestResponse: "",
      lastUserInput: "",
      dismissed: false
    };

    Object.assign(project, { projectId, projectKey, workspacePath, rootConversationId, updatedAt: now, revision: ++this._revision });
    if (!this._claim(project)) return null;
    if (envelope.lsAddress) this.lsCredentials.lsAddress = envelope.lsAddress;
    if (envelope.csrfToken) this.lsCredentials.csrfToken = envelope.csrfToken;
    this.lastActivityAt = this._revision === 1 ? now : Math.max(this.lastActivityAt, now);

    if (this.transientPetState?.conversationId === conversationId && this.transientPetState.state !== "wake") {
      this.transientPetState = null;
    }
    if (newTurn) {
      project.activeTool = "";
      project.toolStartedAt = 0;
      project.subagentCount = 0;
      project.latestResponse = "";
      project.lastUserInput = "";
    }
    if (existing?.status === "error" && hookName !== "PostInvocation") project.latestResponse = "";
    project.completedAt = null;
    if (firstPath || event.projectName) project.projectName = deriveProjectName(event);
    if (event.transcriptPath) {
      project.transcriptPath = event.transcriptPath;
    }
    if (event.lastUserInput) {
      project.lastUserInput = event.lastUserInput;
    }
    if (event.latestResponse && typeof event.latestResponse === "string") {
      project.latestResponse = event.latestResponse;
    }

    switch (hookName) {
      case "SessionStart":
        project.status = "running";
        project.petAction = "thinking";
        project.dismissed = false;
        this.transientPetState = { conversationId, state: "wake", until: now + 1200 };
        break;

      case "PreInvocation":
        project.status = "running";
        project.petAction = "thinking";
        project.activeTool = "";
        project.toolStartedAt = 0;
        if (newTurn) project.dismissed = false;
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
          project.latestResponse = `Tool error: ${event.error}`;
          this.transientPetState = { conversationId, state: "error", until: now + 2500 };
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
          project.latestResponse = event.error ? `Error: ${event.error}` : event.latestResponse || "";
          project.lastUserInput = "";
          project.dismissed = false;
          this.transientPetState = { conversationId, state: "error", until: now + 2500 };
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
          this.transientPetState = { conversationId, state: "done", until: now + 2600 };
        }
        break;
      }

      default:
        break;
    }

    this._emitChange(now);
    return project;
  }

  updateLatestResponse(conversationId, text, revision) {
    const project = this.projects.get(conversationId);
    if (!project || !text || project.status === "error") return;
    if (revision !== undefined && revision !== project.revision) return;
    if (project.latestResponse !== text) {
      project.latestResponse = text;
      this._emitChange();
    }
  }

  updateProjectTitle(conversationId, title, revision) {
    this.applyConversationSync(conversationId, { title }, revision);
  }

  reconcileRunState(conversationId, runState, revision) {
    this.applyConversationSync(conversationId, { runState }, revision);
  }

  applyConversationSync(conversationId, { projectId, rootConversationId, title, runState }, revision) {
    let project = this.projects.get(conversationId);
    if (!project || (revision !== undefined && revision !== project.revision)) return;
    let changed = false;
    const id = realProjectId(projectId);
    const rootId = typeof rootConversationId === "string" && rootConversationId.trim() || project.rootConversationId;
    const key = (id && !project.projectId) ? `id:${id}` :
      project.projectKey.startsWith("conversation:") ? `conversation:${rootId}` : project.projectKey;
    if (key !== project.projectKey || rootId !== project.rootConversationId) {
      const identified = { ...project, rootConversationId: rootId, projectId: project.projectId || id, projectKey: key };
      if (!this._claim(identified)) return;
      project = identified;
      changed = true;
    }
    const cleanTitle = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    if (cleanTitle && (project.conversationTitle !== cleanTitle || (!project.workspacePath && project.projectName !== cleanTitle))) {
      project.conversationTitle = cleanTitle;
      if (!project.workspacePath) project.projectName = cleanTitle;
      changed = true;
    }
    if (runState === "RUN_STATE_IDLE" && (project.status === "running" || project.status === "waiting_approval")) {
      project.status = "completed";
      project.petAction = "done";
      project.activeTool = "";
      project.toolStartedAt = 0;
      project.completedAt = Date.now();
      if (this.resurfaceOnComplete) project.dismissed = false;
      changed = true;
    }
    if (changed) this._emitChange();
  }

  dismissBubble(conversationId) {
    const project = this.projects.get(conversationId);
    if (!project) return false;
    project.dismissed = true;
    // Remove completed/error records once dismissed so memory stays tiny
    if (project.status === "completed" || project.status === "error") {
      this._remove(project);
    }
    this._emitChange();
    return true;
  }

  clearAll() {
    const removed = [...this.projects.keys()];
    this.projects.clear();
    this._owners.clear();
    this._retired.clear();
    this._dismissed.clear();
    this.transientPetState = null;
    for (const id of removed) this.emit("projectRemoved", id);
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

    const next = this.resolvePetState(now);
    if (changed || next !== this._lastBroadcastState) {
      this._emitChange(now);
    }
  }

  getVisibleBubbles() {
    const list = [];
    for (const p of this.projects.values()) {
      if (p.dismissed) continue;
      list.push({
        conversationId: p.conversationId,
        host: p.host,
        rootConversationId: p.rootConversationId,
        conversationTitle: p.conversationTitle || "",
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
    const snapshot = this.getSnapshot(now);
    this._lastBroadcastState = snapshot.petState;
    this.emit("change", snapshot);
  }
}

module.exports = {
  StateStore,
  STATE_FALLBACK_CHAIN,
  classifyToolAction,
  deriveProjectName
};
