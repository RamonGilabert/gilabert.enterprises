const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');

const dir = __dirname;
const read = name => readFileSync(resolve(dir, name), 'utf8');
const scripts = [...read('index.html').matchAll(/<script defer src="\.\/([^"]+)"/g)]
  .map(m => m[1].split('?')[0]).filter(name => !['grass.js','pencil.js'].includes(name))
  .map(name => new vm.Script(read(name), {filename:name}));

// One simulated page per call, clock and persistence shared as in the browser.
function openPage({ store = new Map(), reduced = true, blocked = false } = {}) {
  let now = 1000, id = 0, view;
  const raf = new Map(), timers = new Map(), animations = [];
  class Target {
    listeners = {};
    addEventListener(type, callback) { (this.listeners[type] ??= []).push(callback); }
    send(type, args = {}) {
      const e = { type, target:this, timeStamp:now, preventDefault(){ this.defaultPrevented = true; }, ...args };
      for (const callback of this.listeners[type] || []) callback(e);
    }
  }
  const window = new Target(), document = new Target();
  const output = { textContent:'' };
  const theme = { content:'' }, classes = new Set();
  const media = Object.assign(new Target(), { matches:reduced });
  const canvas = Object.assign(new Target(), {
    ownerDocument:document, clientWidth:900, clientHeight:740,
    getBoundingClientRect: () => ({left:0,top:0,width:900,height:740}),
    getContext(kind,options) {
      if (kind !== 'webgl2') return null;
      this.contextOptions = options;
      return { viewport(){} };
    },
    setPointerCapture() {},
    animate(frames, options) { animations.push({frames,options}); }
  });
  document.documentElement = { classList: {
    toggle(name,force) { if (force) classes.add(name); else classes.delete(name); }
  } };
  document.querySelector = sel => ({canvas, output, 'meta[name="theme-color"]':theme})[sel];
  document.hidden = false;
  class GrassRenderer {
    draw(field,wind,w,h,dirty,sky) { view = { field, wind, w, h, dirty, sky }; }
  }
  const sandbox = vm.createContext({
    document, window, GrassRenderer, console, devicePixelRatio:2,
    matchMedia: () => media,
    performance: {now:() => now},
    requestAnimationFrame(cb) { raf.set(++id,cb); return id; },
    cancelAnimationFrame(n) { raf.delete(n); },
    setTimeout(fn, ms) { timers.set(++id, {fn, at:now+ms}); return id; },
    clearTimeout(n) { timers.delete(n); },
    localStorage: {
      setItem(k,v) { if (blocked) throw Error('unavailable'); store.set(k,v); },
      getItem(k) { if (blocked) throw Error('unavailable'); return store.get(k) ?? null; }
    }
  });
  for (const script of scripts) script.runInContext(sandbox);
  function tick(ms=16, frameTime=16) {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + frameTime);
      for (const [n,t] of timers) if (now >= t.at) { timers.delete(n); t.fn(); }
      const callbacks = [...raf.values()];
      raf.clear();
      for (const callback of callbacks) callback(now);
    }
  }
  function pointer(phase, x=450, y=370, id=1, pointerType='touch') {
    canvas.send('pointer'+phase,{pointerId:id,pointerType,clientX:x,clientY:y,button:0,
      width:10,height:10,isPrimary:id===1,isTrusted:true});
  }
  function tap(count=1,x=450,y=370) {
    for(let i=1;i<=count;i++) { pointer('down',x+(i-1)*38,y,i); tick(12); }
    for(let i=count;i>0;i--) { pointer('up',x+(i-1)*38,y,i); tick(12); }
    tick();
  }
  function mouse(phase,x,y) { pointer(phase,x,y,1,'mouse'); }
  function key(key,extra) { window.send('keydown',{key,...extra}); tick(); }
  tick();
  return { store, tick, pointer, tap, key, mouse, output, canvas, window, document, animations,
    get view(){return view;}, get saved(){return JSON.parse(store.get('gespa.v1.creacions') || '[]');},
    get white(){return classes.has('white');}, get theme(){return theme.content;},
    get landscape(){return classes.has('landscape');},
    get count(){return view.field.points.length;}, get pending(){return raf.size;},
    get height(){return view.field.points.reduce((peak,i) => Math.max(peak,view.field.map[4*i]), 0);},
    // The album adds grass outside the original work. Track the planted
    // cells separately so the same drawing can be compared in both views.
    get profile(){const f=view.field; return [f.seed,Math.min(f.fillFrom, f.points.length),+this.height.toFixed(3)];},
  };
}

// Start drawing tests on the same blank canvas reached by clearing a meadow.
function launch(options) {
  const page = openPage(options);
  page.key('4');
  return page;
}

