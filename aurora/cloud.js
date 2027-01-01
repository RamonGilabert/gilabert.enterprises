import {hardware, software} from './paint.js?v=dfa7a564e725';
import {at, clamp, levels} from './forecast.js?v=a7fa1c914fba';
import {projection} from './view.js?v=668cef783be0';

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
      x: rand(), y: rand(), phase: rand() * 6.28, depth,
      speed: .0015 + .007 * depth + .001 * rand(),
      radius: .18 + .25 * rand() + depth * .4,
      power: (.22 + .92 * rand() ** 4) / (1 + depth * .18)
    };
  });
}

export function drift(grains, output, w, h, dpr, t, transform = projection(w, h), padY = 0, start = 0) {
  const {zoom, dx, ox, skyOrigin, skyTilt, skyShift} = transform;
  const pivotY = skyOrigin + padY;
  let i = start, tail = start + 6 * grains.length;
  function neighbour(x, y) {
    output[tail++] = x;
    output[tail++] = y;
    output[tail++] = output[i-4];
    output[tail++] = output[i-3];
    output[tail++] = output[i-2];
    output[tail++] = output[i-1];
  }
  for (const p of grains) {
    const age = p.y + p.speed*t;
    const progress = age - Math.floor(age);
    // Close the drift cycle so a grain crossing a wrap stays on its path,
    // including when a tilt has moved that boundary into the visible sky.
    const phase = progress * Math.PI * 2;
    const wave = sin(phase + p.x*5 + t*.052);
    const fold = sin(16*p.x + phase + 2.1*wave - .047*t);
    const x = p.x + .048*fold + .017*sin(p.phase + t*.12);
    const pulse = .76 + .24*sin(p.phase + t*.4);
    const k = p.power * pulse * (.96 + .21*wave);
    // Share the map's zoom origin. Nearby flecks respond more strongly
    // than the distant field, with no change of seed during a gesture.
    const parallax = .29 + .54*p.depth;
    const magnification = 1 + (zoom-1)*parallax;
    const spanX = 1.1*w*magnification, spanY = 1.04*h*magnification;
    // Wrap in sky coordinates, before projection, so a point crossing the
    // boundary lines up with its neighbour even when both are on screen.
    const u = x + (dx-ox)*parallax/spanX;
    const v = progress - (skyTilt*magnification + skyShift)*parallax/spanY;
    const px = w*.5 + (u - Math.floor(u) - .5)*spanX;
    const py = pivotY + (h*.5 - pivotY)*magnification + (.5 - (v - Math.floor(v)))*spanY;
    output[i++] = px;
    output[i++] = py;
    output[i++] = 198*k;
    output[i++] = 221*k;
    output[i++] = 226*k;
    output[i++] = Math.max(.94, .5 + p.radius*dpr*Math.sqrt(magnification));

    // When the field contracts, its neighbouring edges enter the frame.
    // Wrap each depth separately so the wider view has no common seam.
    if (zoom < 1) {
      const nx = px + (px < w*.5 ? spanX : -spanX);
      const ny = py + (py < h*.5 ? spanY : -spanY);
      const across = nx >= -3 && nx <= w+3;
      const along = ny >= -3 && ny <= h+3;
      if (across) neighbour(nx, py);
      if (along) neighbour(px, ny);
      if (across && along) neighbour(nx, ny);
    }
  }
  return tail;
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
  // A sparse scattering around the coast connects the sharp land mask to
  // the distant sky. Reuse the same anchors and phases throughout a gesture.
  const mist = points.filter(p => p.edge && p.seed < .42);
  return {points, mist};
}

