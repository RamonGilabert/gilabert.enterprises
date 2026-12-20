// Exercise scheduling and pointer input without requiring a window or GPU.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'sky.js'),'utf8');
const markup = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
assert(!/<(?:button|footer|input)\b/i.test(markup), 'No visible controls');

function boot({reduced = false, coarse = false, width = 1200, height = 800,
  extraX = 0, extraY = 0, hz = 60, dpr = 2, complete = true, vertexUnits = 8,
  historyComplete = true, half = false, linear = true, renderable = true, halfComplete = true} = {}) {
  let clock = 0, id = 0, lastDraw = -1, program = null;
  let texture = null, framebuffer = null, viewport = [];
  let buffer, map, cleared = false, extra = 0, curve = null;
  let unit = 0, samples;
  const captures = [], probes = [], fieldFormats = [];
  const halfFloat = 0x8D61;
  const textures = new Set(), framebuffers = new Set();
  const frames = new Map(), draws = [], stars = [], constants = new Map();
  const cssWidth = width + 2 * extraX, cssHeight = height + 2 * extraY;
  const skyBudget = coarse ? 520000 : 950000, screenBudget = coarse ? 4250000 : 8400000;
  const screenScale = Math.min(dpr, 3, Math.sqrt(screenBudget / (cssWidth * cssHeight)));
  function checkScreen() {
    assert.equal(framebuffer, null, 'The screen and stars render to the default framebuffer');
    assert.equal(viewport[0], canvas.width);
    assert.equal(viewport[1], canvas.height);
    if (!complete) return;
    assert(Math.abs(canvas.width - cssWidth * screenScale) <= 1 &&
      Math.abs(canvas.height - cssHeight * screenScale) <= 1, 'The starfield uses device pixels up to the screen budget');
  }
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    getParameter: name => name === gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS ? vertexUnits : 0,
    getExtension(name) {
      if (name === 'OES_texture_half_float') return half ? {HALF_FLOAT_OES: halfFloat} : null;
      if (name === 'OES_texture_half_float_linear') return half && linear ? {} : null;
      if (name === 'EXT_color_buffer_half_float') return half && renderable ? {} : null;
      return null;
    },
    getShaderPrecisionFormat: () => ({precision: 23}),
    createShader: () => ({}), createProgram: () => ({}), createBuffer: () => ({}),
    useProgram: active => program = active, getAttribLocation: () => 0,
    bindAttribLocation(p, slot, name) {
      if (slot === 0) p.attribute = name;
      else if (slot === 1 && p.attribute === 'a_probe') assert.equal(name, 'a_interval');
      else assert.equal(name, [null,'a_span','a_life','a_flow'][slot]);
    },
    enableVertexAttribArray(slot) { if (slot > 0) extra |= 1 << slot; },
    disableVertexAttribArray(slot) { if (slot > 0) extra &= ~(1 << slot); },
    bindBuffer: (_, b) => buffer = b,
    bufferData(target, values, usage) {
      if (usage === gl.STREAM_DRAW) {
        assert(values.length <= 960 * 5 && values.every(Number.isFinite));
        buffer.probes = values.slice();
        return;
      }
      if (usage !== gl.DYNAMIC_DRAW) return;
      assert(values.every(Number.isFinite), 'Every point in the uploaded path is finite');
      assert(values.length <= 960 * 84, 'The path buffer is bounded');
      buffer.path = values.slice();
    },
    clear() { cleared = true; },
    viewport: (x, y, w, h) => viewport = [w, h],
    createTexture() {
      assert(textures.size < 4, 'Only the field, contacts, tap sampler and sky need textures');
      const t = {};
      textures.add(t);
      return t;
    },
    deleteTexture: t => textures.delete(t),
    activeTexture(key) {
      assert(key === gl.TEXTURE0 || key === gl.TEXTURE1);
      unit = key === gl.TEXTURE0 ? 0 : 1;
    },
    bindTexture(target, t) {
      if (unit === 1) samples = t;
      else texture = t;
    },
    texImage2D(target, level, format, w, h, border, layout, type) {
      const image = unit === 1 ? samples : texture;
      image.size = [w,h];
      image.type = type;
      if (h === 320 && w === (coarse ? 384 : 512)) {
        assert(type === gl.UNSIGNED_BYTE || type === halfFloat);
        fieldFormats.push(type === halfFloat ? 'half' : 'byte');
      }
    },
    readPixels() { assert.fail('Light sampling may not stall the CPU'); },
    copyTexSubImage2D(target, level, col, row, x, y, w, h) {
      assert.equal(unit, 1);
      assert.deepEqual(samples.size, [12,2]);
      assert(col % 2 === 0 && col >= 0 && col + w <= 12 && row === 0);
      assert(w <= 2 && h <= 2 && x >= 0 && y >= 0 &&
        x+w <= viewport[0] && y+h <= viewport[1], 'The sampled patch is on the canvas');
      assert.equal(program.attribute, 'a_position');
      const draw = draws.at(-1);
      assert.equal(draw.starCount, undefined, 'Stars cannot be counted as aurora');
      assert.equal(draw.texture, framebuffer?.color, 'Capture precedes the display pass');
      captures.push({col, x, y, w, h, draw});
    },
    createFramebuffer() {
      assert(framebuffers.size < 3, 'Only the field, contacts and sky need framebuffers');
      const f = {};
      framebuffers.add(f);
      return f;
    },
    deleteFramebuffer: f => framebuffers.delete(f),
    bindFramebuffer: (_, f) => framebuffer = f,
    framebufferTexture2D(target, attachment, type, t) { framebuffer.color = t; },
    checkFramebufferStatus() {
      const supported = complete && (historyComplete || framebuffer.color.size[0] !== 64)
        && (halfComplete || framebuffer.color.type !== halfFloat);
      return supported ? gl.FRAMEBUFFER_COMPLETE : gl.FRAMEBUFFER_UNSUPPORTED;
    },
    getUniformLocation: (_, name) => name,
    uniform1f: (name, value) => program[name] = value,
    uniform2f: (name, x, y) => program[name] = [x, y],
    uniform4f: (name, x, y, dx, dy) => program[name] = [x, y, dx, dy],
    drawArrays(mode, first, count) {
      assert.equal(unit, 0, 'Main texture unit restored for rendering');
      if (program.attribute === 'a_probe') {
        assert(!reduced && vertexUnits && extra === 2);
        assert.equal(mode, gl.POINTS);
        assert.equal(first, 0);
        assert.equal(count, buffer.probes.length / 5);
        assert.deepEqual(viewport, [64, 16]);
        assert.deepEqual(framebuffer.color.size, viewport);
        assert.notEqual(framebuffer.color, texture);
        assert.equal(program.u_drawing, curve ? 1 : 0, 'Only older strokes can supply light');
        if (curve) assert.equal(texture, map);
        for (let i = 0; i < count * 5; i += 5) {
          const [x,y,slot,length,dt] = buffer.probes.subarray(i, i + 5);
          assert(x >= 0 && x <= 1 && y >= 0 && y <= 1);
          assert(Number.isInteger(slot) && slot >= 0 && slot < 1024);
          assert(length > 0 && length <= .009001 && dt >= 0);
        }
        probes.push({points: buffer.probes, count, previous: curve?.count ?? 0});
        return;
      }
      if (mode === gl.POINTS) {
        checkScreen();
        assert(count > 0, 'Star draw includes points');
        const draw = draws.at(-1);
        assert.equal(draw.copied, Boolean(draw.texture), 'The aurora reaches the screen before the stars');
        if (first === 0) {
          assert.equal(draw.starCount, undefined, 'One background star draw per sky frame');
          draw.starCount = count;
          stars.push(count);
        } else {
          assert.equal(first, draw.starCount, 'Meteor vertices follow the fixed starfield');
          assert.equal(count, 192, 'Each meteor reuses the tapered point strip');
          const path = program.u_meteor, alpha = program.u_meteorAlpha;
          assert(path?.length === 4 && path.every(Number.isFinite), 'Finite meteor coordinates');
          assert(Number.isFinite(alpha) && alpha >= 0, 'Finite meteor intensity');
          draw.meteors.push({path: path.slice(), alpha});
          assert.equal(draw.meteors.length, 1, 'Only one shooting star can cross at a time');
        }
        return;
      }
      assert.equal(mode, gl.TRIANGLES);
      if (program.attribute === 'a_knot') {
        assert(extra === 14 && (curve ? !cleared : cleared), 'Clear once before the first segment');
        assert(framebuffers.has(framebuffer), 'The path is rendered offscreen');
        assert.notEqual(texture, framebuffer.color, 'Never sample the active field target');
        assert.deepEqual(viewport, framebuffer.color.size);
        assert(viewport[0] <= (coarse ? 384 : 512) && viewport[1] <= 320);
        assert.equal(program.u_still, reduced ? 1 : 0);
        assert.deepEqual(program.u_frame, [width, height], 'Drawing uses the visible viewport');
        assert(count >= 6 && count % 6 === 0 && first % 6 === 0, 'One quad per sample');
        assert((first+count) * 14 <= buffer.path.length);
        if (curve) {
          assert.equal(framebuffer.color, map);
          assert.equal(probes.at(-1).previous, curve.count);
          assert.equal(first * 14, curve.first + curve.count * 84, 'Draw each segment exactly once');
          assert.equal(buffer.path, curve.points);
          curve.count += count / 6;
        } else {
          map = framebuffer.color;
          curve = {points: buffer.path, first: first * 14, count: count / 6};
        }
        cleared = false;
        return;
      }
      assert(!extra, 'The path attributes are released after drawing');
      assert.equal(count, 3, 'Each full-screen pass is one triangle');
      if (program.attribute === 'a_screen') {
        checkScreen();
        const draw = draws.at(-1);
        assert(draw.texture && !draw.copied, 'One upscale pass per low-resolution sky');
        assert.equal(texture, draw.texture, 'The display samples the current sky on a separate target');
        draw.copied = true;
        return;
      }
      assert.equal(program.attribute, 'a_position');
      if (clock) assert.notEqual(lastDraw, clock, 'At most one full-screen sky draw per animation frame');
      lastDraw = clock;
      const [w, h] = program.u_resolution;
      assert(w > 0 && h > 0 && w * h <= skyBudget + 3000, 'Aurora stays within its rendering budget');
      assert.deepEqual(viewport, [w, h], 'Viewport matches the sky uniforms');
      assert.equal(program.u_composite, framebuffer ? 1 : 0,
        'Only an intermediate sky texture stores its brightness correction in alpha');
      if (w === canvas.width && h === canvas.height) {
        assert.equal(framebuffer, null, 'Matching resolutions skip the framebuffer');
      } else {
        assert(framebuffers.has(framebuffer) && textures.has(framebuffer.color), 'Sky draws to its own texture');
        assert.notEqual(texture, framebuffer.color, 'The sky never reads from its own target');
        assert.deepEqual(framebuffer.color.size, [w, h], 'Texture storage matches the sky resolution');
      }
      const {u_touch: touch, u_history: history, u_seed0, u_seed1, u_seed2, u_seed3, u_seed4, u_seed5,
        u_drawing, ...sky} = program;
      assert.equal(u_drawing, curve ? 1 : 0, 'Only a live drawing contributes light');
      if (curve) assert.equal(texture, map, 'The sky samples the current path');
      assert(touch?.length === 4 && touch.every(Number.isFinite), 'Finite illumination parameters');
      assert(history?.length === 4 && history.every(n => Number.isFinite(n) && n >= 0 && n <= 1),
        'Both previous contact positions are finite and normalized');
      const seeds = [];
      for (const seed of [u_seed0, u_seed1, u_seed2, u_seed3, u_seed4, u_seed5]) {
        assert(seed?.length === 4 && seed.every(Number.isFinite), 'Finite aurora position, age and phase');
        const [x, y, age] = seed;
        assert(x >= 0 && x <= 1 && y >= 0 && y <= 1, 'Aurora origins use visible frame coordinates');
        assert(age === -1 || (age >= 0 && age <= 10), 'Inactive auroras use -1 and live ones last at most ten seconds');
        if (age >= 0) seeds.push(seed);
      }
      if (reduced) assert.equal(seeds.length, 0, 'Reduced motion skips new auroras');
      const [x, y, gain, radius] = touch;
      assert(x >= 0 && x <= 1 && y >= 0 && y <= 1, 'Contact is inside the visible frame');
      assert(gain >= 0 && gain <= (reduced ? 0.12 : 0.32), 'Illumination stays within its limit');
      assert(radius > 0, 'The falloff radius is positive');
      assert.deepEqual(Object.keys(sky).sort(), ['attribute', 'u_composite', 'u_frame', 'u_intro', 'u_resolution', 'u_time'],
        'Illumination and temporary auroras leave the ambient sky free of displacement and global gain');
      draws.push({curve, time: sky.u_time, intro: sky.u_intro, meteors: [], seeds, x, y, gain, radius, history,
        texture: framebuffer?.color, copied: false,
        frame: sky.u_frame, resolution: sky.u_resolution, sky});
      curve = null;
    },
  }, {get(target, key) {
    if (key in target) return target[key];
    if (key.toUpperCase() !== key) return () => {};
    if (!constants.has(key)) constants.set(key, constants.size + 1);
    return constants.get(key);
  }});
  const listeners = {}, capture = new Set();
  const view = {clientWidth: width, clientHeight: height, offsetTop: extraY};
  const canvas = {
    parentElement: view,
    dataset: {}, hidden: false, clientWidth: width, clientHeight: height,
    addEventListener: (key, fn) => listeners[key] = fn, getContext: () => gl,
    getBoundingClientRect: () => ({left: -extraX, top: -extraY, width: cssWidth, height: cssHeight}),
    setPointerCapture: id => capture.add(id), hasPointerCapture: id => capture.has(id),
    releasePointerCapture: id => capture.delete(id),
  };
  const doc = {
    scrollingElement: {scrollTop: 0},
    hidden: false, listeners: {}, getElementById: id => id === 'sky' ? canvas : null,
    addEventListener(key, fn) { this.listeners[key] = fn; },
  };
  const motion = {
    get matches() { return reduced; },
    addEventListener(event, fn) { this[event] = fn; }
  };
  function preferReduced(value) {
    reduced = value;
    motion.change({matches: value});
  }
  const context = {
    addEventListener(key, fn) { doc.listeners[key] = fn; },
    console, Math, Float32Array, document: doc, devicePixelRatio: dpr, performance: {now: () => clock},
    matchMedia: q => q.includes('reduced') ? motion : {matches: coarse},
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    ResizeObserver: class { constructor(fn) { this.fn = fn; } observe() { this.fn(); } },
    IntersectionObserver: class { constructor(fn) { this.fn = fn; } observe() { this.fn([{isIntersecting: true}]); } },
  };
  context.window = context;
  vm.runInNewContext(source, context);
  assert(!canvas.hidden && draws.length, 'The first frame renders without input');
  function step(count = 1) {
    for (let i = 0; i < count; i++) {
      clock += 1000 / hz;
      const batch = [...frames.values()];
      frames.clear();
      batch.forEach(fn => fn(clock));
    }
  }
  function event(name, x, y, type = 'mouse', samples = []) {
    listeners[name]({getCoalescedEvents: () => samples, isPrimary: true, button: 0, pointerId: 1, pointerType: type, clientX: x, clientY: y, timeStamp: clock});
    if (name === 'pointercancel' || name === 'lostpointercapture') capture.delete(1);
  }
  function key(code, name = 'keydown') { listeners[name]({code, key: code === 'Space' ? ' ' : code, preventDefault() {}}); }
  function pause() { key('Space'); }
  return {canvas, doc, draws, captures, probes, stars, frames, fieldFormats, step, event, pause, key, preferReduced, last: () => draws.at(-1)};
}