test('opens the first live meadow with an empty draft and no automatic save', () => {
  const page = openPage({reduced:false});
  checkLandscape(page);
  assert.equal(page.view.field.seed,435);
  assert.equal(page.pending,1);
  assert.equal(page.store.size,0);
  const first = page.profile;
  page.tap(2);
  assert.equal(page.view.field.seed,436);
  page.key('ArrowLeft');
  assert.deepEqual(page.profile,first);
  page.key('ArrowLeft');
  assert.equal(page.count,0);
  assert(!page.landscape);
  page.key('2');
  assert.deepEqual(page.profile,first);
  page.tap(4);
  assert.equal(page.count,0);
  assert.equal(page.store.size,0);
});

test('opening and editing the meadow leaves existing creations alone', () => {
  const key = 'gespa.v1.creacions';
  const album = JSON.stringify([{seed:87,strokes:[[[0,40,1]]]}]);
  const page = openPage({store:new Map([[key,album]])});
  checkLandscape(page);
  assert.equal(page.view.field.seed,435);
  assert.equal(page.pending,0);
  page.tap();
  page.key('4');
  page.key('2');
  assert.equal(page.view.field.seed,87);
  assert.equal(page.store.get(key),album);
});

function checkBackground(page,sky) {
  assert.equal(page.view.sky,Number(sky));
  assert.equal(page.white,!sky);
  assert.equal(page.theme,sky ? '#93beea' : '#ffffff');
}

test('B switches the idle canvas and persists independently of the album', () => {
  const a = launch();
  checkBackground(a,true);
  assert.equal(a.store.size,0);
  assert.equal(a.canvas.contextOptions.alpha,true);
  assert.equal(a.canvas.contextOptions.premultipliedAlpha,true);
  a.key('b');
  checkBackground(a,false);
  assert.equal(a.pending,0);
  assert(!a.store.has('gespa.v1.creacions'));
  const b = launch({store:a.store});
  checkBackground(b,false);
  for (const modifier of ['repeat','metaKey','ctrlKey','altKey','isComposing']) {
    b.key('b',{[modifier]:true});
    checkBackground(b,false);
  }
  b.key('B',{shiftKey:true});
  checkBackground(b,true);
  checkBackground(launch({store:a.store}),true);
});

test('old and new creations use the current view without changing saved contents', () => {
  const key = 'gespa.v1.creacions';
  const album = JSON.stringify([{seed:87,strokes:[[[0,40,1]]]}]);
  const a = launch({store:new Map([[key,album]])});
  a.tap(2);
  checkBackground(a,true);
  const {field,wind} = a.view;
  const original = a.profile;
  a.key('b');
  checkBackground(a,false);
  assert.equal(a.view.field,field);
  assert.equal(a.view.wind,wind);
  assert.equal(a.store.get(key),album);
  a.tap(3);
  assert.equal(a.store.get(key),album);
  a.tap(4);
  assert.equal(a.count,0);
  checkBackground(a,false);
  a.tap();
  a.key('s');
  assert.equal(a.saved.length,2);
  assert.deepEqual(Object.keys(a.saved[0]).sort(),['seed','strokes']);
  const b = launch({store:a.store});
  checkBackground(b,false);
  b.tap(2); checkBackground(b,false);
  b.tap(2); checkBackground(b,false);
  assert.deepEqual(b.profile,original);
  b.tap(2); checkBackground(b,false);
  b.window.send('resize'); b.tick();
  checkBackground(b,false);
  b.key('b');
  b.key('ArrowLeft');
  checkBackground(b,true);
  assert.deepEqual(b.profile,original);
});

test('background works during a stroke even with storage disabled', () => {
  const a = launch({blocked:true,reduced:false});
  checkBackground(a,true);
  a.mouse('down',250,380);
  a.key('B'); checkBackground(a,false);
  a.mouse('move',650,380);
  a.mouse('up',650,380);
  a.tick(800);
  assert(a.count>1200);
  assert.equal(a.store.size,0);
  a.key('z',{metaKey:true});
  assert.equal(a.count,0);
  checkBackground(a,false);
});

test('the crosshair is a pointer cursor only', () => {
  const html = read('index.html');
  assert.match(html, /canvas\s*\{[^}]*cursor:[^}]*crosshair/);
  assert.doesNotMatch(html, /<img\b[^>]*cross\.svg/);
});

test('blank canvas, tap to grow a patch, plant again to raise it', () => {
  const a = launch();
  assert.equal(a.count,0);
  assert.equal(a.pending,0);
  a.tap();
  assert(a.count>100);
  const firstHeight = a.height;
  assert(firstHeight>0);
  a.tap();
  assert(a.height>firstHeight);
  a.key('z',{ctrlKey:true});
  assert.equal(a.height,firstHeight);
  a.key('z',{metaKey:true});
  assert.equal(a.count,0);
});

