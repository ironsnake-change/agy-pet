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
  let hitFrame = 0;
  let hitRevision = 0;
  let gesture = null;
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

  function hitTest(e) {
    if (gesture) {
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
  }
  // Moving the transparent window itself can send leave without another mousemove.
  // Recheck the stationary cursor after layout instead of locking into click-through.
  function refreshHitTest() {
    if (hitFrame) return;
    hitFrame = requestAnimationFrame(async () => {
      hitFrame = 0;
      const revision = ++hitRevision;
      const point = await window.agyPet.cursorInOverlay();
      if (point && revision === hitRevision && !gesture) hitTest(point);
    });
  }
  window.addEventListener("mousemove", e => { ++hitRevision; hitTest(e); });
  window.addEventListener("mouseleave", refreshHitTest);
  const layoutObserver = new ResizeObserver(refreshHitTest);
  layoutObserver.observe(petShellEl);
  layoutObserver.observe(bubbleStackEl);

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

  petShellEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || gesture) return;
    const resize = resizeHandleEl.contains(e.target);
    gesture = { id: e.pointerId, resize, x: e.screenX, y: e.screenY, scale: config?.scale || 1, moved: false };
    if (e.isTrusted) {
      try { petShellEl.setPointerCapture(e.pointerId); } catch { /* Pointer may already be up. */ }
    }
    setMousePassThrough(false);
    if (!resize) window.agyPet.beginOverlayDrag();
    e.preventDefault();
  });

  function move(e) {
    const g = gesture;
    const dx = e.screenX - g.x;
    const dy = e.screenY - g.y;
    if (!g.moved && Math.max(Math.abs(dx), Math.abs(dy)) <= 2) return;
    g.moved = true;
    if (g.resize) applyScale(g.scale + dx / (activePet?.baseSize?.width || 128));
    else window.agyPet.moveOverlayDrag(dx, dy);
  }

  function finish(e, released = false) {
    const g = gesture;
    if (!g || (e && e.pointerId !== g.id)) return;
    if (released) move(e);
    gesture = null;
    if (petShellEl.hasPointerCapture(g.id)) petShellEl.releasePointerCapture(g.id);
    if (!g.resize) {
      window.agyPet.endOverlayDrag();
      if (!g.moved && released) window.agyPet.triggerPetInteraction("click");
    }
    if (released) hitTest(e);
    else setMousePassThrough(true);
    refreshHitTest();
  }

  window.addEventListener("pointermove", e => {
    if (gesture?.id !== e.pointerId) return;
    if (!(e.buttons & 1)) finish(e);
    else move(e);
  });
  window.addEventListener("pointerup", e => finish(e, true));
  window.addEventListener("pointercancel", e => finish(e));
  petShellEl.addEventListener("lostpointercapture", e => finish(e));
  window.addEventListener("blur", () => finish());
  window.agyPet.onVisibility(visible => {
    ++hitRevision;
    finish();
    currentIgnoringMouse = true;
    if (visible) refreshHitTest();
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
