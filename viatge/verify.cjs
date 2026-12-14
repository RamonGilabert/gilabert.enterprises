// Exercise scheduling and pointer input without requiring a window or GPU.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'sky.js'),'utf8');
const markup = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
assert(!/<(?:button|footer|input)\b/i.test(markup), 'No visible controls');

function boot({reduced = false, coarse = false, width = 1200, height = 800, hz = 60} = {}) {
  let clock = 0, id = 0, lastDraw = -1, program = null;
  const frames = new Map(), draws = [], stars = [], constants = new Map();
  const gl = new Proxy({
    getShaderParameter: () => true, getProgramParameter: () => true,
    getShaderPrecisionFormat: () => ({precision: 23}),
    createShader: () => ({}), createProgram: () => ({}), createBuffer: () => ({}),
    useProgram: active => program = active, getAttribLocation: () => 0,
    createTexture: () => assert.fail('No stored light texture'),
    createFramebuffer: () => assert.fail('No offscreen feedback pass'),
    getUniformLocation: (_, name) => name,
    uniform1f: (name, value) => program[name] = value,
    uniform2f: (name, x, y) => program[name] = [x, y],
    uniform4f: (name, x, y, dx, dy) => program[name] = [x, y, dx, dy],
    drawArrays(mode, first, count) {
      if (mode === gl.POINTS) {
        assert(count > 0, 'Star draw includes points');
        stars.push(count);
        return;
      }
      if (mode !== gl.TRIANGLES) return;
      if (clock) assert.notEqual(lastDraw, clock, 'At most one full-screen sky draw per animation frame');
      lastDraw = clock;
      const breeze = program.u_breeze;
      assert(breeze && breeze.every(Number.isFinite), 'Finite pointer position and displacement');
      draws.push({time: program.u_time, intro: program.u_intro, amount: Math.hypot(breeze[2], breeze[3])});
    },
  }, {get(target, key) {
    if (key in target) return target[key];
    if (key.toUpperCase() !== key) return () => {};
    if (!constants.has(key)) constants.set(key, constants.size + 1);
    return constants.get(key);
  }});
  const listeners = {}, capture = new Set();
  const canvas = {
    dataset: {}, hidden: false, clientWidth: width, clientHeight: height,
    addEventListener: (key, fn) => listeners[key] = fn, getContext: () => gl,
    getBoundingClientRect: () => ({left: 0, top: 0, width, height}),
    setPointerCapture: id => capture.add(id), hasPointerCapture: id => capture.has(id),
    releasePointerCapture: id => capture.delete(id),
  };
  const doc = {
    hidden: false, listeners: {}, getElementById: id => id === 'sky' ? canvas : null,
    addEventListener(key, fn) { this.listeners[key] = fn; },
  };
  const context = {
    console, Math, Float32Array, document: doc, devicePixelRatio: 2, performance: {now: () => clock},
    matchMedia: q => ({matches: q.includes('reduced') ? reduced : coarse, addEventListener() {}}),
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
  function event(name, x, y, type = 'mouse') {
    listeners[name]({isPrimary: true, pointerId: 1, pointerType: type, clientX: x, clientY: y, timeStamp: clock});
  }
  function pause() { listeners.keydown({code: 'Space', key: ' ', preventDefault() {}}); }
  return {canvas, doc, draws, stars, frames, step, event, pause, last: () => draws.at(-1)};
}

for (const hz of [60, 120]) {
  const app = boot({hz});
  const initial = app.last().time, start = app.draws.length;
  app.step(hz);
  assert(Math.abs(app.last().time - initial - 1) < 0.04, 'Ambient time follows wall time');
  assert(Math.abs(app.draws.length - start - 60) <= 2, 'Animation stays near 60 draws per second');
  assert(app.stars.length >= app.draws.length - start, 'The sky includes stars in motion');
  assert(app.draws.every(d => d.amount === 0), 'Idle motion has no pointer contribution');
  assert(app.canvas.width * app.canvas.height < 953000, 'Desktop pixel budget');
  assert.equal(app.draws[0].intro, 0, 'The first frame starts dark');
  assert(app.last().intro > 0 && app.last().intro < 0.5, 'The opening spans several seconds');
  app.step(3 * hz);
  assert.equal(app.last().intro, 1, 'Opening reaches full light');
  const baseline = app.stars.at(-1);
  app.step(Math.round(2.5 * hz));
  assert(app.stars.at(-1) > baseline, 'A shooting star crosses after the fade');
  app.step(2 * hz);
  assert.equal(app.stars.at(-1), baseline, 'The meteor disappears without a residual trail');
}

for (const type of ['mouse', 'touch']) {
  const app = boot({coarse: type === 'touch'});
  app.step(4);
  app.event(type === 'touch' ? 'pointerdown' : 'pointermove', 180, 480, type);
  app.step(2);
  assert.equal(app.last().amount, 0, 'Entering at an arbitrary position does not push the sky');
  const start = app.draws.length;
  for (let i = 1; i <= 8; i++) {
    app.event('pointermove', 180 + i * 60, 480 - i * 30, type);
    app.step();
  }
  const peak = Math.max(...app.draws.slice(start).map(d => d.amount));
  assert(peak > 0 && peak <= 0.017, type + ' movement makes a small displacement');
  if (type === 'touch') {
    app.event('pointerup', 660, 240, type);
    assert(!app.canvas.hasPointerCapture(1), 'Touch capture is released');
  }
  app.pause();
  const pausedTime = app.last().time;
  app.step(360);
  assert.equal(app.last().time, pausedTime, 'Ambient motion stays paused while the displacement relaxes');
  assert(app.last().amount < peak * 0.01, 'Displacement returns to rest without further input');
  assert.equal(app.frames.size, 0, 'Settled pause stops rendering');
  app.pause();
  app.step();
  app.doc.hidden = true;
  app.doc.listeners.visibilitychange();
  assert.equal(app.frames.size, 0, 'Hidden pages suspend rendering');
  app.doc.hidden = false;
  app.doc.listeners.visibilitychange();
  app.step();
  assert(app.frames.size > 0, 'Visible pages resume animation');
}
const slow = boot({reduced: true, coarse: true, width: 390, height: 844});
const startTime = slow.last().time;
assert.equal(slow.last().intro, 1, 'Reduced motion starts at full light');
slow.step(60);
assert(slow.last().time - startTime < 0.5, 'Reduced motion limits ambient drift');
assert(slow.canvas.width * slow.canvas.height < 523000, 'Phone pixel budget');
console.log('PASS: sky and stars, 60/120 Hz timing, no visible controls, pixel budgets, gentle mouse/touch displacement, settling, pause, visibility, reduced motion.');