test('touch 1, 3, 4, 2 and keyboard undo preserve saved work', () => {
  const a = launch();
  a.tap();
  const drawing = a.profile;
  a.tap(3);
  assert.equal(a.saved.length,1);
  assert.equal(a.saved[0].strokes.length,1);
  assert(!a.landscape);
  assert.deepEqual(a.profile,drawing);
  a.tap(4);
  assert.equal(a.count,0);
  a.key('z',{metaKey:true});
  assert.deepEqual(a.profile,drawing);
  assert(!a.landscape);
  a.tap(4); a.tap(2);
  assert.deepEqual(a.profile,drawing);
  checkLandscape(a);
  assert.equal(a.saved[0].strokes.length,1);
});

test('desktop save then cycle immediately displays a different creation', () => {
  const a = launch();
  a.mouse('down',330,230); a.mouse('up',330,230); a.tick();
  const original = a.profile;
  a.key('s'); a.key('s');
  assert.equal(a.saved.length,1);
  a.key('ArrowRight');
  assert.notDeepEqual(a.profile,original);
  a.key('ArrowLeft');
  assert.deepEqual(a.profile,original);
  checkLandscape(a);
});

test('cycle between a draft, snapshot and example, then reload local album', () => {
  const a = launch();
  a.tap();
  const saved = a.profile;
  a.key('s');
  a.tap(1,230,345);
  const edited = a.profile;
  assert.notDeepEqual(edited,saved);
  a.tap(2); assert.deepEqual(a.profile,saved);
  a.tap(2); assert.notDeepEqual(a.profile,saved);
  a.key('ArrowLeft'); assert.deepEqual(a.profile,saved);
  a.key('ArrowLeft'); assert.deepEqual(a.profile,edited);
  a.key('3'); assert.equal(a.saved.length,2);
  const b = launch({store:a.store});
  assert.equal(b.count,0);
  b.tap(2); assert.deepEqual(b.profile,edited);
  b.tap(2); assert.deepEqual(b.profile,saved);
  b.tap(1,696,345);
  b.key('Delete');
  assert.equal(b.count,0);
  assert.equal(b.saved[1].strokes.length,1);
  b.tap(2); b.tap(2); assert.deepEqual(b.profile,saved);
});

test('holding grows in place and stops after release', () => {
  const a = launch();
  a.pointer('down'); a.tick(235);
  assert(a.count>0);
  const before = a.height;
  a.tick(1190);
  assert(a.height>before*2);
  a.pointer('up'); a.tick();
  const after = a.height;
  a.tick(700);
  assert.equal(a.height,after);
  a.key('s');
  assert.equal(a.saved[0].strokes[0].length,1);
  assert(a.saved[0].strokes[0][0][2]>1);
});

function hillShape(a) {
  const {field:f} = a.view;
  let width = 0, slope = 0;
  for (const p of f.points) {
    const k = 4 * p, row = 4 * f.cols;
    const dx = f.map[k + 4] - f.map[k - 4];
    const dz = f.map[k + row] - f.map[k - row];
    slope = Math.max(slope, Math.hypot(dx,dz) / 12);
    width = Math.max(width, Math.abs(p % f.cols - f.halfX) * 12);
  }
  return {width, slope, height:a.height};
}

test('a low tuft grows into a mountain with a wider base and steeper sides', () => {
  const a = launch();
  a.tap();
  const tuft = hillShape(a);
  for (let i = 1; i < 16; i++) a.tap();
  const hill = hillShape(a);
  assert(tuft.height < 10);
  assert(hill.height > 175);
  assert(hill.width > 1.7 * tuft.width);
  assert(hill.slope > 2 && hill.slope < 3);
  a.key('s');
  const centers = a.saved[0].strokes.map(row => row[0][1]);
  assert(centers.every(z => z === centers[0]), 'the footprint should stay anchored');
});

test('tapping or holding the visible crest raises it without planting behind it', () => {
  const a = launch();
  for (let i = 0; i < 14; i++) a.tap();
  const initial = a.height;
  // The summit follows a ridge and can be offset from the brush centre.
  const f = a.view.field;
  const column = f.points.filter(i => i % f.cols === f.halfX);
  const peak = column.reduce((a,b) => f.map[4*a] > f.map[4*b] ? a : b);
  const crest = (Math.floor(peak / f.cols) - f.halfZ) * 6;
  const y = 370 + crest * .64 - f.map[4*peak] * .768 - 46;
  a.mouse('down',450,y);
  a.tick(1000);
  a.mouse('up',450,y);
  a.tick();
  assert(a.height > initial + 10);
  a.key('s');
  const rows = a.saved[0].strokes;
  assert.equal(rows.at(-1).length,1);
  assert(Math.abs(rows.at(-1)[0][1] - crest) <= 6);
  a.key('z',{metaKey:true});
  assert.equal(a.height,initial);
});

