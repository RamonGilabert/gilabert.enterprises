// Exercise scheduling and pointer input without requiring a window or GPU.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'sky.js'),'utf8');
const markup = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
assert(!/<(?:button|footer|input)\b/i.test(markup), 'No visible controls');

function boot({reduced = false, coarse = false, width = 1200, height = 800,
  extraX = 0, extraY = 0, hz = 60} = {}) {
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
        const draw = draws.at(-1);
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
          assert(draw.meteors.length <= 3, 'At most three simultaneous shooting stars');
        }
        return;
      }
      if (mode !== gl.TRIANGLES) return;
      if (clock) assert.notEqual(lastDraw, clock, 'At most one full-screen sky draw per animation frame');
      lastDraw = clock;
      const breeze = program.u_breeze;
      assert(breeze && breeze.every(Number.isFinite), 'Finite pointer position and displacement');
      draws.push({time: program.u_time, intro: program.u_intro, meteors: [], amount: Math.hypot(breeze[2], breeze[3]),
        frame: program.u_frame, resolution: program.u_resolution, pointer: breeze.slice(0, 2)});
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
    getBoundingClientRect: () => ({left: -extraX, top: -extraY, width: width + 2*extraX, height: height + 2*extraY}),
    setPointerCapture: id => capture.add(id), hasPointerCapture: id => capture.has(id),
    releasePointerCapture: id => capture.delete(id),
  };
  const doc = {
    scrollingElement: {scrollTop: 0},
    hidden: false, listeners: {}, getElementById: id => id === 'sky' ? canvas : null,
    addEventListener(key, fn) { this.listeners[key] = fn; },
  };
  const context = {
    addEventListener(key, fn) { doc.listeners[key] = fn; },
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

function checkFirstPair(app) {
  const {meteors, frame, resolution} = app.last();
  assert.equal(meteors.length, 2, 'The first pair overlaps at 6.6 seconds');
  assert(app.draws.some(draw => draw.meteors.length === 1), 'The first pair enters at staggered times');
  assert.notDeepEqual(meteors[0].path.slice(0, 2), meteors[1].path.slice(0, 2), 'The two heads are distinct');
  for (const {path: [x, y, dx, dy], alpha} of meteors) {
    assert(alpha > 0 && Math.hypot(dx, dy) > 0, 'Both shooting stars are luminous and have length');
    assert(Math.abs(x - 0.5) < 0.5 * frame[0] / resolution[0] &&
           Math.abs(y - 0.5) < 0.5 * frame[1] / resolution[1], 'Both heads cross the visible sky');
  }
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
  app.step(Math.round(1.9 * hz));
  assert(app.draws.every(d => !d.meteors.length), 'The initial sky is quiet through 5.9 seconds');
  app.step(Math.round(0.7 * hz));
  checkFirstPair(app);
  const pair = app.last().meteors;
  app.pause();
  app.event('pointermove', 180, 400);
  app.event('pointermove', 560, 300);
  app.step(5);
  assert(app.last().amount > 0, 'The pointer still moves the background during a pause');
  assert.deepEqual(app.last().meteors, pair, 'Pointer motion does not change paused meteor paths or brightness');
  app.step(2 * hz);
  assert.equal(app.frames.size, 0, 'A paused crossing does not keep the animation loop running');
  app.pause();
  app.step(Math.round(1.9 * hz));
  assert.equal(app.last().meteors.length, 0, 'The first pair disappears by 8.5 seconds of animation');
  assert(app.stars.every(count => count === app.stars[0]), 'Meteor groups leave the background star count unchanged');
  if (hz === 60) {
    const start = app.draws.length;
    app.step(120 * hz);
    assert(app.draws.slice(start).some(d => d.meteors.length), 'Further groups appear without input');
    assert(app.draws.slice(-hz).every(d => d.amount === 0), 'Meteors do not push the sky');
  }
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
slow.step(29 * 60);
assert(slow.draws.every(d => !d.meteors.length), 'Reduced motion suppresses shooting stars even after the first crossing time');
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
  assert.deepEqual(app.last().pointer, [0.25, 0.25], 'Extra sky does not shift touch coordinates');
  app.doc.scrollingElement.scrollTop = 0;
  app.doc.listeners.pageshow();
  assert.equal(app.doc.scrollingElement.scrollTop, extraY, 'History restoration recenters the visible frame');
  app.step(396 - 2);
  checkFirstPair(app);
}
console.log('PASS: staggered shooting stars, fixed starfield, 60/120 Hz, no controls, pixel budgets, touch alignment, overscan, subtle movement, settling, pause, visibility, reduced motion.');
