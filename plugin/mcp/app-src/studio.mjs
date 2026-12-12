import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "agy-pet-studio", version: "2.0.0" }, {});

let state = {
  config: null,
  pets: [],
  overlayRunning: false,
  bubbles: [],
  dataDir: ""
};

const elNotice = document.getElementById("notice");
const elOverlayDot = document.getElementById("overlay-dot");
const elOverlayLabel = document.getElementById("overlay-label");
const elOverlayToggle = document.getElementById("btn-toggle-overlay");
const elPetGrid = document.getElementById("pet-grid");
const elDrop = document.getElementById("dropzone");
const elFileInput = document.getElementById("file-input");
const elPetName = document.getElementById("pet-name-input");

const elScale = document.getElementById("input-scale");
const elScaleVal = document.getElementById("val-scale");
const elBubbleW = document.getElementById("input-bubble-width");
const elBubbleWVal = document.getElementById("val-bubble-width");
const elBubbleL = document.getElementById("input-bubble-lines");
const elBubbleLVal = document.getElementById("val-bubble-lines");

const elPrivacy = document.getElementById("toggle-privacy");
const elKeepFullscreen = document.getElementById("toggle-keep-fullscreen");
const elFullscreen = document.getElementById("toggle-fullscreen");
const elSound = document.getElementById("toggle-sound");
const elAutoDismiss = document.getElementById("toggle-autodismiss");
const elSnap = document.getElementById("toggle-snap");

let noticeTimer = null;
function showNotice(msg) {
  elNotice.textContent = msg;
  elNotice.classList.add("visible");
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => elNotice.classList.remove("visible"), 3200);
}

// Tabs
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".pane").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`pane-${btn.dataset.tab}`)?.classList.add("active");
  });
});

async function callTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.structuredContent) {
    state = res.structuredContent;
    render();
  }
  return res;
}