test('holding raises the ground smoothly and the compact save replays the same hill', () => {
  const a = launch();
  a.mouse('down',417,378);
  a.tick(520);
  const heights = [];
  for (let i=0; i<10; i++) { a.tick(40); heights.push(a.height); }
  assert(heights.every((h,i) => !i || h > heights[i-1]));
  a.tick(1800);
  a.mouse('up',417,378);
  a.key('s');
  assert.equal(a.saved[0].strokes[0].length,1);
  const b = launch({store:a.store});
  b.key('ArrowRight');
  checkLandscape(b);
  const f=a.view.field, g=b.view.field;
  assert.equal(a.count,g.fillFrom);
  for (const i of f.points) {
    if (f.target[i] >= .5) assert(Math.abs(f.map[4*i] - g.map[4*i]) < .001);
    else assert(g.map[4*i] >= f.map[4*i] - .001);
  }
});

test('one fast drag paints a continuous stroke and can be undone in one step', () => {
  const a = launch();
  a.mouse('down',150,380);
  a.mouse('move',750,380);
  a.mouse('up',754,380);
  a.tick();
  a.key('s');
  const [stroke] = a.saved[0].strokes;
  assert(stroke.length>=22);
  for(let i=1;i<stroke.length;i++) assert(stroke[i][0]-stroke[i-1][0]<=27);
  assert(a.count>2000);
  a.key('z',{metaKey:true});
  assert.equal(a.count,0);
});

test('hover widens the wake while drawing and touch retain their original reach', () => {
  const page = openPage();
  const w = page.view.wind;
  function sweep(pointerType, buttons) {
    w.leave();
    w.parcels.length = 0;
    for (const x of [300,340,340]) {
      page.canvas.send('pointermove', {pointerType,buttons,isPrimary:true,clientX:x,clientY:370});
      page.tick(40);
    }
    const {radius,strength} = w.parcels[0];
    assert.equal(w.parcels.length,2,'a resting pointer adds no wind');
    return {radius,strength};
  }
  const brush = sweep('mouse',1);
  const hover = sweep('mouse',0);
  assert.deepEqual(sweep('touch',1),brush);
  assert.deepEqual(sweep('pen',0),hover);
  assert.equal(hover.radius, 1.83 * brush.radius);
  assert.equal(hover.strength,brush.strength);
});

test('overlapping hover sweeps move the flanks without flattening the centre', () => {
  const Wind = vm.runInNewContext(read('wind.js') + '\nGespaWind');
  for (const hz of [30,60,120]) {
    const w = new Wind(960,720,true);
    const flank = 2 * (Math.floor(440/w.dy) * w.cols + Math.floor(480/w.dx));
    let edge = 0, peak = 0;
    for (let i=0; i<=hz; i++) {
      w.move(480 + 230*Math.sin(12*i/hz), 360, 1000*i/hz, true);
      w.step(1/hz);
      edge = Math.max(edge, Math.abs(w.data[flank]));
      for (let k=0; k<w.data.length; k+=2) {
        peak = Math.max(peak, Math.hypot(w.data[k],w.data[k+1]));
      }
    }
    assert(edge > .15, 'the wake still reaches 80 pixels from the pointer path');
    assert(peak < .5, 'crossing the same patch must not pin the blades down');
    for (let i=0; i<2*hz; i++) w.step(1/hz);
    assert(w.data.every(v => Math.abs(v) < .001));
  }
});

test('a passing gust and a cursor sweep each sway back into the moving breeze', () => {
  const Wind = vm.runInNewContext(read('wind.js') + '\nGespaWind');
  for (const hz of [30,120]) for (const hover of [true,false]) {
    const w = new Wind(720,480), calm = new Wind(720,480);
    // Replay identical weather, adding a single disturbance to one field.
    for (const f of [w,calm]) {
      f.clock = 100;
      f.delay = 10;
      f.data.fill(0);
    }
    if (!hover) w.gust = {u:1,v:0,radius:150,extent:900,front:-180,speed:300,strength:.62};
    const centre = 2 * (Math.floor(240/w.dy)*w.cols + Math.floor(360/w.dx));
    let peak = 0, rebound = 0;
    for (let i = 0; i < 2.5*hz; i++) {
      if (hover && i <= hz/2) w.move(60 + 600*i/hz,240,1000*i/hz,true);
      w.step(1/hz);
      calm.step(1/hz);
      const delta = w.data[centre] - calm.data[centre];
      if (i < hz) peak = Math.max(peak,delta);
      else rebound = Math.min(rebound,delta);
      if (i >= 2.2*hz) assert(Math.abs(delta) < .002, 'settle into the prevailing breeze');
    }
    assert(peak > .35 && peak < .5);
    assert(rebound < -.04*peak && rebound > -.25*peak, 'a small return swing');
  }
});