function quiet(draw) { return draw.gain === 0; }

function checkSeed(draw, x, y, start) {
  assert.equal(draw.seeds.length, 1, 'One deliberate release creates one aurora');
  const [u, v, age] = draw.seeds[0];
  assert(Math.hypot(u - x, v - y) < 0.001, 'The new aurora starts at the contact');
  assert(Math.abs(draw.time - start - age) < 0.04, 'The new aurora ages in sky time');
}

function checkLight(draw, x, y, tolerance = 0.001) {
  assert(draw.gain > 0, 'Contact lights the aurora');
  assert(Math.hypot(draw.x - x, draw.y - y) < tolerance,
    'Illumination follows the contact in visible viewport coordinates');
}

function checkFirstMeteor(app) {
  const {meteors, frame, resolution} = app.last();
  assert.equal(meteors.length, 1, 'One shooting star at five seconds');
  const {path: [x, y, dx, dy], alpha} = meteors[0];
  assert(alpha > 0 && Math.hypot(dx, dy) > 0, 'The shooting star is luminous and has length');
  assert(Math.abs(x - 0.5) < 0.5 * frame[0] / resolution[0] &&
         Math.abs(y - 0.5) < 0.5 * frame[1] / resolution[1], 'The head crosses the visible sky');
}

assert.equal(boot({width: 320, height: 420}).last().starCount, 360, 'Minimum star count');
assert.equal(boot({width: 2560, height: 1440}).last().starCount, 5200, 'Maximum star count');
assert(!boot({width: 800, height: 600, dpr: 1}).last().copied, 'A native-size sky renders directly');
assert.equal(boot({width: 390, height: 844, coarse: true, dpr: 4}).canvas.width, 1170, 'DPR is capped at three');
assert(boot({width: 1024, height: 1366, coarse: true, dpr: 3}).last().copied, 'A large tablet upscales the sky');
const fallback = boot({complete: false});
assert(!fallback.last().copied && fallback.last().starCount > 0, 'An incomplete framebuffer falls back to a direct draw');
for (const [support, formats] of [
  [{half: true}, ['half']],
  [{half: false}, ['byte']],
  [{half: true, linear: false}, ['byte']],
  [{half: true, renderable: false}, ['byte']],
  [{half: true, halfComplete: false}, ['half', 'byte']],
]) {
  const app = boot(support);
  assert.deepEqual(app.fieldFormats, formats, 'Use a filterable, renderable stroke texture');
  app.event('pointerdown', 100, 300);
  app.event('pointermove', 380, 350);
  app.step(2);
  assert(app.last().curve && app.probes.length, 'Both field formats support drawing and picking up light');
}
const busy = boot({hz: 30});
const firstResolution = busy.last().resolution;
busy.step(180);
assert(busy.last().resolution[0] < firstResolution[0], 'Slow frames reduce the sky resolution without softening stars');

