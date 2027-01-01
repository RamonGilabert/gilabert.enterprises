window.bindGespaInput = function (canvas, actions) {
  const active = new Map();
  const tapDistance = 18;
  let fingers = [], stroke, delay, blocked;
  let bounds, started;

  function begin(point) {
    clearTimeout(delay);
    stroke = point;
    actions.start(point.x0, point.y0);
    if (point.travel >= 9) actions.move(point.x, point.y);
  }

  function finish() {
    if (!stroke) return;
    stroke = null;
    actions.end();
  }

  function gesture() {
    const count = fingers.length;
    if (fingers.every(p => p.travel < tapDistance)) {
      if (count === 2) actions.cycle(1);
      if (count === 3) actions.save();
      if (count === 4) actions.clear();
    } else if (count === 2) {
      // Both fingers must travel together. A pinch should leave the drawing alone.
      const dx = fingers.map(p => p.x - p.x0);
      if (dx[0] * dx[1] > 0 && Math.abs(dx[0] + dx[1]) >= 80 &&
          fingers.every((p, i) => Math.abs(dx[i]) > Math.max(20, 1.25 * Math.abs(p.y - p.y0)))) {
        actions.cycle(dx[0] < 0 ? 1 : -1);
      }
    }
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || active.has(e.pointerId)) return;
    if (!active.size) {
      bounds = canvas.getBoundingClientRect();
      started = e.timeStamp;
      fingers = [];
      blocked = false;
    }
    if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
    const x = e.clientX - bounds.left, y = e.clientY - bounds.top;
    const point = { x0: x, y0: y, x, y, travel: 0 };
    active.set(e.pointerId, point);
    clearTimeout(delay);
    if (e.pointerType !== 'touch') {
      blocked = true;
      if (!stroke) begin(point);
      return;
    }

    fingers.push(point);
    // Suppress palms, fingers landing mid-stroke and new touches during release.
    if (stroke || active.size !== fingers.length || fingers.length > 4 ||
        Math.max(e.width, e.height) > 80) blocked = true;
    if (blocked) return;
    // Give the rest of a chord time to land. A tap or drag doesn't wait for this timer.
    if (fingers.length === 1) delay = setTimeout(() => begin(point), 170);
  });

  function track(e) {
    const p = active.get(e.pointerId);
    if (!p) return;
    const x = e.clientX - bounds.left, y = e.clientY - bounds.top;
    if (p.x === x && p.y === y) return;
    p.x = x;
    p.y = y;
    p.travel = Math.max(p.travel, Math.hypot(x - p.x0, y - p.y0));
    // A small drift while the other fingers land still counts as a tap.
    if (!blocked && !stroke && fingers.length === 1 && p.travel >= tapDistance) begin(p);
    else if (p === stroke) actions.move(x, y);
  }

  function release(e) {
    const p = active.get(e.pointerId);
    if (!p) return;
    clearTimeout(delay);
    if (e.type === 'pointerup') track(e);
    else blocked = true;
    active.delete(e.pointerId);
    if (!blocked && !active.size) {
      if (fingers.length === 1 && !stroke) begin(p);
      if (fingers.length > 1 && e.timeStamp - started < 650) gesture();
    }
    if (p === stroke) finish();
  }

  canvas.addEventListener('pointermove', track);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, release);
  }
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  function interrupt() {
    clearTimeout(delay);
    active.clear();
    finish();
  }
  window.addEventListener('blur', interrupt);
  canvas.ownerDocument?.addEventListener('visibilitychange', () => {
    if (canvas.ownerDocument.hidden) interrupt();
  });

  // Trackpads deliver scrolling and inertia as a burst of wheel events.
  let last = -Infinity, distance = 0, cycled = false;
  canvas.addEventListener('wheel', e => {
    if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (e.timeStamp - last > 240) {
      distance = 0;
      cycled = false;
    }
    last = e.timeStamp;
    if (active.size) cycled = true;
    distance += e.deltaX * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientWidth : 1);
    if (!cycled && Math.abs(distance) >= 48) {
      cycled = true;
      actions.cycle(Math.sign(distance));
    }
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.isComposing) return;
    const key = e.key.toLowerCase();
    let action;
    if (key === 'b' && !e.ctrlKey && !e.metaKey) action = actions.toggleBackground;
    else if (active.size || e.shiftKey) return;
    else if (e.ctrlKey || e.metaKey) {
      if (key === 'z') action = actions.undo;
    } else if (key === 'arrowleft') action = () => actions.cycle(-1);
    else if (key === 'arrowright' || key === '2') action = () => actions.cycle(1);
    else if (key === 's' || key === '3') action = actions.save;
    else if (key === 'backspace' || key === 'delete' || key === '4') action = actions.clear;
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) action();
  });
};