test('mouse hover produces wind without planting; reduced motion settles', () => {
  const a = launch();
  a.tap();
  const original = a.profile;
  assert(a.view.wind.data.every(v => v===0));
  a.mouse('move',260,350); a.tick();
  a.mouse('move',620,350); a.tick(140);
  assert(a.view.wind.parcels.length>0);
  assert(Math.max(...a.view.wind.data)>.1);
  assert.deepEqual(a.profile,original);
  a.tick(2350);
  assert.equal(a.pending,0);
  assert.equal(a.view.wind.parcels.length,0);
  assert(Math.max(...a.view.wind.data)<.01);
});

test('normal animation, page visibility, resize and storage failure', () => {
  const a = launch({reduced:false,blocked:true});
  a.tap(); const first = a.height; a.tick(1100);
  assert(a.height>first);
  assert.equal(a.pending,1);
  a.document.hidden=true; a.document.send('visibilitychange');
  assert.equal(a.pending,0);
  a.document.hidden=false; a.document.send('visibilitychange'); a.tick();
  const initial = a.profile;
  a.tap(3); assert.equal(a.saved.length,0);
  a.tap(4); a.tap(2); assert.deepEqual(a.profile,initial);
  a.canvas.clientWidth=390;
  a.window.send('resize'); a.tick();
  assert.deepEqual(a.profile,initial);
  assert(a.animations.length>=2);
});

test('two tabs saving different drawings merge without overwriting', () => {
  const store = new Map(), a=launch({store}), b=launch({store});
  a.tap(1,225,300); a.key('s');
  b.tap(1,665,300); b.key('s');
  a.key('s');
  assert.equal(a.saved.length,2);
  const c = launch({store});
  c.tap(2); const first=c.view.field.seed;
  c.tap(2); const second=c.view.field.seed;
  assert.deepEqual([first,second].sort(),[a.view.field.seed,b.view.field.seed].sort());
});

test('saving a preset does not duplicate it in the cycle; two-finger swipes go both ways', () => {
  const a=launch();
  function swipe(dx) {
    a.pointer('down',300,270); a.pointer('down',365,270,2); a.tick(60);
    a.pointer('move',300+dx,270); a.pointer('move',365+dx,270,2); a.tick(72);
    a.pointer('up',300+dx,270); a.pointer('up',365+dx,270,2); a.tick(16);
  }
  swipe(-80); const first=a.profile; assert(a.count>0);
  a.tap(3); assert.equal(a.saved.length,1);
  swipe(-80); assert.notDeepEqual(a.profile,first);
  swipe(80); assert.deepEqual(a.profile,first);
  swipe(80); assert.equal(a.count,0);
});

test('starting a different planting keeps an unfinished sketch in this tab', () => {
  const a = launch();
  a.tap();
  const draft = a.profile;
  a.tap(2);
  a.tap(1,160,180);
  a.tap(2);
  assert.deepEqual(a.profile, draft);
  assert.equal(a.saved.length,0);
});

test('a sweep sends air ahead of the cursor in either direction, then settles', () => {
  const Wind = vm.runInNewContext(read('wind.js') + '\nGespaWind');
  for (const direction of [1,-1]) {
    for (const hz of [30, 60, 120]) {
      const w = new Wind(1280,800,true);
      for(let i=0; i<=hz/3; ++i) {
        w.move(640 + direction * 1200 * (i/hz - 1/3), 400, 1000*i/hz);
        w.step(1/hz);
      }
      const cell = Math.floor(400 / w.dy) * w.cols + Math.floor((640 + direction*160) / w.dx);
      let peak = 0;
      for(let i=0; i<hz*2; ++i) {
        w.step(1/hz);
        peak = Math.max(peak, w.data[2*cell]*direction);
      }
      assert(peak > .18);
      assert(w.data.every(v => Math.abs(v) < .001));
    }
  }
});

test('filling a meadow keeps blade and shadow detail constant', () => {
  const {field, wind, w, h} = launch().view;
  const Renderer = vm.runInNewContext([read('meadow.js'), read('grass.js'), 'GrassRenderer'].join('\n'));
  let program, viewport, draws, baseline;
  const gl = new Proxy({
    canvas:{width:w*2, height:h*2},
    getShaderParameter:() => true, getProgramParameter:() => true,
    createProgram:() => ({}), useProgram(p) { program = p; },
    getUniformLocation:(_,name) => name,
    uniform1f(name,value) { program[name] = value; },
    viewport(x,y,width,height) { viewport = [width,height]; },
    drawArraysInstanced(mode,first,vertices,instances) {
      if (program !== renderer.grass.p && program !== renderer.light.p) return;
      draws[program === renderer.grass.p ? 'grass' : 'shadow'] = {
        perTuft:instances / renderer.field.points.length, vertices, viewport,
        width:program.widthScale, interval:program.interval
      };
    }
  }, {get:(target,key) => target[key] ?? (key === key.toUpperCase() ? 1 : () => {})});
  const renderer = new Renderer(gl);
  // Fix opposite corners so the shadow bounds stay put as the interior fills.
  field.points.push(0,field.target.length-1);
  for (const count of [1200,6720,6780,13560,20280,27060,34020]) {
    while (field.points.length < count) field.points.push(field.points.length-1);
    draws = {};
    renderer.draw(field,wind,w,h,true);
    assert(draws.grass?.perTuft > 0 && draws.shadow?.perTuft > 0);
    baseline ??= draws;
    assert.deepEqual(draws,baseline,'render settings changed at ' + count + ' tufts');
  }
  const full = new field.constructor(w,h,field.seed);
  full.stamp(0,0,1);
  full.step(0,true);
  full.extendMeadow();
  full.step(0,true);
  renderer.draw(full,wind,w,h,true);
  assert.equal(draws.grass.perTuft,4);
  assert.equal(draws.shadow.perTuft,1);
});