for (const hz of [60, 120]) {
  const app = boot({hz});
  assert.equal(app.last().starCount, 2286, 'One fixed star per 420 square CSS pixels');
  const initial = app.last().time, start = app.draws.length;
  app.step(hz);
  assert(Math.abs(app.last().time - initial - 1) < 0.04, 'Ambient time follows wall time');
  assert(Math.abs(app.draws.length - start - 60) <= 2, 'Animation stays near 60 draws per second');
  assert(app.stars.length >= app.draws.length - start, 'The sky includes stars in motion');
  assert(app.draws.every(quiet), 'Idle motion has no pointer contribution');
  assert(app.last().copied, 'Desktop stars render above an upscaled aurora');
  assert.equal(app.draws[0].intro, 0, 'The first frame starts dark');
  assert(app.last().intro > 0 && app.last().intro < 0.5, 'The opening spans several seconds');
  app.step(3 * hz);
  assert.equal(app.last().intro, 1, 'Opening reaches full light');
  app.step(Math.round(0.4 * hz));
  assert(app.draws.every(d => !d.meteors.length), 'The initial sky is quiet through 4.4 seconds');
  app.step(Math.round(0.6 * hz));
  checkFirstMeteor(app);
  const first = app.draws.find(d => d.meteors.length);
  assert(Math.abs(first.time - initial - 4.5) < 0.03, 'The first crossing starts at 4.5 seconds');
  const {meteors: crossing, sky} = app.last();
  app.pause();
  const pausedStart = app.draws.length;
  app.event('pointermove', 180, 400);
  app.step(5);
  app.event('pointermove', 560, 300);
  app.step(Math.round(0.25 * hz));
  checkLight(app.last(), 560 / 1200, 1 - 300 / 800, 0.05);
  assert(app.draws.every(d => d.gain <= 0.22), 'Hover stays within the lower gain limit');
  app.step(5 * hz);
  for (const draw of app.draws.slice(pausedStart)) {
    assert.deepEqual(draw.sky, sky, 'Only the local light changes while paused');
    assert.deepEqual(draw.meteors, crossing, 'Pointer motion never changes paused meteor paths or brightness');
    assert.equal(draw.seeds.length, 0, 'Hover never creates an aurora');
  }
  assert(quiet(app.last()), 'The local light reaches exactly zero with the mouse at rest');
  assert.equal(app.frames.size, 0, 'A paused crossing does not keep the animation loop running');
  app.pause();
  app.step(Math.round(0.6 * hz));
  assert.equal(app.last().meteors.length, 0, 'The first meteor disappears by 5.6 seconds');
  const end = app.draws.find(d => d.time > first.time && !d.meteors.length);
  assert(Math.abs(end.time - first.time - 0.98) < 0.03, 'The first crossing lasts 980 ms of sky time');
  assert(app.stars.every(count => count === app.stars[0]), 'Meteors leave the background star count unchanged');
  if (hz === 60) {
    const start = app.draws.length;
    app.step(120 * hz);
    const idle = app.draws.slice(start);
    assert(idle.every(quiet), 'Meteors never light the aurora');
    assert(idle.every(d => !d.curve), 'Idle frames skip the field pass');
    assert(idle.every(d => !d.seeds.length), 'Idle motion never creates a temporary aurora');
    let lastEnd = null, crossings = 0;
    for (let i = 1; i < idle.length; i++) {
      const prev = idle[i - 1], draw = idle[i];
      if (prev.meteors.length && !draw.meteors.length) lastEnd = draw.time;
      if (!prev.meteors.length && draw.meteors.length) {
        if (lastEnd !== null) {
          const rest = draw.time - lastEnd;
          assert(rest >= 4 - 1 / hz && rest <= 10 + 1 / hz, 'Crossings rest for four to ten seconds');
        }
        crossings++;
      }
    }
    assert(crossings >= 9, 'Shooting stars recur regularly without input');
  }
}

