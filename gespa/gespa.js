'use strict';

(() => {
  let canvas = document.querySelector('canvas');
  const status = document.querySelector('output');
  const theme = document.querySelector('meta[name="theme-color"]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const storageKey = 'gespa.v1.creacions';
  const backgroundKey = 'gespa.v1.background';
  const empty = () => ({ seed: (Math.random() * 2147483647) | 0, strokes: [] });

  // A few plantings to visit even before the first save. They use exactly
  // the same terrain, wind, and drawing tools as a hand-grown creation.
  function examples() {
    const square = [], dunes = [], loop = [];
    for (let i = -5; i <= 5; i++) {
      for (let j = -5; j <= 5; j++) {
        square.push([21 * (i + j), 61 + 19 * (i - j), .22]);
      }
    }
    for (let i = -9; i <= 9; i++) {
      const x = i * 21, h = (i + 3) / 2;
      dunes.push([x, 75 + 39 * Math.sin(i * .4),
        .55 + 4.1 * Math.exp(-h * h) + 1.75 * Math.exp(-Math.pow((i - 5) / 2.4, 2))]);
    }
    for (let i = 0; i < 39; i++) {
      const a = 2 * Math.PI * i / 39;
      loop.push([155 * Math.cos(a), 42 + 160 * Math.sin(a), .66 + .32 * Math.cos(3 * a)]);
    }
    return [square, dunes, loop].map((stroke, i) => ({ seed: 435 + i, strokes: [stroke] }));
  }

  function readSaved() {
    try {
      const items = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(items)) return items.filter(item =>
        item && Number.isInteger(item.seed) && Array.isArray(item.strokes) &&
        item.strokes.every(s => Array.isArray(s) && s.every(p =>
          Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) && p[2] > 0)));
    } catch { /* In private mode the album stays in memory. */ }
    return [];
  }

  const presets = examples();
  // Keep unfinished drawings in this tab when editing a different creation.
  const sketches = [];
  function keepDraft() {
    if (current === draft) return;
    const active = sketches.indexOf(current);
    if (active !== -1) sketches.splice(active, 1);
    if (draft.strokes.length && !saved.some(s => same(s, draft))) sketches.unshift(draft);
  }
  let draft = empty(), current = draft, saved = readSaved(), beforeClear;
  let field, wind, renderer, gl, width, height, scale, dpr, stroke;
  let raf = 0, lastFrame = 0, wakeUntil = 0, lost = false;
  let lastDeposit, holdUntil, carry, brushDepth;

  // The background belongs to the view, so saved plantings work against either one.
  let sky = true;
  try { sky = localStorage.getItem(backgroundKey) !== 'white'; }
  catch { /* Storage may be disabled. */ }

  function applyBackground() {
    document.documentElement.classList.toggle('white', !sky);
    theme.content = sky ? '#93beea' : '#ffffff';
  }

  function toggleBackground() {
    sky = !sky;
    applyBackground();
    status.textContent = sky ? 'Fons de cel.' : 'Fons blanc.';
    try { localStorage.setItem(backgroundKey, sky ? 'sky' : 'white'); }
    catch { /* Keep the selection for this tab. */ }
    schedule();
  }
  applyBackground();

  function initRenderer() {
    gl = canvas.getContext('webgl2', {
      antialias:true, alpha:true, premultipliedAlpha:true, depth:true, stencil:false
    });
    if (gl) {
      try {
        renderer = new GrassRenderer(gl);
        return;
      } catch (error) {
        console.warn(error);
        const replacement = canvas.cloneNode(false);
        canvas.replaceWith(replacement);
        canvas = replacement;
        gl = null;
      }
    }
    renderer = new PencilRenderer(canvas.getContext('2d'));
  }
  initRenderer();

  function schedule() {
    if (!raf && !lost && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function reset() {
    field = new Meadow(width / scale, height / scale, current.seed);
    for (const row of current.strokes) {
      for (const p of row) field.stamp(...p);
    }
    field.step(0, true);
    lastFrame = 0;
    schedule();
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    dpr = Math.min(Math.max(devicePixelRatio || 1, 1.5), 2.7, Math.sqrt(4300000 / (width * height)));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
    wind = new GespaWind(width, height, reduced.matches);
    stroke = null;
    fit();
  }

  function fit() {
    scale = clamp(Math.min(width, height) / 740, .63, 1.4);
    // Keep the brush footprint, trailing leaves and shadow inside the frame.
    // Only reframe on a view change so the ground stays fixed while drawing.
    const reach = RADIUS * 2.1;
    const minScale = Math.max(width, height) / 6000;
    for (const row of current.strokes) {
      for (const [x, z] of row) {
        scale = Math.min(scale, width / (2 * (Math.abs(x) + reach)),
          height / (2 * (Math.abs(z * DEPTH) + RADIUS * 1.5)));
      }
    }
    scale = Math.max(minScale, scale);
    reset();

    // Overlapping strokes can put the crest well above the original brush.
    // Measure the actual raised profile, including the height of its canopy.
    let top = 0, side = 0, bottom = 0;
    for (const p of field.points) {
      const x = (p % field.cols - field.halfX) * CELL;
      const z = (Math.floor(p / field.cols) - field.halfZ) * CELL;
      const rise = field.map[4 * p] * UP;
      side = Math.max(side, Math.abs(x) + 54);
      bottom = Math.max(bottom, z * DEPTH + 42);
      top = Math.max(top, rise - z * DEPTH + 110 + 28 * field.map[4 * p + 1]);
    }
    const extent = Math.max(top, bottom);
    if (scale > minScale && (extent * scale > height / 2 || side * scale > width / 2)) {
      scale = Math.max(minScale, Math.min(height / (2 * extent), width / (2 * side)));
      reset();
    }
  }

  function frame(now) {
    raf = 0;
    if (lost || document.hidden) return;
    if (!gl && lastFrame && now - lastFrame < 32) return schedule();
    const dt = lastFrame ? clamp((now - lastFrame) * .001, .001, .065) : 1 / 60;
    lastFrame = now;
    if (stroke && now >= holdUntil + 10) {
      // Integrate the time held so a slow display and a fast one grow alike.
      const ticks = Math.floor(Math.min(125, now - holdUntil) / 10);
      plant(lastDeposit.x, lastDeposit.z, ticks * .04);
      holdUntil += ticks * 10;
    }
    const dirty = field.step(dt, reduced.matches);
    if (field.points.length) wind.step(dt);
    renderer.draw(field, wind, width / scale, height / scale, dirty, Number(sky));
    if (stroke || field.changing || (field.points.length && (!reduced.matches || now < wakeUntil))) schedule();
    else lastFrame = 0;
  }

  function plant(x, z, weight) {
    const ix = Math.round(x * 4) * .25, iz = Math.round(brushDepth(x, z) * 4) * .25;
    const prev = stroke[stroke.length - 1];
    if (prev && prev[0] === ix && prev[1] === iz) prev[2] = Math.round((prev[2] + weight) * 100) / 100;
    else stroke.push([ix, iz, weight]);
    field.stamp(ix, iz, weight);
  }

  const ground = (x, y) => ({
    x: (clamp(x, 0, width) - width / 2) / scale,
    z: ((clamp(y, 0, height) - height / 2) / scale + 22) / DEPTH
  });

  function start(x, y) {
    if (current !== draft) {
      // Edits are made to a copy. Saved creations are immutable.
      keepDraft();
      draft = { seed: current.seed, strokes: current.strokes.slice() };
      current = draft;
    }
    beforeClear = null;
    stroke = [];
    draft.strokes.push(stroke);
    brushDepth = field.brushSurface();
    lastDeposit = ground(x, y);
    carry = 0;
    plant(lastDeposit.x, lastDeposit.z, 1);
    holdUntil = performance.now() + 270;
    schedule();
  }

  function move(x, y) {
    if (!stroke) return;
    const next = ground(x, y);
    const dx = next.x - lastDeposit.x, dz = next.z - lastDeposit.z;
    const length = Math.hypot(dx, dz);
    if (length < .015) return;
    const spacing = RADIUS * .39;
    for (let d = spacing - carry; d <= length; d += spacing) {
      plant(lastDeposit.x + d * dx / length, lastDeposit.z + d * dz / length, .46);
      holdUntil = performance.now() + 270;
    }
    carry = (carry + length) % spacing;
    lastDeposit = next;
  }

  function end() {
    if (stroke && carry > RADIUS * .22) plant(lastDeposit.x, lastDeposit.z, .32);
    stroke = null;
  }

  function reveal() {
    fit();
    if (!reduced.matches) canvas.animate([{ opacity:.08 }, { opacity:1 }], {duration:260, easing:'ease-out'});
  }

  function same(a, b) {
    return a === b || (a.seed === b.seed && a.strokes.length === b.strokes.length &&
      JSON.stringify(a.strokes) === JSON.stringify(b.strokes));
  }

  function cycle(direction) {
    const list = [draft, ...saved.filter(a => !same(a, draft))];
    for (const other of [...sketches, ...presets]) if (!list.some(a => same(a, other))) list.push(other);
    const index = list.findIndex(a => same(a, current));
    current = list[(index + direction + list.length) % list.length];
    beforeClear = null;
    status.textContent = 'Creació ' + (list.indexOf(current) + 1) + ' de ' + list.length;
    reveal();
  }

  function save() {
    if (!current.strokes.length) return;
    const copy = { seed:current.seed, strokes:current.strokes.slice() };
    const latest = readSaved();
    // Preserve work saved in another tab while this one was open.
    for (const item of latest) if (!saved.some(s => same(s, item))) saved.push(item);
    if (!saved.some(s => same(s, copy))) saved.unshift(copy);
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
      status.textContent = 'Creació desada.';
    } catch {
      status.textContent = 'Sense espai. La creació es conservarà mentre la pàgina sigui oberta.';
    }
    if (!reduced.matches) canvas.animate([
      { transform:'scale(1)', opacity:1 }, { transform:'scale(.985)', opacity:.74, offset:.36 },
      { transform:'scale(1)', opacity:1 }
    ], { duration:380, easing:'ease-out' });
  }

  function clear() {
    if (!current.strokes.length) return;
    keepDraft();
    beforeClear = current;
    current = draft = empty();
    wind = new GespaWind(width, height, reduced.matches);
    status.textContent = 'Prat buit.';
    fit();
  }

  function undo() {
    if (current === draft && current.strokes.length) {
      current.strokes.pop();
      reset();
    } else if (beforeClear) {
      current = draft = { seed: beforeClear.seed, strokes:beforeClear.strokes.slice() };
      beforeClear = null;
      reveal();
    }
  }

  function air(e) {
    if (!e.isPrimary || !field.points.length) return;
    wind.move(e.clientX, e.clientY, e.timeStamp);
    wakeUntil = performance.now() + 1900;
    schedule();
  }
  canvas.addEventListener('pointerdown', air);
  canvas.addEventListener('pointermove', air);
  for (const name of ['pointercancel', 'pointerleave', 'pointerup']) {
    canvas.addEventListener(name, e => { if (name !== 'pointerup' || e.pointerType !== 'mouse') wind.leave(); });
  }
  window.bindGespaInput(canvas, { start, move, end, cycle, save, clear, undo, toggleBackground });
  window.addEventListener('blur', () => wind.leave());
  window.addEventListener('resize', resize);
  reduced.addEventListener('change', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf);
      raf = lastFrame = 0;
      stroke = null;
      wind.leave();
    } else schedule();
  });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    renderer = new GrassRenderer(gl);
    resize();
  });
  resize();
})();