test('the same cell grows identical grass inside and outside the original painting', () => {
  const {field,w,h} = launch().view;
  const plain = new field.constructor(w,h,field.seed);
  plain.extendMeadow();
  const order = new Map(plain.points.map((p,i) => [p,i]));
  field.stamp(18,36,2.5);
  field.step(0,true);
  const planted = field.points.length;
  field.extendMeadow();
  field.step(0,true);
  const before = field.points.length;
  assert(before > planted);
  field.stamp(field.halfX * 6 - 30, 0, 1);
  assert(field.points.length > before);
  for (const n of [3,6]) {
    const roots = field.makeRoots(0,n);
    const reference = plain.makeRoots(0,n);
    const stride = 8 * (2*n/3);
    assert.equal(roots.length, stride * field.points.length);
    for (const i of [0, Math.floor(planted/2), planted-1, planted, before-1]) {
      const j = order.get(field.points[i]);
      assert.deepEqual(roots.subarray(i*stride,(i+1)*stride), reference.subarray(j*stride,(j+1)*stride));
    }
    assert.deepEqual(roots.subarray(8*field.bladeCount(before,n)),field.makeRoots(before,n));
  }
});

function checkLandscape(a) {
  const {field, w, h} = a.view;
  assert(a.landscape);
  assert.equal(new Set(field.points).size, a.count, 'each tuft is planted once');
  const x0 = Math.ceil(w / 12), z0 = Math.ceil(h / (12 * .64));
  for (let z = -z0 - 1; z <= z0 + 9; z++) {
    for (let x = -x0 - 4; x <= x0 + 4; x++) {
      const cell = (z + field.halfZ) * field.cols + field.halfX + x;
      assert(field.map[4 * cell + 1] >= .62, 'turf must cover the viewport and its edges');
    }
  }
}

test('fill the margins without zooming or moving the original hills', () => {
  // Footprints including the original brush and canopy margins.
  const bounds = [[705.6,525.28], [933.6,644.4605], [696,629.7799], [1197.6,682.2619]];
  for (const [width, height] of [[1280,720],[390,844],[844,390],[2560,900]]) {
    const a = launch();
    a.canvas.clientWidth = width;
    a.canvas.clientHeight = height;
    a.window.send('resize');
    const peaks = [];
    for (let i = 0; i < 4; i++) {
      a.key('2');
      checkLandscape(a);
      const [span, rise] = bounds[i];
      const natural = Math.max(.63, Math.min(1.4, Math.min(width,height) / 740));
      const expected = Math.min(natural, width / span, height / rise);
      assert(Math.abs(width / a.view.w - expected) < 1e-6);
      assert(Math.abs(height / a.view.h - expected) < 1e-6);
      if (i === 1) {
        const m = a.view.field;
        const summit = (m.halfZ + 7) * m.cols + m.halfX - 22;
        assert(m.map[4 * summit] > 180, 'ridge still occupies its original coordinates');
      }
      const f = a.view.field;
      let low = Infinity, high = 0, front = 0;
      for (let j = f.fillFrom; j < f.points.length; j++) {
        const p = f.points[j], y = f.map[4*p];
        low = Math.min(low,y);
        high = Math.max(high,y);
        if (Math.floor(p / f.cols) === f.rows - 3) front = Math.max(front,y);
      }
      assert(high - low > 135, 'the surrounding grass has substantial relief');
      assert((f.halfZ - 2)*6*.64 - front*.768 > a.view.h/2 + 15, 'foreground roots extend below the screen');
      peaks.push(a.height);
    }
    assert(peaks[0] > 160 && peaks[1] > 270 && peaks[2] > 185 && peaks[3] > 250);
    a.key('2');
    assert.equal(a.count, 0);
    assert(!a.landscape);
  }
});

