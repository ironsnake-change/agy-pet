"use strict";

(() => {
  const {
    playSubtleChime,
    createSpriteSheetRenderer,
    createLive2dLiteRenderer,
    createBubbleStackController
  } = window.AgyOverlay;

  const stageEl = document.getElementById("stage");
  const bubbleStackEl = document.getElementById("bubble-stack");
  const petShellEl = document.getElementById("pet-shell");
  const petImgEl = document.getElementById("pet-img");
  const petCanvasEl = document.getElementById("pet-canvas");
  const resizeHandleEl = document.getElementById("resize-handle");
  const scaleToastEl = document.getElementById("scale-toast");

  let config = null;
  let activePet = null;
  let appState = { petState: "idle", bubbles: [], hasActiveWork: false };
  let scaleToastTimer = null;
  let scaleSaveTimer = null;
  let currentIgnoringMouse = true;
  let isDraggingWindow = false;
  let isDraggingResize = false;
  let resizeMode = false;

  const spriteRenderer = createSpriteSheetRenderer(petCanvasEl);
  const live2dRenderer = createLive2dLiteRenderer(petCanvasEl, () => appState.petState || "idle");
  const bubbleStack = createBubbleStackController({
    stageEl,
    bubbleStackEl,
    onDismiss: (cid) => window.agyPet.dismissBubble(cid),
    onFocus: (bubble) => window.agyPet.focusProject(bubble),
    onCompletedCue: (kind) => playSubtleChime(kind, Boolean(config?.behavior?.soundEnabled))
  });

  /* Click-through hit testing */
  function setMousePassThrough(ignore) {
    if (ignore === currentIgnoringMouse) return;
    currentIgnoringMouse = ignore;
    window.agyPet.setIgnoreMouseEvents(ignore);
  }

  function isPointInsideRect(x, y, rect, pad = 6) {
    if (!rect || rect.width === 0 || rect.height === 0) return false;
    return (
      x >= rect.left - pad &&
      x <= rect.right + pad &&
      y >= rect.top - pad &&
      y <= rect.bottom + pad
    );
  }

  window.addEventListener("mousemove", (e) => {
    if (isDraggingWindow || isDraggingResize) {
      setMousePassThrough(false);
      return;
    }
    const petRect = petShellEl.getBoundingClientRect();
    const petHit = isPointInsideRect(e.clientX, e.clientY, petRect, 8);
    const bubbleVisible = !bubbleStackEl.classList.contains("empty");
    const bubbleHit = bubbleVisible && isPointInsideRect(e.clientX, e.clientY, bubbleStackEl.getBoundingClientRect(), 12);
    setMousePassThrough(!(petHit || bubbleHit));

    if (petRect.width > 0) {
      const cx = petRect.left + petRect.width * 0.5;
      const cy = petRect.top + petRect.height * 0.45;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      live2dRenderer.setMouseTargetLean(dist < 140 ? Math.max(-1, Math.min(1, dx / 110)) * 0.0115 : 0);
    }
  });

  function resolveAssetForState(pet, requestedState) {
    if (!pet || !pet.states) return { stateKey: "idle", asset: null, exactMatch: false };
    const chain = pet.fallbackChain?.[requestedState] || [requestedState, "idle"];
    for (const key of chain) {
      if (pet.states[key]) {
        return { stateKey: key, asset: pet.states[key], exactMatch: key === requestedState };
      }
    }
    const firstKey = Object.keys(pet.states)[0];
    return { stateKey: firstKey || "idle", asset: firstKey ? pet.states[firstKey] : null, exactMatch: false };
  }

  function renderPet() {
    if (!activePet || !config) {
      spriteRenderer.stop();
      live2dRenderer.stop();
      petShellEl.style.display = "none";
      return;
    }
    petShellEl.style.display = "flex";

    const scale = Math.max(0.4, Math.min(2.5, Number(config.scale) || 1.0));
    const width = Math.round((activePet.baseSize?.width || 128) * scale);
    const height = Math.round((activePet.baseSize?.height || 128) * scale);
    petShellEl.style.width = `${width}px`;
    petShellEl.style.height = `${height}px`;

    const offsetY = Number(activePet.bubbleAnchor?.offsetY ?? -8);
    bubbleStackEl.style.marginBottom = `${Math.max(4, 12 - offsetY)}px`;

    const requested = appState.petState || "idle";
    const pixelated = Boolean(activePet.pixelated);
    petImgEl.classList.toggle("pixelated", pixelated);
    petCanvasEl.classList.toggle("pixelated", pixelated);

    if (activePet.renderer === "live2d-lite") {
      spriteRenderer.stop();
      petShellEl.className = resizeMode ? "resize-active" : "";
      petImgEl.style.display = "none";
      petCanvasEl.style.display = "block";
      live2dRenderer.start(activePet, width, height);
      return;
    }

    live2dRenderer.stop();
    const { asset, exactMatch } = resolveAssetForState(activePet, requested);
    petShellEl.className = resizeMode ? "resize-active" : "";
    if (!exactMatch || activePet.availableStates.length <= 1) {
      petShellEl.classList.add(`proc-${requested}`);
    }
    if (!asset) return;

    if (activePet.renderer === "spritesheet" && activePet.spriteSheet && asset.frames > 1) {
      petImgEl.style.display = "none";
      petCanvasEl.style.display = "block";
      spriteRenderer.start(asset, activePet.spriteSheet, width, height, pixelated);
    } else {
      spriteRenderer.stop();
      petCanvasEl.style.display = "none";
      petImgEl.style.display = "block";
      if (petImgEl.dataset.src !== asset.url) {
        petImgEl.dataset.src = asset.url;
        petImgEl.src = asset.url;
      }
    }
  }

  /* Pet drag, resize & context menu */
  function showScaleToast(scale) {
    scaleToastEl.textContent = `${Math.round(scale * 100)}%`;
    scaleToastEl.classList.add("visible");
    if (scaleToastTimer) clearTimeout(scaleToastTimer);
    scaleToastTimer = setTimeout(() => scaleToastEl.classList.remove("visible"), 950);
  }

  function applyScale(nextScale) {
    if (!config) return;
    const clamped = Math.round(Math.max(0.4, Math.min(2.5, nextScale)) * 100) / 100;
    config.scale = clamped;
    renderPet();
    showScaleToast(clamped);
    if (scaleSaveTimer) clearTimeout(scaleSaveTimer);
    scaleSaveTimer = setTimeout(() => {
      window.agyPet.updateConfig({ scale: clamped });
    }, 140);
  }

  petShellEl.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !resizeMode) return;
    e.preventDefault();
    applyScale((config?.scale || 1.0) + (e.deltaY < 0 ? 0.08 : -0.08));
  }, { passive: false });

  let resizeStartX = 0;
  let resizeStartScale = 1.0;
  resizeHandleEl.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    e.preventDefault();
    isDraggingResize = true;
    resizeStartX = e.screenX;
    resizeStartScale = config?.scale || 1.0;
    setMousePassThrough(false);
  });

  let dragStartScreenX = 0;
  let dragStartScreenY = 0;
  let dragMoved = false;
  petShellEl.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target === resizeHandleEl || resizeHandleEl.contains(e.target)) return;
    isDraggingWindow = true;
    dragMoved = false;
    dragStartScreenX = e.screenX;
    dragStartScreenY = e.screenY;
    setMousePassThrough(false);
  });

  window.addEventListener("mousemove", (e) => {
    if (isDraggingResize) {
      const dx = e.screenX - resizeStartX;
      const baseW = activePet?.baseSize?.width || 128;
      applyScale(resizeStartScale + dx / baseW);
      return;
    }
    if (isDraggingWindow) {
      const dx = e.screenX - dragStartScreenX;
      const dy = e.screenY - dragStartScreenY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        dragMoved = true;
        dragStartScreenX = e.screenX;
        dragStartScreenY = e.screenY;
        window.agyPet.moveOverlayBy(dx, dy);
      }
    }
  });

  window.addEventListener("mouseup", () => {
    if (isDraggingResize) {
      isDraggingResize = false;
      return;
    }
    if (isDraggingWindow) {
      isDraggingWindow = false;
      if (dragMoved) window.agyPet.endOverlayDrag();
      else window.agyPet.triggerPetInteraction("click");
    }
  });

  petShellEl.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    window.agyPet.openContextMenu();
  });

  window.addEventListener("blur", () => {
    if (!resizeMode) petShellEl.classList.remove("resize-active");
  });

  async function init() {
    const data = await window.agyPet.getBootstrap();
    config = data.config;
    activePet = data.activePet;
    appState = data.state;

    renderPet();
    bubbleStack.render(appState.bubbles, config);

    window.agyPet.onStateUpdate((nextState) => {
      appState = nextState;
      renderPet();
      bubbleStack.render(appState.bubbles, config);
    });

    window.agyPet.onConfigUpdate((nextConfig) => {
      config = nextConfig;
      renderPet();
      bubbleStack.render(appState.bubbles, config);
    });

    window.agyPet.onPetsUpdate(({ activePet: nextPet }) => {
      activePet = nextPet;
      renderPet();
    });

    window.agyPet.onResizeModeToggle((enabled) => {
      resizeMode = Boolean(enabled);
      petShellEl.classList.toggle("resize-active", resizeMode);
    });
  }

  init();
})();