// Compare the entire first crossing with and without a drag while time advances.
const untouched = boot(), dragging = boot();
untouched.step(270);
dragging.step(270);
dragging.event('pointerdown', 300, 240);
for (let i = 0; i < 60; i++) {
  dragging.event('pointermove', 300 + i * 10, 240 + i * 4);
  dragging.step();
  untouched.step();
  assert.deepEqual(dragging.last().sky, untouched.last().sky, 'Drag leaves the ambient aurora unchanged');
  assert.deepEqual(dragging.last().meteors, untouched.last().meteors, 'Drag leaves a moving meteor untouched');
}

for (const type of ['mouse', 'touch']) {
  const app = boot({coarse: type === 'touch'});
  app.step(240);
  app.event('pointermove', 320, 460, type);
  app.step(5);
  if (type === 'touch') assert(quiet(app.last()), 'A stray touch move is ignored');
  assert.equal(app.last().seeds.length, 0, 'Motion without a press creates no aurora');

  // A tap can begin and end between two draws.
  const startTime = app.last().time;
  app.event('pointerdown', 320, 460, type);
  assert(app.canvas.hasPointerCapture(1), type + ' gets pointer capture');
  app.event('pointerup', 320, 460, type);
  assert(!app.canvas.hasPointerCapture(1), type + ' capture is released');
  app.step(8);
  checkLight(app.last(), 320 / 1200, 1 - 460 / 800);
  checkSeed(app.last(), 320 / 1200, 1 - 460 / 800, startTime);
  assert(!app.last().curve, 'A tap never leaves a drawn stroke');
  assert.equal(app.probes.length, 0, 'A tap never charges the next stroke');
  app.step(300);
  assert(quiet(app.last()), 'A tap fades on its own');
  checkSeed(app.last(), 320 / 1200, 1 - 460 / 800, startTime);

  app.pause();
  const {sky: pausedSky, seeds: pausedSeeds} = app.last();
  app.event('pointerdown', 780, 150, type);
  app.event('pointerup', 780, 150, type);
  app.step(15);
  assert.deepEqual(app.last().seeds, pausedSeeds, 'Paused taps neither add nor age auroras');
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    const right = end !== 'pointercancel';
    const from = right ? 320 : 820, to = right ? 820 : 320;
    const start = app.draws.length;
    app.event('pointerdown', from, 460, type);
    app.step(8);
    checkLight(app.last(), from / 1200, 1 - 460 / 800);
    for (let i = 1; i <= 8; i++) {
      const previousX = app.last().x;
      app.event('pointermove', from + (to - from) * i / 8, 460, type);
      app.step();
      assert(right ? app.last().x > previousX : app.last().x < previousX,
        type + ' drag moves the light ' + (right ? 'right' : 'left'));
    }
    const {x, history: [recent, , prior]} = app.last();
    assert(right ? prior < recent && recent < x : prior > recent && recent > x,
      'The two previous positions trail the moving contact in order');
    app.step(12);
    checkLight(app.last(), to / 1200, 1 - 460 / 800, 0.05);
    const held = app.last().gain;
    assert(held > 0.22, 'Holding a press gives a stronger response than hovering');
    app.event(end, to, 460, type);
    app.step(15);
    assert(app.last().gain > 0 && app.last().gain < held, end + ' fades the light gradually');
    app.step(285);
    assert(quiet(app.last()), end + ' returns the light to exactly zero');
    for (const draw of app.draws.slice(start)) {
      assert.deepEqual(draw.sky, pausedSky, 'Press and drag preserve all ambient uniforms during pause');
      assert.deepEqual(draw.seeds, pausedSeeds, 'Existing auroras stay frozen during pause');
      assert(!draw.curve, 'A paused swipe cannot create a new path');
    }
    assert.equal(app.frames.size, 0, 'Settled pause stops rendering');
  }
  app.pause();
  app.step(280);
  checkSeed(app.last(), 320 / 1200, 1 - 460 / 800, startTime);
  app.step(30);
  assert.equal(app.last().seeds.length, 0, 'A temporary aurora expires after ten seconds of sky time');

  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    app.event('pointerdown', 320, 460, type);
    app.step(8);
    assert.equal(app.last().seeds.length, 0, 'A press alone does not create an aurora');
    const x = end === 'pointerup' ? 333 : 320;
    if (end === 'pointerup') app.event('pointermove', x, 460, type);
    app.event(end, x, 460, type);
    app.step(10);
    assert.equal(app.last().seeds.length, 0, 'A swipe or cancellation never creates a tap curtain');
  }
  app.event('pointerdown', 320, 460, type);
  app.event('pointermove', 410, 460, type);
  app.event('pointerup', 320, 460, type);
  app.step(5);
  assert.equal(app.last().seeds.length, 0, 'Dragging back to the origin does not count as a tap');
  app.event('pointerdown', 320, 460, type);
  app.step(8);
  app.doc.hidden = true;
  app.doc.listeners.visibilitychange();
  assert.equal(app.frames.size, 0, 'Hidden pages suspend rendering');
  app.doc.hidden = false;
  app.doc.listeners.visibilitychange();
  app.step();
  assert(app.frames.size > 0, 'Visible pages resume animation');
  assert(quiet(app.last()), 'A hidden press cannot leave the sky stuck on');
  assert.equal(app.last().seeds.length, 0, 'Hiding a press never spawns a new aurora');
}

