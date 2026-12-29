import {hardware, software} from './paint.js?v=9caceaa405fc';
import {at, clamp} from './forecast.js?v=d46672df822f';

function randomStream(seed) {
  return () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    return (seed >>> 0) / 4294967296;
  };
}

// A second, far quieter population drifts across the entire sky. The same
// seeds survive a resize. Nearer grains are larger and move a little faster.
export function sky(width, height) {
  const rand = randomStream(564);
  const count = clamp(Math.round(width * height / 146), 1100, 12000);
  return Array.from({length: count}, () => {
    const depth = rand() ** 4;
    return {
      x: rand(), y: rand(), phase: rand() * 6.28,
      speed: .0015 + .007 * depth + .001 * rand(),
      radius: .46 + .61 * rand() + depth * 2.25,
      power: (.105 + .51 * rand() ** 4) / (1 + depth * 1.4)
    };
  });
}

export function drift(grains, output, w, h, dpr, t) {
  let i = output.length - 6 * grains.length;
  for (const p of grains) {
    const age = p.y + p.speed*t;
    const y = (age - Math.floor(age)) * 1.04 - .02;
    const wave = sin(y*7 + p.x*5 + t*.052);
    const fold = sin(16*p.x + y*4 + 2.1*wave - .047*t);
    const x = p.x + .048*fold + .017*sin(p.phase + t*.12);
    const pulse = .76 + .24*sin(p.phase + t*.4);
    const k = p.power * pulse * (.96 + .21*wave);
    output[i++] = (x*1.1 - .05)*w;
    output[i++] = (1-y)*h;
    output[i++] = 198*k;
    output[i++] = 221*k;
    output[i++] = 226*k;
    output[i++] = Math.max(1, p.radius*dpr);
  }
}