function render() {
  const cfg = state.config;

  // Overlay status bar
  elOverlayDot.classList.toggle("on", Boolean(state.overlayRunning));
  elOverlayLabel.textContent = state.overlayRunning ? "桌面悬浮已运行" : "桌面悬浮未运行";
  elOverlayToggle.textContent = state.overlayRunning ? "停止" : "启动";

  // Pet grid
  elPetGrid.innerHTML = "";
  if (!state.pets || state.pets.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-box";
    empty.textContent = "尚未添加自定义宠物。拖入或选择 PNG / GIF / WebP / SVG 或 .agypet 宠物包即可启用。";
    elPetGrid.appendChild(empty);
  } else {
    for (const pet of state.pets) {
      const isActive = cfg?.activePetId === pet.id;
      const card = document.createElement("div");
      card.className = `pet-card${isActive ? " active" : ""}`;

      const thumb = document.createElement("div");
      thumb.className = "pet-thumb";
      if (pet.previewDataUrl) {
        const img = document.createElement("img");
        img.src = pet.previewDataUrl;
        img.alt = pet.name;
        thumb.appendChild(img);
      }
      card.appendChild(thumb);

      const title = document.createElement("div");
      title.className = "pet-name";
      title.textContent = pet.name;
      card.appendChild(title);

      const meta = document.createElement("div");
      meta.className = "pet-meta";
      meta.textContent = pet.availableStates.join(" / ");
      card.appendChild(meta);

      const actions = document.createElement("div");
      actions.className = "pet-actions";

      const useBtn = document.createElement("button");
      useBtn.className = isActive ? "btn btn-solid" : "btn";
      useBtn.textContent = isActive ? "使用中" : "启用";
      useBtn.addEventListener("click", async () => {
        await callTool("app_set_active_pet", { petId: pet.id });
        showNotice(`已启用：${pet.name}`);
      });

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-danger";
      delBtn.textContent = "移除";
      delBtn.addEventListener("click", async () => {
        await callTool("app_delete_pet", { petId: pet.id });
        showNotice(`已移除：${pet.name}`);
      });

      actions.appendChild(useBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);
      elPetGrid.appendChild(card);
    }
  }

  if (!cfg) return;

  elScale.value = String(cfg.scale ?? 1.0);
  elScaleVal.textContent = `${Math.round((cfg.scale ?? 1.0) * 100)}%`;

  elBubbleW.value = String(cfg.bubble?.maxWidthPx ?? 268);
  elBubbleWVal.textContent = `${cfg.bubble?.maxWidthPx ?? 268}px`;

  elBubbleL.value = String(cfg.bubble?.maxLines ?? 2);
  elBubbleLVal.textContent = `${cfg.bubble?.maxLines ?? 2}`;

  elPrivacy.checked = Boolean(cfg.bubble?.privacyMode);
  elKeepFullscreen.checked = Boolean(cfg.behavior?.keepAboveFullscreen);
  elFullscreen.checked = cfg.behavior?.hideOnFullscreen !== false && !cfg.behavior?.keepAboveFullscreen;
  elSound.checked = Boolean(cfg.behavior?.soundEnabled);
  elAutoDismiss.checked = Boolean(cfg.bubble?.autoDismissOnFocus);
  elSnap.checked = cfg.behavior?.snapToEdges !== false;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadFileList(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;
  try {
    showNotice("正在导入宠物素材...");
    const encoded = [];
    for (const f of files) {
      const base64 = await readFileAsBase64(f);
      encoded.push({ filename: f.name, base64 });
    }
    const customName = elPetName.value.trim();
    await callTool("app_import_pet_files", { name: customName, files: encoded });
    elPetName.value = "";
    elFileInput.value = "";
    showNotice("已导入并自动启用桌面宠物");
  } catch (err) {
    showNotice(`导入失败：${err?.message || err}`);
  }
}

document.getElementById("btn-pick-files").addEventListener("click", () => elFileInput.click());
elFileInput.addEventListener("change", () => uploadFileList(elFileInput.files));

elDrop.addEventListener("dragover", (e) => {
  e.preventDefault();
  elDrop.classList.add("drag-over");
});
elDrop.addEventListener("dragleave", () => elDrop.classList.remove("drag-over"));
elDrop.addEventListener("drop", (e) => {
  e.preventDefault();
  elDrop.classList.remove("drag-over");
  uploadFileList(e.dataTransfer?.files);
});

elOverlayToggle.addEventListener("click", async () => {
  await callTool("app_toggle_overlay", { enabled: !state.overlayRunning });
});

elScale.addEventListener("input", () => {
  elScaleVal.textContent = `${Math.round(Number(elScale.value) * 100)}%`;
});
elScale.addEventListener("change", () => {
  callTool("app_update_config", { patch: { scale: Number(elScale.value) } });
});

document.querySelectorAll(".preset-scale").forEach((btn) => {
  btn.addEventListener("click", () => {
    callTool("app_update_config", { patch: { scale: Number(btn.dataset.scale) } });
  });
});

elBubbleW.addEventListener("input", () => {
  elBubbleWVal.textContent = `${elBubbleW.value}px`;
});
elBubbleW.addEventListener("change", () => {
  callTool("app_update_config", { patch: { bubble: { maxWidthPx: Number(elBubbleW.value) } } });
});

elBubbleL.addEventListener("input", () => {
  elBubbleLVal.textContent = `${elBubbleL.value}`;
});
elBubbleL.addEventListener("change", () => {
  callTool("app_update_config", { patch: { bubble: { maxLines: Number(elBubbleL.value) } } });
});

elPrivacy.addEventListener("change", () => {
  callTool("app_update_config", { patch: { bubble: { privacyMode: elPrivacy.checked } } });
});
elKeepFullscreen.addEventListener("change", () => {
  const keep = elKeepFullscreen.checked;
  callTool("app_update_config", {
    patch: {
      behavior: {
        keepAboveFullscreen: keep,
        hideOnFullscreen: keep ? false : state.config?.behavior?.hideOnFullscreen
      }
    }
  });
});
elFullscreen.addEventListener("change", () => {
  const hide = elFullscreen.checked;
  callTool("app_update_config", {
    patch: {
      behavior: {
        hideOnFullscreen: hide,
        keepAboveFullscreen: hide ? false : state.config?.behavior?.keepAboveFullscreen
      }
    }
  });
});
elSound.addEventListener("change", () => {
  callTool("app_update_config", { patch: { behavior: { soundEnabled: elSound.checked } } });
});
elAutoDismiss.addEventListener("change", () => {
  callTool("app_update_config", { patch: { bubble: { autoDismissOnFocus: elAutoDismiss.checked } } });
});
elSnap.addEventListener("change", () => {
  callTool("app_update_config", { patch: { behavior: { snapToEdges: elSnap.checked } } });
});

// Wire MCP App lifecycle before connect()
app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state = result.structuredContent;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  await callTool("app_get_state");
}

boot().catch((err) => showNotice(`初始化失败：${err?.message || err}`));
