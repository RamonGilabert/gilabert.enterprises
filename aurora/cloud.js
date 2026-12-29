import {hardware, software} from './paint.js?v=5018eed6419b';
import {at, clamp} from './forecast.js?v=d46672df822f';
import {projection} from './view.js?v=045ae74c7b15';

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
      drift: .0015 + rand() ** 3 * .029,
      light: (.13 + .86 * rand() ** 3 + .9 * flare) * (edge ? 1.8 : 1),
      radius: flare > .80 ? 1.08 + flare * 1.44 : 1,
      // Pin the coast and a scattering of inland lights to the surface.
      edge, ground: edge || points.length % 4 === 0,
      wave: 28*y + .73*Math.sin(26*x + 11*y) + .35*Math.sin(47*x - 19*y)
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

export function particles(map, output, w, h, t, rise, {padX = 0, padY = 0, camera, sweep} = {}) {
  const {scale, dx, dy, depth, lift, base, zoom} = projection(w, h, camera);
  const size = Math.sqrt(zoom);
  const light = 1.22 * clamp(base / 1120, .14, 2) ** 1.52 * size;
  const energy = sweep ? Math.abs(sweep.flow) : 0;
  const direction = sweep && Math.sign(sweep.flow);
  const centerX = camera?.x || 0, centerY = camera?.y || 0;
  let i = 0;
  for (const p of map.points) {
    // At higher magnification, skip whole columns before computing any folds.
    const px = padX + dx + scale * p.x;
    const y = dy + depth * p.y;
    if (px < -6 || px >= w+2*padX+6 || y < -padY-6) continue;
    // Neighbouring lights brighten together, each on its own vertical path.
    const flow = sin(10*p.x - 6*p.y + t*.14);
    const wave = p.wave + 2.4*flow + .75*sin(17*p.x + 9*p.y - t*.23) + t*.15;
    const arc = .5 + .5*sin(wave);
    const ridge = arc * arc * arc;
    const orbit = p.phase + t*(.32 + p.seed*.35);
    const age = p.seed + t*p.speed;
    const life = age - Math.floor(age);
    const envelope = Math.min(1, life*16, (1-life)*7);
    const f = life * (.72 + .28*life);
    const glow = p.glow * rise;
    const strength = p.ground ? 0 : glow;
    // Compress only very tall plumes as they approach the upper margin.
    const z = p.ground ? 0 : p.lift * rise * (.85 + .30*ridge + p.drift*sin(orbit));
    const reach = lift * z;
    const ratio = reach / Math.max(h * .2, y - h*.04);
    const height = f * reach / Math.sqrt(Math.sqrt(1 + ratio*ratio*ratio*ratio));
    let py = padY + y - height;

    // Keep the crest in the visible region, even over a single fjord.
    // Transient light never enters the forecast grid.
    let flash = 0;
    if (energy) {
      const east = (p.x-centerX)*zoom, south = (p.y-centerY)*zoom;
      const axis = sweep.vertical ? -1.32*south + .12*east : east + .21*south;
      const bend = .047*sin(12*p.y + 9*p.x + t*.25) + .014*arc + .018*(p.seed-.5);
      const d = direction * (.5 + axis - sweep.position + bend);
      const u = d / (d > 0 ? .1 : .12 + .16*energy);
      if (u*u < 1) {
        const band = energy * (1-u*u) * (1-u*u);
        const fold = sin(50*d + 1.4 + .67*arc);
        const push = base * band * strength * (.012 + .045*p.seed*p.seed);
        py -= push * (1 + fold);
        const crest = .5 + .5*fold;
        flash = band * (.21 + 2.75*crest*crest*crest) * (.42 + .58*arc);
      }
    }

    if (py > h+2*padY+6) continue;
    const sparkle = .84 + .33*sin(orbit*2.2 + flow);
    // Keep fine grains sharp at scale. Only the brighter flecks grow in size.
    const grain = p.radius === 1 && p.light < .74;
    const k = light * p.light * envelope * sparkle * (grain ? size : 1);
    const tint = clamp(strength * (2.1 + .6*life));
    const haze = k * (p.edge ? 1.45 + .40*ridge : (.37 + .95*ridge) * (1 - .93*tint));
    let emission = 0;
    if (strength) {
      const layer = p.y - height/depth;
      const fold = 2.25*sin(11*p.x + t*.19 + layer*3.1) + .88*sin(22*p.x + t*.24 + .87)
        + .39*sin(39*p.x - 3*p.y - t*.32);
      const veil = .5 + .5*sin(22*layer + fold + 1.66 + .22*flow);
      const thread = veil*veil*veil*veil;
      const band = thread*thread*thread;
      emission = k * strength * map.exposure * (.80 + 2.6*thread + 18*band*band);
    }
    // Let silver develop into emerald through the lift, cooling at the tips.
    const tip = clamp((life-.67)*3);
    const wash = p.edge ? .3*glow : glow;
    output[i++] = px;
    output[i++] = py;
    output[i++] = haze*(139-120*wash) + emission*(195 - tint*(174 - 39*tip)) + k*flash*113;
    output[i++] = haze*(163+230*wash) + emission*350 + k*flash*271;
    output[i++] = haze*(172+18*wash) + emission*(249 - tint*(78 - 47*tip)) + k*flash*191;
    output[i++] = grain ? 1 : p.radius * size;
  }
  return i;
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

  function draw(t, rise, sweep, camera) {
    const length = particles(map, output, viewWidth, viewHeight, t, rise, {
      camera, sweep, padX: (w - viewWidth) / 2, padY: (h - viewHeight) / 2
    });
    const visible = output.subarray(0, length + 6*grains.length);
    drift(grains, visible, w, h, dpr, t);
    paint.draw(visible);
  }
  return {draw, resize};
}