function pointsOf(draw) {
  const {points, first, count} = draw.curve;
  return Array.from({length: count}, (_, i) => {
    const j = first + i * 84;
    return {x: points[j], y: points[j+1], birth: points[j+2], arc: points[j+3],
      dx: points[j+6], dy: points[j+7], release: points[j+8], phase: points[j+9],
      slot: points[j+10], history: points[j+11], free: points[j+12], delay: points[j+13]};
  });
}

for (const type of ['touch', 'mouse']) {
  const app = boot({width: 800, height: 500, extraY: 106, extraX: 44, coarse: type === 'touch'});
  app.step(220);
  const stroke = (name, x, y, samples) => app.event('pointer' + name, x, y, type, samples);
  stroke('down', 100, 250);
  stroke('move', 108, 252);
  app.step(2);
  assert(!app.last().curve, 'Small movements preserve taps');
  stroke('move', 650, 110, [{clientX: 350, clientY: 360}]);
  app.step(5);
  assert(app.last().curve, 'A drag is visible before release');
  const first = pointsOf(app.last());
  assert(first.every(p => p.release === -1), 'Creation does not start the release clock');
  assert.equal(app.captures.length, 0, 'A drag never requests a tap sample');
  assert.equal(app.probes.length, 1, 'Only new contacts sample the sky');
  const samples = first.filter(p => p.history);
  assert(first[0].history === 0 && samples.length === app.probes[0].count, 'The leading taper collects no light');
  assert(samples.every((p,i) => p.slot === i && p.history === Math.min(i+1,48)));
  assert.equal(app.probes[0].previous, 0);
  assert(first.some(p => Math.abs(p.x - 350/800) < .04 && Math.abs(p.y - .28) < .04),
    'Coalesced intermediate events preserve the curve through a corner');
  stroke('move', 490, 270);
  app.step(14);
  const lifted = app.last().time;
  stroke('up', 100, 110);
  app.step(2);
  const points = pointsOf(app.last());
  assert.equal(app.last().seeds.length, 0);
  const bank = points.filter(p => Math.abs(p.x - .4) < .01);
  assert(bank.length >= 2 && Math.max(...bank.map(p => p.y)) - Math.min(...bank.map(p => p.y)) > .19,
    'A backward stroke keeps both heights at the same longitude');
  assert(points.every(p => Math.abs(p.release-lifted) < .001 && p.phase === points[0].phase),
    'Every point in the gesture shares the same release time and flow');
  assert(points.at(-1).birth > points[0].birth, 'Each section has its own start time');
  assert(points.every((p, i) => !i || Math.hypot(p.x - points[i-1].x, p.y - points[i-1].y) < .025),
    'Even very fast strokes are resampled without holes');

  app.pause();
  const before = app.last();
  app.step(40);
  assert.equal(app.last().time, before.time);
  assert.deepEqual(pointsOf(app.last()), points, 'A paused path stays intact');
  app.pause();
  app.step(36);
  stroke('down', 707, 438);
  stroke('up', 719, 320);
  app.step(1);
  const next = pointsOf(app.last());
  assert.equal(app.probes.at(-1).previous, points.length, 'Sampling sees the previous drawing');
  assert.equal(next.slice(points.length).find(p => p.history).history, 1, 'Each stroke starts a new history');
  assert(next.length > points.length, 'A second stroke can fit between frames');
  assert(next.slice(points.length).every(p => p.x > .75), 'The gap between two strokes is left empty');
  assert(next.slice(0,points.length).every(p => Math.abs(p.release-lifted) < .001));
  assert(next.slice(points.length).every(p => p.release > lifted && p.phase !== points[0].phase),
    'Subsequent gestures have independent clocks and flow');
  app.step(18 * 60 - 22);
  assert(app.last().curve && app.last().curve.count === next.length - points.length,
    'Only the oldest sheet retires when its release clock expires');
  app.step(32);
  assert(!app.last().curve, 'Expired paths leave no residual drawing pass');

  // Limit pressure on GPU and CPU even if input outruns rendering.
  stroke('down', 42, 60);
  for (let i = 0; i < 30; ++i) stroke('move', i%2 ? 42 : 758, 60 + 12*i);
  stroke('cancel', 42, 412);
  app.step(2);
  assert.equal(app.last().curve.count, 960);
  const full = pointsOf(app.last());
  assert.equal(app.probes.at(-1).count, 960);
  assert(full.every((p,i) => p.history === Math.min(48,i+1) && p.slot === (full[0].slot+i)%1024),
    'Even a single long frame only uses the retained contact history');
  assert.equal(app.last().seeds.length, 0);
  app.step(18 * 60 + 10);
  assert(!app.last().curve && quiet(app.last()), 'An interrupted curve fades and stops');
}