test('a brush on a steep landscape lands on the visible slope under it', () => {
  const a = launch();
  for (let i = 0; i < 4; i++) {
    a.key('2');
    const {field:f, w, h} = a.view;
    const surface = f.brushSurface();
    for (let x = -Math.floor(w/12); x <= w/12; x += 7) {
      const col = x + f.halfX;
      for (let y = -h/2; y <= h/2; y += 18) {
        const z = surface(x*6, (y + 22) / .64);
        const row = z/6 + f.halfZ;
        const p = Math.floor(row)*f.cols + col;
        const rise = f.map[4*p] * (1 - row%1) + f.map[4*(p+f.cols)] * (row%1);
        const screenY = z*.64 - Math.sqrt(1-.64**2)*rise - 22;
        assert(Math.abs(screenY - y) < .1, 'stroke moved to a neighbouring ridge');
      }
    }
  }
});

test('full-screen framing survives edits, saves and undo without storing the generated field', () => {
  const a = launch();
  a.tap(2); a.tap(2);
  const original = a.view.field.target.slice();
  a.tap(1, 455, 410);
  a.tap(3);
  const {field} = a.view;
  assert.equal(a.saved[0].strokes.length, 2);
  assert.equal(a.saved[0].strokes[1].length, 1);
  const b = launch({store:a.store});
  b.tap(2);
  checkLandscape(b);
  assert.deepEqual(Array.from(b.view.field.target), Array.from(field.target));
  b.tap(4);
  assert(!b.landscape && !b.count);
  b.key('z', {metaKey:true});
  checkLandscape(b);
  b.key('z', {metaKey:true});
  assert.deepEqual(Array.from(b.view.field.target), Array.from(original));
  b.key('z', {metaKey:true});
  assert(!b.landscape && !b.count);
  assert.equal(b.view.w, launch().view.w);
});

test('slow frames leave the drawing buffer, stroke and wind unchanged', () => {
  const a=launch({reduced:false});
  a.mouse('down',450,370);
  a.tick(300);
  const {field,wind} = a.view, original=a.canvas.width, height=a.canvas.height;
  a.window.send('resize');
  a.tick(1200,40);
  assert.equal(a.canvas.width,original);
  assert.equal(a.canvas.height,height);
  assert.equal(a.view.field,field);
  assert.equal(a.view.wind,wind);
  a.mouse('up',450,370);
  a.key('s');
  assert.equal(a.saved[0].strokes[0].length,1);
  a.key('4');
  assert.equal(a.canvas.width,original);
});

test('neighbouring grass transfers pressure and gaps do not', () => {
  const a = launch();
  a.tap();
  const w = a.view.wind;
  const p = w.planted.find(i => w.cover[i] > .7 && w.cover[i+1] > .7 && i % w.cols !== w.cols-1);
  assert(p !== undefined);
  w.data[2*p] = .8;
  w.step(1/60);
  assert(w.data[2*p+2] > 0);
  w.data.fill(0);
  w.velocity.fill(0);
  w.cover[p+1] = 0;
  w.data[2*p] = .8;
  w.step(1/60);
  assert.equal(w.data[2*p+2],0);
});

test('narrow phones keep personal sketches at their original scale and fill around them', () => {
  const a = launch();
  a.mouse('down',95,370);
  a.mouse('move',805,370);
  a.mouse('up',805,370);
  a.key('s');
  a.key('4');
  a.canvas.clientWidth = 320;
  a.canvas.clientHeight = 690;
  a.window.send('resize');
  a.tick();
  a.key('2');
  const {field, w} = a.view;
  checkLandscape(a);
  // Outermost roots can lean beyond their patch in a gust.
  for (const p of field.points.slice(0,field.fillFrom)) {
    const x = 6 * Math.abs((p % field.cols) - field.halfX);
    assert(x + 46 < w / 2, 'outer blades need room to move');
  }
});