// Use only the land mask. Elevation comes from the forecast.
export async function landscape() {
  const map = new Image();
  map.src = './iceland.png?v=481cb03c02eb';
  await map.decode();
  const surface = document.createElement('canvas');
  const w = surface.width = map.naturalWidth, h = surface.height = map.naturalHeight;
  const ctx = surface.getContext('2d');
  ctx.drawImage(map, 0, 0);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const land = new Uint8Array(w * h);
  for (let i = 0; i < land.length; i++) land[i] = rgba[i * 4];

  const rand = randomStream(5639);
  const points = [];
  for (let i = w; i < land.length - w; i++) {
    if (!land[i]) continue;
    const edge = !(land[i-1] && land[i+1] && land[i-w] && land[i+w]);
    if (rand() > (edge ? .70 : .128)) continue;
    const lon = -24.8 + (i % w + rand()) / w * 11.6;
    const lat = 66.7 - (Math.floor(i / w) + rand()) / h * 3.6;
    const x = (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68;
    const y = (64.94 - lat) / 4.68;
    const flare = rand() ** 8;
    points.push({
      x, y, lon, lat, chance: 0, lift: 0, glow: 0,
      phase: rand() * 6.28, seed: rand(), speed: .013 + .014 * rand(),
      drift: (.0015 + rand() ** 3 * .029) * (edge ? .225 : 1),
      light: (.13 + .86 * rand() ** 3 + .9 * flare) * (edge ? 1.8 : 1),
      radius: flare > .80 ? 1.08 + flare * 1.44 : 1,
      edge,
      wave: 30*y + .92*Math.sin(26*x + 11*y) + .42*Math.sin(47*x - 19*y)
    });
  }
  return {points};
}

// Tabulate chance^.68 against its square root, which also drives the glow.
// The denser samples near zero keep dim regions smooth while scrubbing.
const heights = Float32Array.from({length: 4097}, (_, i) => (i / 4096) ** 1.36);
export function update(map, values) {
  let total = 0;
  for (const p of map.points) {
    p.chance = at(values, p.lon, p.lat);
    p.glow = Math.sqrt(p.chance);
    const u = p.glow * 4096;
    const i = Math.min(4095, Math.floor(u));
    p.lift = heights[i] + (u - i) * (heights[i+1] - heights[i]);
    total += p.chance;
  }
  map.exposure = 1 / (1 + Math.max(0, total / map.points.length - .15) * .9);
}

// A single vertical gesture changes the elevation of the view. Keep the
// east-west axis fixed and share the ground projection with the location pin.
function projection(width, height, tilt) {
  const scale = Math.min(width * (width < height ? .93 : .8), height * 1.12);
  const elevation = Math.asin(.72) - tilt * (tilt < 0 ? .29 : .48);
  const travel = .25 * height - scale * (tilt < 0 ? .14 : .06);
  const dy = height * .428 + scale * .066 + tilt * travel;
  return {scale, dx: width * .5, dy, depth: scale * Math.sin(elevation), lift: scale * Math.cos(elevation)};
}

export function project(p, frame, tilt = 0) {
  const {scale, dx, dy, depth} = projection(frame.clientWidth, frame.clientHeight, tilt);
  return [dx + p.x * scale, dy + p.y * depth];
}

export function pick(map, frame, x, y, tilt = 0) {
  const m = projection(frame.clientWidth, frame.clientHeight, tilt);
  let nearest, distance = 22 * 22;
  for (const p of map.points) {
    const dx = m.dx + p.x * m.scale - x;
    const dy = m.dy + p.y * m.depth - y;
    const d = dx * dx + dy * dy;
    if (d < distance) {
      nearest = p;
      distance = d;
    }
  }
  return nearest;
}

// Interpolate a single sine cycle. The drift field samples it many times per
// particle, including on phones using the software renderer.
const cycle = Float32Array.from({length: 4097}, (_, i) => Math.sin(i * Math.PI / 2048));
function sin(angle) {
  const u = angle * (2048 / Math.PI);
  const whole = Math.floor(u);
  const i = whole & 4095;
  return cycle[i] + (cycle[i+1] - cycle[i]) * (u - whole);
}

// A quick swipe leaves a short wake. Cap the speed so even a jump across
// two days is visible, and let the light subside when the pointer rests.
export function advanceSweep(state, target, dt) {
  const gap = target - state.position;
  const step = clamp(gap * (1 - Math.exp(-16 * dt)), -3 * dt, 3 * dt);
  const drive = Math.sign(step) * Math.min(1, Math.sqrt(1.7 * Math.abs(step) / Math.max(dt, .001)));
  const rate = Math.abs(drive) > Math.abs(state.flow) ? 28 : 12;
  const flow = state.flow + (drive - state.flow) * (1 - Math.exp(-rate * dt));
  if (Math.abs(gap) < .0001 && Math.abs(flow) < .01) return;
  return {position: state.position + step, flow, vertical: state.vertical};
}

export function particles(map, output, w, h, t, rise, {tilt = 0, padX = 0, padY = 0, sweep} = {}) {
  const {scale, dx, dy, depth, lift} = projection(w, h, tilt);
  const light = clamp(scale / 1120, .14, 2) ** 1.52;
  const energy = sweep ? Math.abs(sweep.flow) : 0;
  const direction = sweep && Math.sign(sweep.flow);
  let i = 0;
  for (const p of map.points) {
    // A slow curl shared by neighbours and a separate orbit for each point.
    const flow = sin(10*p.x - 6*p.y + t*.14);
    const wave = p.wave + 2.4*flow + .75*sin(17*p.x + 9*p.y - t*.23) + t*.15;
    const arc = .5 + .5*sin(wave);
    const ridge = arc * arc * arc;
    const orbit = p.phase + t*(.32 + p.seed*.35);
    const age = p.seed + t*p.speed;
    const life = age - Math.floor(age);
    const envelope = Math.min(1, life*16, (1-life)*7);
    const f = life * (.46 + .54*life);
    const y = dy + depth * p.y;
    const drift = p.drift * (.6 + .4*sin(orbit + p.wave));
    const strength = (p.edge ? .14 : 1) * p.glow * rise;
    // Compress only very tall plumes as they approach the upper margin.
    const z = p.lift * rise * (p.edge ? .009 : .85 + .30*ridge);
    const reach = lift * z;
    const ratio = reach / (y - h*.035);
    const height = f * reach / Math.sqrt(Math.sqrt(1 + ratio*ratio*ratio*ratio));
    const sway = .21 * sin(7*p.x + 6*p.y + t*.14 + f*2.9);
    const cloud = wave - 40*height/scale;
    const curl = .019 * sin(cloud) + .008*sin(1.8*cloud - 12*p.x + t*.22);
    // Bound the curl so a higher forecast always moves a particle upward
    // when comparing two hours at the same instant in the animation.
    const wind = p.edge ? .016 : .6 + .14*sin(orbit);
    let px = padX + dx + scale * (p.x + drift * sin(orbit) + wind*.012*flow) + height * sway;
    let py = padY + y - height + scale * (drift * sin(orbit*1.17 + p.wave) + curl*wind);

    // Let a curved silver crest roll through the existing folds. The shore
    // stays in place and the transient light never enters the forecast grid.
    let flash = 0;
    if (energy) {
      const axis = sweep.vertical ? -1.32*p.y + .12*p.x : p.x + .21*p.y;
      const bend = .047*sin(12*p.y + 9*p.x + t*.25) + .014*arc + .018*(p.seed-.5);
      const d = direction * (.5 + axis - sweep.position + bend);
      const u = d / (d > 0 ? .1 : .12 + .16*energy);
      if (u*u < 1) {
        const band = energy * (1-u*u) * (1-u*u);
        const fold = sin(50*d + 1.4 + .67*arc);
        const push = scale * band * (p.edge ? 0 : .008 + .03*p.seed*p.seed);
        if (sweep.vertical) py -= direction * push * fold;
        else px += direction * push * fold;
        py -= push * (.95 + fold);
        const crest = .5 + .5*fold;
        flash = band * (.21 + 2.75*crest*crest*crest) * (.42 + .58*arc);
      }
    }

    const sparkle = .84 + .33*sin(orbit*2.2 + flow);
    const k = light * p.light * envelope * sparkle;
    const haze = k * (p.edge ? 1.3 + .35*ridge : (.51 + 1.18*ridge) * (1 - .93*strength));
    const veil = .5 + .5*sin(cloud - 1 + .45*sin(8*p.x - 9*p.y + t*.24));
    const emission = k * strength * map.exposure * (.85 + 5.6*veil*veil*veil*veil*veil);
    // Cool silver in the unlit regions and a faint mint cast as the light rises.
    const tip = clamp((life-.57)*3.46);
    output[i++] = px;
    output[i++] = py;
    output[i++] = haze*135 + emission*(170 + 65*tip) + k*flash*198;
    output[i++] = haze*155 + emission*(301 - 63*tip) + k*flash*221;
    output[i++] = haze*171 + emission*(255 + 14*tip) + k*flash*226;
    output[i++] = p.radius;
  }
}

export function renderer(canvas, map, redraw) {
  let layer = document.createElement('canvas');
  let paint, w, h, viewWidth, viewHeight, dpr, grains, output;
  function fallback() {
    if (layer === canvas) return;
    layer.remove();
    layer = canvas;
    paint = software(canvas);
    output = null;
    resize();
    redraw();
  }
  try {
    // Keep the last frame visible when scrubbing stops. Without a retained
    // buffer WebKit can present the previous hour until another frame arrives.
    const gl = layer.getContext('webgl2', {
      alpha: false, antialias: false, depth: false,
      preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: true
    });
    // Emulated WebGL can be considerably slower than drawing the grains
    // directly, even when the browser accepts failIfMajorPerformanceCaveat.
    const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const emulated = info && /swiftshader|llvmpipe|software rasterizer/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    if (gl && !emulated) {
      paint = hardware(gl);
      layer.addEventListener('webglcontextlost', fallback, {once:true});
      layer.setAttribute('aria-hidden', 'true');
      canvas.before(layer);
    }
  } catch { /* Continue with the same cloud in Canvas 2D. */ }
  if (!paint) {
    layer = canvas;
    paint = software(canvas);
  }

  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    dpr = Math.min(2.6, Math.max(1.35, devicePixelRatio), Math.sqrt(2300000 / (width * height)));
    w = Math.max(1, Math.round(width * dpr));
    h = Math.max(1, Math.round(height * dpr));
    // The sky extends under phone toolbars. Frame the land in the visible area.
    viewWidth = canvas.parentElement.clientWidth * w / width;
    viewHeight = canvas.parentElement.clientHeight * h / height;
    // Reassigning an unchanged drawing buffer can clear WebKit's GL surface.
    if (output && layer.width === w && layer.height === h) return;
    layer.width = w;
    layer.height = h;
    grains = sky(width, height);
    output = new Float32Array(6 * (map.points.length + grains.length));
    try { paint.resize(w, h); }
    catch (error) {
      if (layer === canvas) throw error;
      fallback();
    }
  }

  function draw(t, rise, tilt, sweep) {
    particles(map, output, viewWidth, viewHeight, t, rise, {
      tilt, sweep, padX: (w - viewWidth) / 2, padY: (h - viewHeight) / 2
    });
    drift(grains, output, w, h, dpr, t);
    paint.draw(output);
  }
  return {draw, resize};
}