// Two complete gestures between frames use separate histories.
for (const [vertexUnits, historyComplete] of [[0,true], [8,false], [8,true]]) {
  const app = boot({vertexUnits, historyComplete});
  const pickup = vertexUnits && historyComplete;
  app.step(211);
  for (const x of [80,630]) {
    app.event('pointerdown',x,310);
    app.event('pointerup',x+340,250);
  }
  app.step(3);
  const points = pointsOf(app.last());
  assert.equal(new Set(points.map(p => p.phase)).size, 2);
  assert.equal(app.probes.length, pickup ? 1 : 0);
  assert.equal(points.filter(p => p.history === 1).length, pickup ? 2 : 0);
  if (!pickup) assert(points.every(p => p.history === 0), 'Drawing works without a light history');
}

// A new contact gradually lets the preceding light join the moving sky.
// Integrate only time during which that light was free to move.
for (const hz of [60, 120]) {
  const app = boot({width: 900, height: 600, hz});
  app.step(hz*4);
  app.event('pointerdown',120,190);
  for (let x = 130; x <= 660; x += 10) {
    app.event('pointermove',x,190);
    app.step(hz / 20);
  }
  function flow(point, time) {
    return Math.max(0, (time - point.birth)*point.free - point.delay);
  }
  const held = pointsOf(app.last());
  assert.equal(held.at(-1).free, 0, 'The latest contact stays anchored');
  const tip = held.at(-1);
  assert(Math.abs(tip.x * 900 - 660) < 12 && Math.abs(tip.y * 600 - 410) < 1,
    'Smoothing a slow straight line keeps the tip under the hand');
  const earlier = held.findLast(p => p.arc < held.at(-1).arc - .15);
  assert.equal(earlier.free, 1, 'Earlier light moves before release');
  assert(held.every(p => p.free >= 0 && p.free <= 1 && p.delay >= 0),
    'Motion uses a bounded fraction of time since contact');
  assert(held.some(p => p.free > .25 && p.free < .75), 'There is a gradual handoff');
  app.step(hz*5);
  const now = app.last().time;
  assert(flow(earlier,now)>5 && flow(held.at(-1),now) === 0);
  app.event('pointermove',780,290);
  app.step(hz / 30);
  const resumed = pointsOf(app.last());
  for (let i = 0; i < held.length; ++i) {
    const {x, y, dx, dy} = resumed[i];
    const p = held[i];
    assert(x === p.x && y === p.y && dx === p.dx && dy === p.dy,
      'Resuming in another direction cannot pull or tilt an existing fold');
    assert(Math.abs(flow(held[i],now)-flow(resumed[i],now)) < .055,
      'Resuming cannot replay the time spent holding the tip');
  }
  app.event('pointerup',780,290);
  app.step(2);
  assert.deepEqual(pointsOf(app.last()).slice(0,resumed.length).map(p=>[p.free,p.delay]),
    resumed.map(p=>[p.free,p.delay]), 'Lifting cannot reset motion already under way');
}

