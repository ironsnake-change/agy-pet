"use strict";

(() => {
  window.AgyOverlay = window.AgyOverlay || {};

  window.AgyOverlay.createSpriteSheetRenderer = function createSpriteSheetRenderer(canvasEl) {
    let animId = null;
    let img = null;
    let frameIdx = 0;
    let lastTick = 0;

    function stop() {
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
      }
    }

    function start(asset, sheetCfg, width, height, pixelated) {
      stop();
      const dpr = window.devicePixelRatio || 1;
      canvasEl.width = Math.max(1, Math.round(width * dpr));
      canvasEl.height = Math.max(1, Math.round(height * dpr));
      canvasEl.style.margin = "0";
      canvasEl.style.width = "100%";
      canvasEl.style.height = "100%";

      const ctx = canvasEl.getContext("2d");
      const fw = sheetCfg.frameWidth || 64;
      const fh = sheetCfg.frameHeight || 64;
      const fps = sheetCfg.fps || 10;
      const frameCount = asset.frames || 1;
      const frameInterval = 1000 / fps;

      if (!img || img.dataset?.src !== asset.url) {
        img = new Image();
        img.dataset = { src: asset.url };
        img.src = asset.url;
        frameIdx = 0;
      }

      const draw = (ts) => {
        if (ts - lastTick >= frameInterval) {
          lastTick = ts;
          if (img.complete && img.naturalWidth > 0) {
            ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
            ctx.imageSmoothingEnabled = !pixelated;
            ctx.drawImage(
              img,
              frameIdx * fw,
              0,
              fw,
              fh,
              0,
              0,
              canvasEl.width,
              canvasEl.height
            );
            if (asset.loop !== false || frameIdx < frameCount - 1) {
              frameIdx = (frameIdx + 1) % frameCount;
            }
          }
        }
        animId = requestAnimationFrame(draw);
      };
      animId = requestAnimationFrame(draw);
    }

    return { start, stop };
  };
})();