test('the first 2 opens a saved rectangle edge to edge, with edits replayed after the fill', () => {
  const key = 'gespa.v1.creacions';
  const strokes = [];
  for (let z = -290; z <= 370; z += 44) {
    const row = [];
    for (let x = -400; x <= 400; x += 25) row.push([x,z,.46]);
    strokes.push(row);
  }
  strokes.push([[-200,40,4.4],[210,-130,3.2]]);
  const original = {seed:635141,strokes};
  const album = JSON.stringify([original]);
  const a = launch({store:new Map([[key,album]])});
  a.key('2');
  assert.equal(a.view.field.seed, original.seed);
  checkLandscape(a);
  assert.equal(a.store.get(key), album);
  const before = a.view.field;
  // Detect the old straight step by averaging parallel strips along each
  // edge. A local hill may be steep, but a whole edge must not be.
  const {halfZ,halfX,cols,map} = before;
  const centre = halfZ * cols + halfX;
  const edges = [[-400,1,30],[400,1,30],[-290,cols,40],[370,cols,40]];
  for (const [edge,axis,span] of edges) {
    const start = centre + Math.round(edge/6) * axis;
    let last;
    for (let d = -17; d <= 21; d++) {
      let sum = 0;
      for (let i = -span; i <= span; i++) {
        const p = start + Math.sign(edge)*d*axis + i*(cols/axis);
        assert.equal(map[4*p+1],1);
        sum += map[4*p];
      }
      const mean = sum / (2*span+1);
      if (last !== undefined) assert(Math.abs(mean-last) < 3, 'ledge along edge ' + edge);
      last = mean;
    }
  }
  const sketch = new before.constructor(a.view.w, a.view.h, original.seed);
  for (const row of strokes) for (const p of row) sketch.stamp(...p);
  sketch.step(0,true);
  for (const [x,z] of strokes.at(-1)) {
    const p = centre + Math.round(z/6)*cols + Math.round(x/6);
    assert.equal(map[4*p], sketch.map[4*p], 'preserve the painted summit');
  }
  const ratio = a.view.w;
  a.tap(1,20,30);
  a.tap(3);
  assert.equal(a.saved[0].strokes.length, strokes.length + 1);
  assert.deepEqual(a.saved[1], original);
  const b = launch({store:a.store});
  b.tap(2);
  checkLandscape(b);
  assert.equal(b.view.w,ratio);
  assert.deepEqual(Array.from(b.view.field.target),Array.from(before.target));
  b.key('4');
  assert(!b.landscape && !b.count);
  b.key('z',{metaKey:true});
  checkLandscape(b);
  b.key('z',{metaKey:true});
  checkLandscape(b);
  b.key('4');
  b.tap();
  assert(!b.landscape);
});

test('a tall hill remains in view on rotation to landscape', () => {
  const a = launch();
  a.mouse('down',450,100);
  a.tick(5200);
  a.mouse('up',450,100);
  a.canvas.clientWidth = 844;
  a.canvas.clientHeight = 390;
  a.window.send('resize');
  a.tick();
  const {field, h} = a.view;
  for (const p of field.points) {
    const y = (Math.floor(p / field.cols) - field.halfZ) * 6 * .64 - field.map[4*p] * .768;
    assert(y - 100 > -h / 2, 'leave space for blades above the crest');
  }
});

for (const count of [2,3,4]) {
  test('small drift before ' + count + '-finger tap does not brush', () => {
    const a = launch();
    a.tap(1, 210,200);
    const original = a.profile;
    a.pointer('down',390,350);
    a.tick(20); a.pointer('move',402,350);
    a.tick(30);
    for(let finger=2;finger<=count;finger++) a.pointer('down',390+finger*45,350,finger);
    a.tick(70);
    a.pointer('up',402,350);
    for(let finger=count;finger>=2;finger--) a.pointer('up',390+finger*45,350,finger);
    a.tick(40);
    if (count===2) {
      assert.notEqual(a.profile[0],original[0], 'expected a different creation');
      a.key('ArrowLeft');
      assert.deepEqual(a.profile,original, 'expected the draft to be unmodified');
    } else if (count===3) {
      assert.equal(a.saved.length,1);
      assert.deepEqual(a.profile,original);
    } else {
      assert.equal(a.count,0);
      a.key('z',{metaKey:true});
      assert.deepEqual(a.profile,original);
    }
  });
}

test('short single-touch drag below tap threshold still reaches its endpoint', () => {
  const a = launch();
  a.pointer('down',390,350); a.tick(40);
  a.pointer('move',390,366); a.tick(16);
  a.pointer('up',390,366); a.tick(16);
  a.key('s');
  assert.equal(a.saved[0].strokes[0].length,2);
});

test('a standard continuous drag immediately plants once beyond tap range', () => {
  const a = launch();
  a.pointer('down',390,350); a.tick(20);
  a.pointer('move',445,350); a.tick(20);
  assert(a.count>0);
  a.pointer('up',445,350);
  a.key('s');
  assert.equal(a.saved[0].strokes.length,1);
  assert.equal(a.saved[0].strokes[0].length,3);
});

test('visibility interruption before touch settles must not grow a ghost hill', () => {
  const a = launch();
  a.pointer('down',390,350); a.tick(40);
  a.document.hidden = true; a.document.send('visibilitychange');
  a.tick(500);
  a.document.hidden = false; a.document.send('visibilitychange');
  a.tick(1300);
  assert.equal(a.count,0);
  a.tap(2);
  assert(a.count>0);
});

test('visibility interruption during a chord must release all contacts', () => {
  const a = launch();
  a.tap(1);
  a.pointer('down',390,350); a.pointer('down',450,350,2); a.tick(40);
  a.document.hidden = true; a.document.send('visibilitychange');
  a.tick(500);
  a.document.hidden = false; a.document.send('visibilitychange');
  a.tick(30);
  a.key('s');
  assert.equal(a.saved.length,1);
});
