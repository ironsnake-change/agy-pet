"use strict";

(() => {
  window.AgyOverlay = window.AgyOverlay || {};

  window.AgyOverlay.playSubtleChime = function playSubtleChime(kind, enabled) {
    if (!enabled) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const now = ctx.currentTime;
      const notes = kind === "done" ? [523.25, 659.25] : [440, 349.23];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.001, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.26);
      });
      setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch {
      // Ignore AudioContext restriction
    }
  };
})();
