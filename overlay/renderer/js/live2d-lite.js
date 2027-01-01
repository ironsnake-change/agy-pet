"use strict";

(() => {
  window.AgyOverlay = window.AgyOverlay || {};

  window.AgyOverlay.createLive2dLiteRenderer = function createLive2dLiteRenderer(canvasEl, getPetState) {
    let animId = null;
    let stateImages = {};
    let layerImages = {};
    let loadedPetId = null;
    let lastDraw = 0;
    let lastState = "idle";
    let snowMotes = [];
    let mouseTargetLean = 0;
    let mouseCurrentLean = 0;

    const blink = {
      nextAt: performance.now() + 2600,
      phase: "open",
      phaseEnd: 0,
      doublePending: false
    };

    const motion = {
      bodyPhase: 0,
      breezePhase: 0,
      charmPhase: 0,
      ringAngle: 0,
      bodyFreq: 1.45,
      bodyAmp: 0.017,
      baseTilt: 0,
      breezeSpeed: 1.0,
      breezeScale: 1.0,
      liftY: 0,
      scaleMod: 1.0,
      alpha: 1.0
    };

    function stop() {
      if (animId !== null) {
        cancelAnimationFrame(animId);
        animId = null;
      }
    }

    function setMouseTargetLean(val) {
      mouseTargetLean = val;
    }

    function ensureImages(pet) {
      if (loadedPetId === pet.id) return;
      loadedPetId = pet.id;
      stateImages = {};
      layerImages = {};
      for (const [k, st] of Object.entries(pet.states || {})) {
        if (!st?.url) continue;
        const im = new Image();
        im.src = st.url;
        stateImages[k] = im;
      }
      for (const [k, ly] of Object.entries(pet.layers || {})) {
        if (!ly?.url) continue;
        const im = new Image();
        im.src = ly.url;
        layerImages[k] = im;
      }
    }

    function spawnSnowMotes(w, h) {
      snowMotes = Array.from({ length: 5 }, (_, i) => ({
        x: w * (0.2 + i * 0.15 + (Math.random() - 0.5) * 0.08),
        y: h * (0.14 + Math.random() * 0.25),
        vy: 0.28 + Math.random() * 0.22,
        vx: (Math.random() - 0.5) * 0.18,
        size: 2.2 + Math.random() * 1.8,
        alpha: 0.85,
        born: performance.now()
      }));
    }

    function stepBlink(now, state) {
      if (state === "sleep") return "blink_closed";
      if (state === "done" || state === "click") return stateImages.done ? "done" : "idle";
      if (state === "error" || state === "drag") return stateImages.error ? "error" : "idle";

      if (blink.phase === "open") {
        if (now >= blink.nextAt) {
          blink.phase = "half_in";
          blink.phaseEnd = now + 45;
        }
        return "idle";
      }
      if (blink.phase === "half_in") {
        if (now >= blink.phaseEnd) {
          blink.phase = "closed";
          blink.phaseEnd = now + 70;
        }
        return stateImages.blink_half ? "blink_half" : "idle";
      }
      if (blink.phase === "closed") {
        if (now >= blink.phaseEnd) {
          blink.phase = "half_out";
          blink.phaseEnd = now + 45;
        }
        return stateImages.blink_closed ? "blink_closed" : "idle";
      }
      if (blink.phase === "half_out") {
        if (now >= blink.phaseEnd) {
          blink.phase = "open";
          if (blink.doublePending) {
            blink.doublePending = false;
            blink.nextAt = now + 140;
          } else {
            const slowFactor = state === "thinking" || state === "reading" ? 1.45 : 1.0;
            blink.nextAt = now + (3100 + Math.random() * 3200) * slowFactor;
            blink.doublePending = Math.random() < 0.18;
          }
        }
        return stateImages.blink_half ? "blink_half" : "idle";
      }
      return "idle";
    }

    function start(pet, width, height) {
      if (loadedPetId !== pet.id) stop();
      ensureImages(pet);

      const dpr = window.devicePixelRatio || 1;
      const padX = 24;
      const padY = 20;
      const cw = Math.round((width + padX * 2) * dpr);
      const ch = Math.round((height + padY * 2) * dpr);
      if (canvasEl.width !== cw || canvasEl.height !== ch) {
        canvasEl.width = cw;
        canvasEl.height = ch;
      }
      canvasEl.style.width = `${width + padX * 2}px`;
      canvasEl.style.height = `${height + padY * 2}px`;
      canvasEl.style.margin = `-${padY}px -${padX}px`;

      if (animId !== null) return;

      const ctx = canvasEl.getContext("2d");

      const tick = (now) => {
        animId = requestAnimationFrame(tick);
        const elapsedMs = now - lastDraw;
        if (elapsedMs < 32) return;
        const dt = Math.min(0.06, Math.max(0.016, elapsedMs * 0.001));
        lastDraw = now;

        const curState = getPetState() || "idle";
        if (curState === "done" && lastState !== "done") {
          spawnSnowMotes(canvasEl.width, canvasEl.height);
        }
        lastState = curState;

        const imgKey = stepBlink(now, curState);
        const img = stateImages[imgKey] || stateImages.idle;
        if (!img || !img.complete || img.naturalWidth === 0) return;

        const curDpr = window.devicePixelRatio || 1;
        const drawW = Math.round(canvasEl.width - padX * 2 * curDpr);
        const drawH = Math.round(canvasEl.height - padY * 2 * curDpr);
        const baseX = Math.round(padX * curDpr);
        const baseY = Math.round(padY * curDpr);

        mouseCurrentLean += (mouseTargetLean - mouseCurrentLean) * 0.08;

        let tgtBodyFreq = 1.45;
        let tgtBodyAmp = 0.017;
        let tgtBaseTilt = 0;
        let tgtBreezeSpeed = 1.0;
        let tgtBreezeScale = 1.0;
        let tgtLiftY = 0;
        let tgtScaleMod = 1.0;
        let tgtAlpha = 1.0;
        let shiftX = 0;

        if (curState === "wake") {
          tgtBodyFreq = 2.6;
          tgtBodyAmp = 0.026;
          tgtBreezeScale = 1.25;
        } else if (curState === "thinking" || curState === "reading") {
          tgtBodyFreq = 1.15;
          tgtBodyAmp = 0.010;
          tgtBaseTilt = 0.024;
          tgtBreezeSpeed = 0.85;
          tgtBreezeScale = 0.85;
        } else if (curState === "working") {
          tgtBodyFreq = 1.75;
          tgtBodyAmp = 0.021;
          tgtBreezeSpeed = 1.2;
          tgtBreezeScale = 1.25;
        } else if (curState === "waiting_approval") {
          tgtBodyFreq = 2.3;
          tgtBodyAmp = 0.024;
          tgtScaleMod = 1.022;
        } else if (curState === "done" || curState === "click") {
          tgtBodyFreq = 1.8;
          tgtBodyAmp = 0.022;
          tgtLiftY = -2.4 * curDpr;
          tgtBreezeScale = 1.2;
        } else if (curState === "error" || curState === "drag") {
          tgtBodyFreq = 2.2;
          tgtBodyAmp = 0.015;
          shiftX = Math.sin(now * 0.018) * 1.8 * curDpr;
        } else if (curState === "sleep") {
          tgtBodyFreq = 0.85;
          tgtBodyAmp = 0.007;
          tgtBaseTilt = 0.012;
          tgtBreezeSpeed = 0.55;
          tgtBreezeScale = 0.4;
          tgtAlpha = 0.85;
        }

        const blend = 1 - Math.exp(-5.0 * dt);
        motion.bodyFreq += (tgtBodyFreq - motion.bodyFreq) * blend;
        motion.bodyAmp += (tgtBodyAmp - motion.bodyAmp) * blend;
        motion.baseTilt += (tgtBaseTilt - motion.baseTilt) * blend;
        motion.breezeSpeed += (tgtBreezeSpeed - motion.breezeSpeed) * blend;
        motion.breezeScale += (tgtBreezeScale - motion.breezeScale) * blend;
        motion.liftY += (tgtLiftY - motion.liftY) * blend;
        motion.scaleMod += (tgtScaleMod - motion.scaleMod) * blend;
        motion.alpha += (tgtAlpha - motion.alpha) * blend;

        motion.bodyPhase += dt * motion.bodyFreq;
        motion.breezePhase += dt * motion.breezeSpeed;
        motion.charmPhase += dt * motion.breezeSpeed;
        motion.ringAngle += dt * 0.35;

        const tiltRad = motion.baseTilt + Math.sin(motion.bodyPhase) * motion.bodyAmp + mouseCurrentLean;
        const liftY = motion.liftY;
        const scaleMod = motion.scaleMod;
        const alpha = motion.alpha;
        const breezeScale = motion.breezeScale;

        ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

        // Grounded Contact Shadow directly beneath boots
        ctx.save();
        const shadowCx = baseX + drawW * 0.5 + shiftX;
        const shadowCy = baseY + drawH - 2 * curDpr;
        const shadowRx = drawW * 0.27;
        const shadowRy = 5.5 * curDpr;
        const grad = ctx.createRadialGradient(shadowCx, shadowCy, 1, shadowCx, shadowCy, shadowRx);
        grad.addColorStop(0, `rgba(4, 6, 10, ${(0.34 * alpha).toFixed(2)})`);
        grad.addColorStop(0.65, `rgba(4, 6, 10, ${(0.14 * alpha).toFixed(2)})`);
        grad.addColorStop(1, "rgba(4, 6, 10, 0)");
        ctx.translate(shadowCx, shadowCy);
        ctx.scale(1, shadowRy / shadowRx);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, shadowRx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Subtle cool hairline geometric ring during thinking/reading
        if (curState === "thinking" || curState === "reading") {
          ctx.save();
          ctx.translate(baseX + drawW * 0.5, baseY + drawH * 0.36 + liftY);
          ctx.rotate(motion.ringAngle);
          ctx.strokeStyle = "rgba(140, 180, 216, 0.16)";
          ctx.lineWidth = 1 * curDpr;
          ctx.beginPath();
          ctx.arc(0, 0, drawW * 0.38, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([4 * curDpr, 6 * curDpr]);
          ctx.beginPath();
          ctx.arc(0, 0, drawW * 0.44, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        const pivotX = baseX + drawW * 0.5 + shiftX;
        const pivotY = baseY + drawH;
        ctx.translate(pivotX, pivotY + liftY);
        ctx.rotate(tiltRad);
        ctx.scale(scaleMod, scaleMod);
        ctx.translate(-drawW * 0.5, -drawH);

        const layersCfg = pet.layers || {};
        const hasMultiLayer = Boolean(
          layerImages.hair_left_outer &&
          layerImages.hair_right_outer &&
          layerImages.body_idle
        );

        if (hasMultiLayer) {
          const drawHairStrand = (strandImg, cfg) => {
            if (!strandImg || !strandImg.complete || strandImg.naturalWidth === 0) return;
            const rootRatio = cfg.rootY ?? 0.30;
            const tipRatio = cfg.tipY ?? 0.96;
            const freq = cfg.freq ?? 2.0;
            const phase = cfg.phase ?? 0;
            const amp = (cfg.amp ?? 4.2) * curDpr * breezeScale;
            const strips = 18;

            const srcStartY = Math.floor(strandImg.naturalHeight * rootRatio);
            const srcEndY = Math.ceil(strandImg.naturalHeight * tipRatio);
            const srcSpanH = Math.max(1, srcEndY - srcStartY);
            const dstStartY = drawH * rootRatio;
            const dstSpanH = drawH * (tipRatio - rootRatio);

            for (let i = 0; i < strips; i++) {
              const u0 = i / strips;
              const u1 = (i + 1) / strips;
              const sy = srcStartY + u0 * srcSpanH;
              const sh = (u1 - u0) * srcSpanH + 0.8;
              const dy = dstStartY + u0 * dstSpanH;
              const dh = (u1 - u0) * dstSpanH + 0.8;
              const ease = u1 * u1;
              const wave = Math.sin(motion.breezePhase * freq - u1 * 2.8 + phase) * amp * ease;
              ctx.drawImage(strandImg, 0, sy, strandImg.naturalWidth, sh, wave, dy, drawW, dh);
            }
          };

          drawHairStrand(layerImages.hair_left_outer, layersCfg.hair_left_outer || {});
          drawHairStrand(layerImages.hair_left_lower, layersCfg.hair_left_lower || {});
          drawHairStrand(layerImages.hair_right_outer, layersCfg.hair_right_outer || {});
          drawHairStrand(layerImages.hair_right_lower, layersCfg.hair_right_lower || {});

          const bodyKey = `body_${imgKey}`;
          const bodyImg = layerImages[bodyKey] || layerImages.body_idle;
          if (bodyImg && bodyImg.complete && bodyImg.naturalWidth > 0) {
            ctx.drawImage(bodyImg, 0, 0, bodyImg.naturalWidth, bodyImg.naturalHeight, 0, 0, drawW, drawH);
          }

          const drawCharm = (charmImg, cfg) => {
            if (!charmImg || !charmImg.complete || charmImg.naturalWidth === 0) return;
            const pxRatio = cfg.pivotX ?? 0.76;
            const pyRatio = cfg.pivotY ?? 0.18;
            const freq = cfg.freq ?? 2.35;
            const phase = cfg.phase ?? 0.4;
            const maxAngle = (cfg.maxAngle ?? 0.056) * breezeScale;
            const bodyLag = -Math.sin(motion.bodyPhase - 0.45) * 0.022;
            const angle = Math.sin(motion.charmPhase * freq + phase) * maxAngle + bodyLag;

            const cpx = drawW * pxRatio;
            const cpy = drawH * pyRatio;
            ctx.save();
            ctx.translate(cpx, cpy);
            ctx.rotate(angle);
            ctx.translate(-cpx, -cpy);
            ctx.drawImage(charmImg, 0, 0, charmImg.naturalWidth, charmImg.naturalHeight, 0, 0, drawW, drawH);
            ctx.restore();
          };

          drawCharm(layerImages.charm_1, layersCfg.charm_1 || {});
          drawCharm(layerImages.charm_2, layersCfg.charm_2 || {});
        } else {
          ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, drawW, drawH);
        }

        ctx.restore();

        if (snowMotes.length > 0) {
          ctx.save();
          for (const m of snowMotes) {
            m.y += m.vy * curDpr;
            m.x += m.vx * curDpr + Math.sin(motion.breezePhase * 2.0 + m.size) * 0.15 * curDpr;
            m.alpha = Math.max(0, 0.85 - (now - m.born) / 2600);
            if (m.alpha <= 0.01) continue;
            ctx.fillStyle = `rgba(220, 236, 250, ${m.alpha.toFixed(2)})`;
            const s = m.size * curDpr;
            ctx.beginPath();
            ctx.moveTo(m.x, m.y - s);
            ctx.lineTo(m.x + s * 0.45, m.y);
            ctx.lineTo(m.x, m.y + s);
            ctx.lineTo(m.x - s * 0.45, m.y);
            ctx.closePath();
            ctx.fill();
          }
          snowMotes = snowMotes.filter((m) => m.alpha > 0.01);
          ctx.restore();
        }
      };

      animId = requestAnimationFrame(tick);
    }

    return { start, stop, setMouseTargetLean };
  };
})();
