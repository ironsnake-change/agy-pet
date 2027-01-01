"use strict";

// Never feed getBounds().width/height back into Windows: fractional DPI rounds the
// enclosing rectangle outwards and can grow a transparent window on every move.
const SIZE = { width: 440, height: 660 };
const clamp = (n, max) => Math.max(0, Math.min(n, max));

function resolveOverlayBounds(screen, position = {}) {
  const display = screen.getAllDisplays().find(d => String(d.id) === String(position.monitorId))
    || screen.getPrimaryDisplay();
  const wa = display.workArea;
  const relative = (n, fallback) => Number.isFinite(n) ? clamp(n, 1) : fallback;
  return {
    x: wa.x + Math.round(relative(position.normX, 0.88) * Math.max(0, wa.width - SIZE.width)),
    y: wa.y + Math.round(relative(position.normY, 0.82) * (wa.height - SIZE.height)),
    ...SIZE
  };
}

function placement(screen, point, snap) {
  const display = screen.getDisplayNearestPoint({
    x: point.x + SIZE.width / 2, y: point.y + Math.round(SIZE.height * 0.78)
  });
  const wa = display.workArea;
  function axis(value, origin, span) {
    if (span <= 0) return 0;
    const p = clamp(Math.round(value) - origin, span);
    if (snap && Math.min(p, span - p) <= 20) return p < span / 2 ? 0 : 1;
    return p / span;
  }
  const position = {
    monitorId: String(display.id),
    normX: axis(point.x, wa.x, wa.width - SIZE.width),
    normY: wa.height < SIZE.height ? 1 : axis(point.y, wa.y, wa.height - SIZE.height)
  };
  return { position, bounds: resolveOverlayBounds(screen, position) };
}

function createDrag(getWindow, save) {
  let origin = null;
  let target = null;
  let previous = null;
  function begin() {
    const win = getWindow();
    const actual = win && !win.isDestroyed() ? win.getBounds() : null;
    // At 125%, reading back an odd position can lose a DIP between gestures.
    origin = actual && previous && previous.win === win &&
      actual.x === previous.actual.x && actual.y === previous.actual.y ? previous.logical : actual;
    target = null;
  }
  function move({ dx, dy }) {
    const win = getWindow();
    if (!origin || !win || win.isDestroyed() || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const x = Math.round(origin.x + dx);
    const y = Math.round(origin.y + dy);
    if (target?.x === x && target?.y === y) return;
    target = { x, y, ...SIZE };
    win.setBounds(target);
  }
  function end() {
    const last = target;
    origin = target = null;
    if (!last) return;
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    const logical = save(last) || last;
    previous = { win, logical, actual: win.getBounds() };
  }
  return { begin, move, end };
}

module.exports = { resolveOverlayBounds, placement, createDrag };
