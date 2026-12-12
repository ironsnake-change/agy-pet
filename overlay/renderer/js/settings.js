"use strict";

(() => {
  const statusBanner = document.getElementById("status-banner");
  const petGrid = document.getElementById("pet-grid");
  const dropzone = document.getElementById("dropzone");

  const infoDataDir = document.getElementById("info-data-dir");
  const infoPort = document.getElementById("info-port");

  const inputScale = document.getElementById("input-scale");
  const valScale = document.getElementById("val-scale");
  const inputBubbleWidth = document.getElementById("input-bubble-width");
  const valBubbleWidth = document.getElementById("val-bubble-width");
  const inputBubbleLines = document.getElementById("input-bubble-lines");
  const valBubbleLines = document.getElementById("val-bubble-lines");

  const togglePrivacy = document.getElementById("toggle-privacy");
  const toggleKeepFullscreen = document.getElementById("toggle-keep-fullscreen");
  const toggleFullscreen = document.getElementById("toggle-fullscreen");
  const toggleSound = document.getElementById("toggle-sound");
  const toggleAutoDismiss = document.getElementById("toggle-autodismiss");
  const toggleSnap = document.getElementById("toggle-snap");

  let config = null;
  let pets = [];
  let bannerTimer = null;

  function notify(msg) {
    statusBanner.textContent = msg;
    statusBanner.classList.add("visible");
    if (bannerTimer) clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => statusBanner.classList.remove("visible"), 3600);
  }

  // Tab navigation
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      const panel = document.getElementById(`tab-${btn.dataset.tab}`);
      if (panel) panel.classList.add("active");
    });
  });

  function renderPets() {
    petGrid.innerHTML = "";
    if (!pets || pets.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-pets";
      empty.textContent = "尚未导入任何自定义宠物。点击上方按钮或直接拖入图片、动图、文件夹或 .agypet 宠物包即可开始使用。";
      petGrid.appendChild(empty);
      return;
    }

    for (const pet of pets) {
      const isActive = config?.activePetId === pet.id;
      const card = document.createElement("div");
      card.className = `pet-card${isActive ? " active" : ""}`;

      const thumb = document.createElement("div");
      thumb.className = "pet-thumb";
      if (pet.previewUrl) {
        const img = document.createElement("img");
        img.src = pet.previewUrl;
        img.alt = pet.name;
        thumb.appendChild(img);
      }
      card.appendChild(thumb);

      const nameEl = document.createElement("div");
      nameEl.className = "pet-meta-name";
      nameEl.textContent = pet.name;
      card.appendChild(nameEl);

      const statesEl = document.createElement("div");
      statesEl.className = "pet-meta-states";
      statesEl.textContent = `已配置状态 (${pet.availableStates.length}): ${pet.availableStates.join(", ")}`;
      card.appendChild(statesEl);

      const actions = document.createElement("div");
      actions.className = "pet-actions";

      const useBtn = document.createElement("button");
      useBtn.className = isActive ? "btn btn-primary" : "btn";
      useBtn.textContent = isActive ? "当前使用" : "启用";
      useBtn.addEventListener("click", async () => {
        const res = await window.agyPet.setActivePet(pet.id);
        config = res.config;
        renderPets();
        notify(`已切换桌面宠物为：${pet.name}`);
      });

      const exportBtn = document.createElement("button");
      exportBtn.className = "btn";
      exportBtn.textContent = "导出";
      exportBtn.addEventListener("click", async () => {
        const res = await window.agyPet.exportPetArchive(pet.id);
        if (res.ok) notify(`已导出宠物包：${res.outputPath}`);
        else if (!res.canceled) notify(`导出失败：${res.error}`);
      });

      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-danger";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", async () => {
        const res = await window.agyPet.deletePet(pet.id);
        pets = res.pets;
        renderPets();
        notify(`已删除宠物：${pet.name}`);
      });

      actions.appendChild(useBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);

      petGrid.appendChild(card);
    }
  }

  function renderSettings() {
    if (!config) return;
    inputScale.value = String(config.scale);
    valScale.textContent = `${Math.round(config.scale * 100)}%`;

    inputBubbleWidth.value = String(config.bubble.maxWidthPx);
    valBubbleWidth.textContent = `${config.bubble.maxWidthPx}px`;

    inputBubbleLines.value = String(config.bubble.maxLines);
    valBubbleLines.textContent = `${config.bubble.maxLines} 行`;

    togglePrivacy.checked = Boolean(config.bubble.privacyMode);
    toggleKeepFullscreen.checked = Boolean(config.behavior.keepAboveFullscreen);
    toggleFullscreen.checked = config.behavior.hideOnFullscreen !== false && !config.behavior.keepAboveFullscreen;
    toggleSound.checked = Boolean(config.behavior.soundEnabled);
    toggleAutoDismiss.checked = Boolean(config.bubble.autoDismissOnFocus);
    toggleSnap.checked = config.behavior.snapToEdges !== false;
  }

  // Import buttons
  async function handleImportResult(res) {
    if (!res) return;
    if (res.ok) {
      pets = res.pets;
      config = res.config;
      renderPets();
      notify(`已成功导入并启用宠物：${res.pet.name}`);
    } else if (!res.canceled) {
      notify(`导入失败：${res.error}`);
    }
  }

  document.getElementById("btn-import-folder").addEventListener("click", async () => {
    handleImportResult(await window.agyPet.pickAndImportFolder());
  });
  document.getElementById("btn-import-file").addEventListener("click", async () => {
    handleImportResult(await window.agyPet.pickAndImportFile());
  });
  document.getElementById("btn-import-archive").addEventListener("click", async () => {
    handleImportResult(await window.agyPet.pickAndImportArchive());
  });

  // Drag & Drop import
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone.addEventListener("drop", async (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    const file = e.dataTransfer?.files?.[0];
    if (file && file.path) {
      handleImportResult(await window.agyPet.importDroppedPath(file.path));
    }
  });

  // Settings listeners
  inputScale.addEventListener("input", () => {
    valScale.textContent = `${Math.round(Number(inputScale.value) * 100)}%`;
  });
  inputScale.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({ scale: Number(inputScale.value) });
  });

  document.querySelectorAll(".preset-scale").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const s = Number(btn.dataset.scale);
      config = await window.agyPet.updateConfig({ scale: s });
      renderSettings();
    });
  });

  inputBubbleWidth.addEventListener("input", () => {
    valBubbleWidth.textContent = `${inputBubbleWidth.value}px`;
  });
  inputBubbleWidth.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({
      bubble: { maxWidthPx: Number(inputBubbleWidth.value) }
    });
  });

  inputBubbleLines.addEventListener("input", () => {
    valBubbleLines.textContent = `${inputBubbleLines.value} 行`;
  });
  inputBubbleLines.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({
      bubble: { maxLines: Number(inputBubbleLines.value) }
    });
  });

  togglePrivacy.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({ bubble: { privacyMode: togglePrivacy.checked } });
  });
  toggleKeepFullscreen.addEventListener("change", async () => {
    const keep = toggleKeepFullscreen.checked;
    config = await window.agyPet.updateConfig({
      behavior: {
        keepAboveFullscreen: keep,
        hideOnFullscreen: keep ? false : config?.behavior?.hideOnFullscreen
      }
    });
    renderSettings();
  });
  toggleFullscreen.addEventListener("change", async () => {
    const hide = toggleFullscreen.checked;
    config = await window.agyPet.updateConfig({
      behavior: {
        hideOnFullscreen: hide,
        keepAboveFullscreen: hide ? false : config?.behavior?.keepAboveFullscreen
      }
    });
    renderSettings();
  });
  toggleSound.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({ behavior: { soundEnabled: toggleSound.checked } });
  });
  toggleAutoDismiss.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({ bubble: { autoDismissOnFocus: toggleAutoDismiss.checked } });
  });
  toggleSnap.addEventListener("change", async () => {
    config = await window.agyPet.updateConfig({ behavior: { snapToEdges: toggleSnap.checked } });
  });

  async function init() {
    const data = await window.agyPet.getBootstrap();
    config = data.config;
    pets = data.pets;
    infoDataDir.textContent = data.dataDir;
    infoPort.textContent = String(data.port);
    renderPets();
    renderSettings();

    window.agyPet.onConfigUpdate((nextCfg) => {
      config = nextCfg;
      renderSettings();
      renderPets();
    });

    window.agyPet.onPetsUpdate(({ pets: nextPets }) => {
      pets = nextPets;
      renderPets();
    });
  }

  init();
})();