// Releasing at the tip never moves an already drawn knot, even after
// a pause at a tight corner or a change of direction.
for (const type of ['touch', 'mouse']) {
  const app = boot({width: 820, height: 520, coarse: type === 'touch'});
  app.step(210);
  app.event('pointerdown', 65, 275, type);
  for (const [x,y] of [[211,135],[506,355],[537,281],[515,273]]) {
    app.event('pointermove', x, y, type);
    app.step(9);
  }
  app.step(70);
  const shape = draw => pointsOf(draw).map(({release, ...point}) => point);
  const active = shape(app.last()), contacts = app.probes.length;
  app.event('pointerup', 515, 273, type);
  app.step(2);
  const lifted = shape(app.last());
  assert(lifted.length > active.length, 'The tip is exposed on release');
  assert(lifted.slice(active.length).every(p => !p.history), 'The taper cannot replay a crossing');
  assert.deepEqual(lifted.slice(0,active.length), active, 'No jump when the tip lights up');
  app.step(230);
  assert.equal(app.probes.length, contacts, 'The lifted tip does not sample the sky');
  assert.deepEqual(shape(app.last()), lifted, 'Only the shader advances the released light');
}

const penKeys = boot();
penKeys.step(240);
penKeys.key('Enter');
penKeys.key('ArrowRight');
penKeys.key('ArrowUp');
penKeys.key('Enter', 'keyup');
penKeys.step(15);
assert(penKeys.last().curve && !penKeys.last().seeds.length, 'Enter with arrows draws a path');

const switching = boot();
switching.step(240);
switching.key('Enter');
switching.preferReduced(true);
switching.step(2);
assert.equal(switching.last().gain, .12, 'A media change cannot swallow a held key');
switching.key('Enter', 'keyup');
switching.step(30);
assert(quiet(switching.last()) && !switching.last().seeds.length);
switching.preferReduced(false);
switching.step(1);
assert(quiet(switching.last()), 'Changing motion preference never replays a gesture');

const stillPen = boot({reduced: true});
stillPen.event('pointerdown', 180, 330);
stillPen.event('pointermove', 510, 430);
stillPen.event('pointerup', 510, 430);
stillPen.step(3);
assert(stillPen.last().curve, 'Drawing is available with reduced motion');
assert.equal(stillPen.probes.length, 0, 'Reduced motion skips travelling light');
stillPen.step(306);
assert(!stillPen.last().curve, 'Reduced-motion strokes clear after five seconds');

fallback.event('pointerdown', 100, 100);
fallback.event('pointermove', 330, 210);
fallback.event('pointerup', 330, 210);
fallback.step(12);
assert(!fallback.last().curve && fallback.last().starCount > 0, 'A failed target leaves the sky usable');

