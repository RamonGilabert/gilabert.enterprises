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
    const square = [], ridge = [], loop = [], valley = [];
    for (let i = -5; i <= 5; i++) {
      for (let j = -5; j <= 5; j++) {
        square.push([21 * (i + j), 61 + 19 * (i - j), .22]);
      }
    }
    // A carpet of grass on a low saddle connects the two summits.
    for (let i = -9; i <= 9; i++) {
      const x = i * 36, mid = 106 + 42 * Math.sin(i * .49);
      const span = Math.sqrt(1 - (i / 9.5) ** 2) * (181 + 29 * Math.sin(.95 * i));
      for (let z = -span; z <= span; z += 37) ridge.push([x, mid + z, .28]);
    }
    ridge.push([-268,56,2.5], [-207,51,5.5], [-133,39,16], [-45,58,3.2],
      [92,136,2.4], [165,112,8.3], [235,99,3.1], [-90,213,2.7], [12,248,1.3]);

    for (let i = 0; i < 46; i++) {
      const a = 2 * Math.PI * i / 46;
      loop.push([184 * Math.cos(a), 77 + 189 * Math.sin(a), .73 + .27 * Math.cos(3 * a)]);
    }
    loop.push([-143,-47,3.4], [-48,-98,5.3], [108,-71,1.8], [183,66,1.4]);

    // Two long rolling banks with a winding, lower meadow between them.
    for (let i = -12; i <= 12; i++) {
      const x = 38 * i, mid = 82 + 33 * Math.sin(i * .51);
      const span = 244 * Math.sqrt(1 - (i / 12.3) ** 2);
      for (let j = -span; j <= span; j += 40) {
        const d = (j - 90 * Math.sin(i * .55)) / span;
        valley.push([x, mid + j, .23 + .23 * Math.min(1, d * d)]);
      }
    }
    valley.push([-382,62,3.5], [-282,5,9.2], [-208,9,4.2], [-104,-44,2.4],
      [54,-67,5.4], [126,-55,12], [211,-32,5.4], [327,25,2.1],
      [360,100,4.1], [-176,217,3.4], [-110,233,4.5], [-38,247,3.1], [169,225,3.2]);
    return [square, ridge, loop, valley].map((stroke, i) => ({ seed: 435 + i, strokes: [stroke] }));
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

  // Each landform is defined in ground cells by its centre, two radii,
  // incline and rise. Keep these out of the saved strokes and camera fit.
  const landforms = [
    // A high, slanting ridge with two saddles and a long shoulder.
    [[-62,-18,76,40,-.47,7.8], [4,-47,62,41,.38,5.5],
     [21,23,97,43,-.54,10.8], [69,0,49,37,-.6,5.2],
     [-50,81,89,43,-.34,8.6], [68,96,68,52,.3,5.5]],
    // Spurred peaks, with small foothills on alternating sides.
    [[-67,-13,52,58,.6,7], [-85,39,33,34,-.3,10.4],
     [23,-28,53,54,-.42,5.8], [52,-32,38,32,-.53,8.9],
     [77,13,48,48,-.7,5.5], [26,86,61,44,.2,9.6], [-43,74,30,38,.6,5.2]],
    // A hollow surrounded by uneven rounded knolls.
    [[-59,2,46,52,.79,10.4], [-45,46,36,43,.55,7.9],
     [6,60,48,34,-.46,7.5], [58,30,40,49,-1,13.8],
     [69,-17,37,36,-.27,7], [28,-48,53,38,.14,5.52],
     [-68,-55,81,40,-.2,4]],
    // Banks that wind across a valley toward the foreground.
    [[-76,-20,100,46,.68,10.3], [-19,-63,92,59,.27,5],
     [68,-2,70,42,-.86,12.4], [92,12,40,58,-.6,6.2],
     [-71,76,79,48,-.6,8.1], [-12,97,55,45,.35,6.4],
     [66,80,70,42,-.38,11.6]]
  ];
  const presets = examples();
  // A fresh drawing has empty space. Every nonempty entry opened through
  // the album gets grass right up to the edges, including older saves.
  function landscapeFor(item) {
    if (!item.strokes.length || (item === draft && !item.fillAfter)) return null;
    // Older edits of the built-ins already grew on top of a filled field.
    const preset = presets.find(p => p.seed === item.seed && (p.strokes[0] === item.strokes[0] ||
      JSON.stringify(p.strokes[0]) === JSON.stringify(item.strokes[0])));
    if (preset) return preset;
    const n = item.fillAfter;
    if (Number.isInteger(n) && n > 0 && n < item.strokes.length) {
      return {seed:item.seed, strokes:item.strokes.slice(0,n)};
    }
    return item;
  }

  function editableCopy(item) {
    return {seed:item.seed, strokes:item.strokes.slice(), fillAfter:landscapeFor(item)?.strokes.length || 0};
  }
  // Keep unfinished drawings in this tab when editing a different creation.
  const sketches = [];
  function keepDraft() {
    if (current === draft) return;
    const active = sketches.indexOf(current);
    if (active !== -1) sketches.splice(active, 1);
    if (draft.strokes.length && !saved.some(s => same(s, draft))) sketches.unshift(draft);
  }
  // Open on the rolling meadow. Keep an empty draft ready for drawing.
  let draft = empty(), current = presets[0], saved = readSaved(), beforeClear;
  let field, wind, renderer, gl, width, height, scale, stroke;
  let raf = 0, lastFrame = 0, wakeUntil = 0, lost = false;
  let lastDeposit, holdUntil, carry, brushDepth;
  let lastContact = -Infinity, pixelRatio;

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

  function planting(item) {
    const m = new Meadow(width / scale, height / scale, item.seed);
    for (const row of item.strokes) {
      for (const p of row) m.stamp(...p);
    }
    m.step(0, true);
    return m;
  }

  function reset(base) {
    const scene = landscapeFor(current);
    field = base || planting(scene || current);
    if (scene) {
      field.extendMeadow(landforms[presets.indexOf(scene)]);
      for (let i = scene.strokes.length; i < current.strokes.length; i++) {
        for (const p of current.strokes[i]) field.stamp(...p);
      }
      field.step(0, true);
    }
    lastContact = -Infinity;
    lastFrame = 0;
    schedule();
  }

  function resize(event) {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    const ratio = devicePixelRatio || 1;
    if (event?.type === 'resize' && width === w && height === h && pixelRatio === ratio) return;
    width = w;
    height = h;
    pixelRatio = ratio;
    // Keep the same pixel grid for the entire lifetime of this view.
    const budget = gl ? 3100000 : 1500000;
    const dpr = Math.min(Math.max(pixelRatio, 1.25), gl ? 2.35 : 1.5,
      Math.sqrt(budget / (width * height)));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
    wind = new GespaWind(width, height, reduced.matches);
    stroke = null;
    fit();
  }

  function fit() {
    const scene = landscapeFor(current);
    document.documentElement.classList.toggle('landscape', !!scene);
    // Frame the original planting first. Filling the margins or editing
    // the surrounding grass must never move the camera or resize a blade.
    const subject = scene || current;
    scale = clamp(Math.min(width, height) / 740, .63, 1.4);
    // Keep the brush footprint, trailing leaves and shadow inside the frame.
    // Only reframe on a view change so the ground stays fixed while drawing.
    const reach = RADIUS * 2.1;
    const minScale = Math.max(width, height) / 6000;
    for (const row of subject.strokes) {
      for (const [x, z] of row) {
        scale = Math.min(scale, width / (2 * (Math.abs(x) + reach)),
          height / (2 * (Math.abs(z * DEPTH) + RADIUS * 1.5)));
      }
    }
    scale = Math.max(minScale, scale);
    let base = planting(subject);

    // Overlapping strokes can put the crest well above the original brush.
    // Measure the actual raised profile, including the height of its canopy.
    let top = 0, side = 0, bottom = 0;
    for (const p of base.points) {
      const x = (p % base.cols - base.halfX) * CELL;
      const z = (Math.floor(p / base.cols) - base.halfZ) * CELL;
      const rise = base.map[4 * p] * UP;
      side = Math.max(side, Math.abs(x) + 54);
      bottom = Math.max(bottom, z * DEPTH + 42);
      top = Math.max(top, rise - z * DEPTH + 110 + 28 * base.map[4 * p + 1]);
    }
    const extent = Math.max(top, bottom);
    if (scale > minScale && (extent * scale > height / 2 || side * scale > width / 2)) {
      scale = Math.max(minScale, Math.min(height / (2 * extent), width / (2 * side)));
      base = null;
    }
    reset(base);
  }

  function frame(now) {
    raf = 0;
    if (lost || document.hidden) return;
    if (!gl && lastFrame && now - lastFrame < 32) return schedule();
    const elapsed = lastFrame ? now - lastFrame : 1000 / 60;
    const dt = clamp(elapsed * .001, .001, .065);
    lastFrame = now;
    if (stroke && now >= holdUntil + 10) {
      // Integrate the time held so a slow display and a fast one grow alike.
      const ticks = Math.floor(Math.min(125, now - holdUntil) / 10);
      plant(lastDeposit.x, lastDeposit.z, ticks * .04);
      holdUntil += ticks * 10;
    }
    const dirty = field.step(dt, reduced.matches);
    if (field.points.length) {
      if (!Number.isFinite(lastContact) || (dirty && (!field.changing || now - lastContact >= 80))) {
        wind.setMeadow(field, width / scale, height / scale);
        lastContact = now;
      }
      wind.step(dt);
    }
    renderer.draw(field, wind, width / scale, height / scale, dirty, Number(sky), now);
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
      draft = editableCopy(current);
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
    brushDepth = null;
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
    if (current === draft && !draft.fillAfter) draft.fillAfter = draft.strokes.length;
    beforeClear = null;
    status.textContent = 'Creació ' + (list.indexOf(current) + 1) + ' de ' + list.length;
    reveal();
  }

  function save() {
    if (!current.strokes.length) return;
    const copy = { seed:current.seed, strokes:current.strokes.slice() };
    // Save only the boundary between the original and the new strokes.
    // Rebuild the surrounding grass for the viewer's screen on each visit.
    if (current.fillAfter > 0 && current.fillAfter < copy.strokes.length) {
      copy.fillAfter = current.fillAfter;
    }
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
    beforeClear = editableCopy(current);
    current = draft = empty();
    wind = new GespaWind(width, height, reduced.matches);
    status.textContent = 'Prat buit.';
    fit();
  }

  function undo() {
    if (current === draft && current.strokes.length) {
      current.strokes.pop();
      if (draft.fillAfter) draft.fillAfter = Math.min(draft.fillAfter, draft.strokes.length);
      if (current.strokes.length) reset();
      else fit();
    } else if (beforeClear) {
      current = draft = beforeClear;
      beforeClear = null;
      reveal();
    }
  }

  function air(e) {
    if (!e.isPrimary || !field.points.length) return;
    if (e.type === 'pointerdown' && e.pointerType !== 'mouse') wind.leave();
    const hover = e.type === 'pointermove' && e.pointerType !== 'touch' && !e.buttons;
    wind.move(e.clientX, e.clientY, e.timeStamp, hover);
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