export function update(map, values) {
  let total = 0;
  for (const p of map.points) {
    const chance = p.chance = at(values, p.lon, p.lat);
    // Keep weak forecasts close to silver. Let the full green curtain form
    // gradually across the same moderate range used by the pin.
    const t = clamp((chance - levels.moderate) / (levels.high - levels.moderate));
    const faint = chance * chance;
    p.glow = faint + t*t*(3 - 2*t) * (Math.sqrt(chance) - faint);
    p.lift = .35 * chance + .65 * p.glow;
    total += chance;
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

export function particles(map, output, w, h, t, rise, options = {}) {
  const {padX = 0, padY = 0, transform = projection(w, h, options.camera), sweep, sources} = options;
  const {scale, dx, dy, depth, lift, base, zoom, oy, vertical, centerX, centerY, referenceDepth} = transform;
  // More lights share one pixel as the coast becomes a thin line.
  const groundExposure = Math.min(1, .035 + .965*depth/referenceDepth);
  const size = Math.sqrt(zoom);
  const light = 1.22 * clamp(base / 1120, .14, 2) ** 1.52 * size;
  const energy = sweep ? Math.abs(sweep.flow) : 0;
  const direction = sweep && Math.sign(sweep.flow);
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
    // Build the aurora in island coordinates before tilting the volume.
    // The folds stay attached to their geographic sources at every angle.
    const z = p.ground ? 0 : p.lift * rise * (.85 + .30*ridge + p.drift*sin(orbit));
    const reach = lift * z;
    const refY = oy + (p.y-centerY)*referenceDepth;
    const ratio = reach / Math.max(h * .2, refY - h*.04);
    const column = reach / Math.sqrt(Math.sqrt(1 + ratio*ratio*ratio*ratio));
    // At low angles a tall fold can extend well past the top of the sky.
    // Fit its full height so particles don't bunch up at the top.
    const room = Math.max(.18*h, y - .04*h);
    const excess = column*vertical - .7*room;
    const riseY = excess > 0 ? .7*room + excess / (1 + excess / (.3*room)) : column*vertical;
    let py = padY + y - f*riseY;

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
        py -= push * (1 + fold) * vertical;
        const crest = .5 + .5*fold;
        flash = band * (.21 + 2.75*crest*crest*crest) * (.42 + .58*arc) * (.25 + .75*groundExposure);
      }
    }

    if (py < -6 || py > h+2*padY+6) continue;
    const sparkle = .84 + .33*sin(orbit*2.2 + flow);
    // Keep fine grains sharp at scale. Only the brighter flecks grow in size.
    const grain = p.radius === 1 && p.light < .74;
    const k = light * p.light * envelope * sparkle * (grain ? size : 1);
    const tint = clamp(strength * (2.1 + .6*life));
    const haze = k * groundExposure * (p.edge ? 1.45 + .40*ridge : (.37 + .95*ridge) * (1 - .93*tint));
    let emission = 0;
    if (strength) {
      const layer = p.y - f*column/referenceDepth;
      const fold = 2.25*sin(11*p.x + t*.19 + layer*3.1) + .88*sin(22*p.x + t*.24 + .87)
        + .39*sin(39*p.x - 3*p.y - t*.32);
      const veil = .5 + .5*sin(22*layer + fold + 1.66 + .22*flow);
      const thread = veil*veil*veil*veil;
      const band = thread*thread*thread;
      emission = k * strength * map.exposure * (.80 + 2.6*thread + 18*band*band*clamp(1.8*strength));
    }
    // Let silver develop into emerald through the lift, cooling at the tips.
    const tip = clamp((life-.67)*3);
    const wash = p.edge ? .3*glow : glow;
    if (sources) sources[i / 6] = p;
    output[i++] = px;
    output[i++] = py;
    output[i++] = haze*(139-120*wash) + emission*(195 - tint*(174 - 39*tip)) + k*flash*(188 - 75*tint);
    output[i++] = haze*(163+230*wash) + emission*350 + k*flash*(216 + 55*tint);
    output[i++] = haze*(172+18*wash) + emission*(249 - tint*(78 - 47*tip)) + k*flash*(226 - 35*tint);
    output[i++] = grain ? 1 : p.radius * size;
  }
  // Only visible land particles have a geographic source. Stop before the
  // coastal mist and the sky, even if the previous frame showed more land.
  if (sources) sources.length = i / 6;
  // These grains move with the fjords, but float a little with the sky.
  // Keep them diffuse and outside the set used for forecast sampling.
  for (const p of map.mist || []) {
    const spread = base * size * (.007 + .82*p.seed*p.seed);
    const angle = p.phase + t*p.speed;
    const x = padX + dx + p.x*scale + spread*sin(angle);
    const y = padY + dy + p.y*depth + spread*sin(angle+1.57) + transform.skyTilt*p.seed;
    if (x < -6 || x >= w+2*padX+6 || y < -6 || y >= h+2*padY+6) continue;
    const glow = rise * p.glow;
    const k = (.87 - 1.1*p.seed) * (.72 + .28*sin(p.wave + t*.4)) * Math.min(1, light);
    output[i++] = x;
    output[i++] = y;
    output[i++] = k*(136 - 85*glow);
    output[i++] = k*(161 + 70*glow);
    output[i++] = k*(176 + 8*glow);
    output[i++] = (1 + p.drift*32) * Math.sqrt(size);
  }
  return i;
}

// Pick the light in the last drawn frame, including its animation and tilt.
// Farther grains must be brighter to win. A silver coast or empty sky never
// redirects a tap to an unrelated location.
export function pickLight(sources, output, x, y, radius) {
  let source, best = 0;
  for (let j = 0; j < sources.length; j++) {
    const i = j * 6;
    const dx = output[i] - x, dy = output[i+1] - y;
    const d2 = dx*dx + dy*dy;
    if (d2 >= radius*radius) continue;
    const p = sources[j];
    if (p.ground || p.chance < levels.moderate) continue;
    const green = output[i+3] - Math.max(output[i+2], output[i+4]);
    if (green < 12) continue;
    const score = (1 - d2 / (radius*radius)) * green / (green + 60);
    if (score > best) {
      best = score;
      source = p;
    }
  }
  return source;
}

export function renderer(canvas, map, redraw) {
  let layer = document.createElement('canvas');
  let paint, w, h, viewWidth, viewHeight, dpr, grains, output;
  const sources = [];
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
    sources.length = 0;
    layer.width = w;
    layer.height = h;
    grains = sky(width, height);
    // At 0.5× up to two periods per axis can be visible. Allocate once per resize.
    output = new Float32Array(6 * (map.points.length + map.mist.length + 4*grains.length));
    try { paint.resize(w, h); }
    catch (error) {
      if (layer === canvas) throw error;
      fallback();
    }
  }

  function draw(t, rise, sweep, camera) {
    const padX = (w - viewWidth) / 2, padY = (h - viewHeight) / 2;
    const transform = projection(viewWidth, viewHeight, camera);
    const length = particles(map, output, viewWidth, viewHeight, t, rise, {
      transform, sweep, padX, padY, sources
    });
    const end = drift(grains, output, w, h, dpr, t, transform, padY, length);
    paint.draw(output.subarray(0, end), transform.vertical, length);
  }
  function lightAt(x, y) {
    const sx = viewWidth / canvas.parentElement.clientWidth, sy = viewHeight / canvas.parentElement.clientHeight;
    return pickLight(sources, output, x*sx + (w-viewWidth)/2, y*sy + (h-viewHeight)/2, 8*sx);
  }
  return {draw, resize, lightAt};
}