// Holding a slow drawing must not age its head out of existence.
const held = boot();
held.step(240);
held.event('pointerdown', 100, 250);
held.event('pointermove', 800, 440);
held.step(970);
assert(pointsOf(held.last()).every(p => p.release === -1));
held.event('pointerup', 800, 440);
held.step(330);
assert(held.last().curve && !held.last().seeds.length);
held.step(530);
assert(held.last().curve, 'Soft light still reaches adjacent folds after fourteen seconds');
held.step(240);
assert(!held.last().curve);

const multiple = boot({width: 390, height: 664, extraY: 126, coarse: true});
multiple.step(240);
for (let i = 0; i < 8; i++) {
  const x = 50 + 42 * i, y = 140 + 70 * i;
  const start = multiple.last().time;
  multiple.event('pointerdown', x, y, 'touch');
  multiple.event('pointerup', x, y, 'touch');
  multiple.step(24);
  assert.equal(multiple.last().seeds.length, Math.min(i + 1, 6), 'At most six taps are active together');
  assert.equal(multiple.captures.length, Math.min(i + 1, 6));
  if (i < 6) {
    const patch = multiple.captures[i];
    assert.equal(patch.col, 2*i);
    assert(Math.abs((patch.x+1)/patch.draw.resolution[0] - x/390) < .002);
    assert(Math.abs((patch.y+1)/patch.draw.resolution[1] - (1-(y+126)/916)) < .002,
      'Taps sample the correct visible location in the oversized mobile canvas');
  }
  if (!i) checkSeed(multiple.last(), x / 390, 1 - y / 664, start);
}
multiple.step(606);
assert.equal(multiple.last().seeds.length, 0, 'All simultaneous auroras expire');

const keyboard = boot();
keyboard.step(240);
keyboard.key('ArrowRight');
keyboard.step(6);
assert(keyboard.last().gain > 0 && keyboard.last().x > 0.5, 'Right arrow moves the local light right');
keyboard.step(300);
assert(quiet(keyboard.last()), 'A keyboard nudge settles on its own');
keyboard.key('Enter');
keyboard.step(8);
assert(keyboard.last().gain > 0, 'Enter lights the aurora');
assert.equal(keyboard.last().seeds.length, 0, 'Arrow keys and an unreleased Enter do not spawn auroras');
keyboard.key('Enter', 'keyup');
keyboard.step(300);
assert(quiet(keyboard.last()), 'Releasing Enter returns to rest');
assert.equal(keyboard.last().seeds.length, 1, 'Releasing Enter creates one aurora');

const slow = boot({reduced: true, coarse: true, width: 390, height: 844});
const startTime = slow.last().time;
assert.equal(slow.last().intro, 1, 'Reduced motion starts at full light');
slow.step(60);
assert(slow.last().time - startTime < 0.5, 'Reduced motion limits ambient drift');
assert(slow.last().copied, 'Phone stars render above an upscaled aurora');
slow.step(29 * 60);
assert(slow.draws.every(d => !d.meteors.length), 'Reduced motion suppresses shooting stars even after the first crossing time');
slow.event('pointerdown', 195, 422, 'touch');
slow.step(5);
checkLight(slow.last(), 0.5, 0.5);
slow.event('pointermove', 351, 211, 'touch');
slow.step(10);
checkLight(slow.last(), 0.9, 0.75);
slow.event('pointerup', 351, 211, 'touch');
slow.event('pointerdown', 195, 422, 'touch');
slow.event('pointerup', 195, 422, 'touch');
slow.step(300);
assert(quiet(slow.last()), 'Reduced motion returns to rest');

for (const geometry of [
  {width: 390, height: 664, extraX: 0, extraY: 126},
  {width: 844, height: 320, extraX: 59, extraY: 112}
]) {
  const {width, height, extraX, extraY} = geometry;
  const app = boot({...geometry, coarse: true});
  assert.equal(app.doc.scrollingElement.scrollTop, extraY, 'The visible frame starts below the top margin');
  const {frame, resolution} = app.last();
  assert(Math.abs(frame[0] / resolution[0] - width / (width + 2 * extraX)) < 1e-6);
  assert(Math.abs(frame[1] / resolution[1] - height / (height + 2 * extraY)) < 1e-6);
  assert(resolution[0] * resolution[1] < 523000, 'Expanded sky keeps the same pixel budget');
  app.event('pointerdown', width * 0.25, height * 0.75, 'touch');
  app.step(2);
  checkLight(app.last(), 0.25, 0.25);
  app.event('pointermove', width, 0, 'touch');
  app.step(8);
  checkLight(app.last(), 1, 1, 0.1);
  app.event('pointerup', width, 0, 'touch');
  app.doc.scrollingElement.scrollTop = 0;
  app.doc.listeners.pageshow();
  assert.equal(app.doc.scrollingElement.scrollTop, extraY, 'History restoration recenters the visible frame');
  app.step(300 - 10);
  checkFirstMeteor(app);
}
console.log('PASS: drift before lift, stationary tip, stable turns after a pause, bounded light history, isolated crossings, stable curve on lift, release clocks, GPU tap sampling, single shooting stars, native starfield, adaptive sky, framebuffer fallback, 60/120 Hz, no controls, pixel budgets, touch alignment, overscan, local illumination without displacement, temporary auroras, drawing, backtracking, coalesced events, bounded buffers, taps, swipes, release, cancellation, keyboard, pause, visibility, reduced motion.');
