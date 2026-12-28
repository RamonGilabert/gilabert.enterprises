import {hardware, software} from './paint.js';
import {at, clamp} from './forecast.js';

function randomStream(seed) {
  return () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    return (seed >>> 0) / 4294967296;
  };
}

export function stars(canvas) {
  const rand = randomStream(564);
  const ctx = canvas.getContext('2d');
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const scale = Math.min(2, devicePixelRatio, Math.sqrt(4200000 / (w*h)));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  ctx.scale(scale, scale);
  for (let i = 0; i < w * h / 470; i++) {
    const x = rand() * w, y = rand() * h, power = rand() ** 5;
    const r = .22 + .59 * rand() + power * .35;
    ctx.fillStyle = 'rgba(190,216,255,' + (.075 + .55 * power) + ')';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

// The raster stores sea as 0 and land as 1 + elevation in units of 8 m.
export async function landscape() {
  const map = new Image();
  map.src = './iceland.png';
  await map.decode();
  const surface = document.createElement('canvas');
  const w = surface.width = map.naturalWidth, h = surface.height = map.naturalHeight;
  const ctx = surface.getContext('2d');
  ctx.drawImage(map, 0, 0);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const land = new Uint8Array(w * h);
  for (let i = 0; i < land.length; i++) land[i] = rgba[i * 4];

  const rand = randomStream(5639);
  const coast = [], inland = [], columns = [];
  for (let i = w; i < land.length - w; i++) {
    if (!land[i]) continue;
    const edge = !(land[i-1] && land[i+1] && land[i-w] && land[i+w]);
    if (!edge && rand() > .17) continue;
    const lon = -24.8 + (i % w + rand() - .5) / (w-1) * 11.6;
    const lat = 66.7 - (Math.floor(i / w) + rand() - .5) / (h-1) * 3.6;
    const x = (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68;
    const y = (64.94 - lat) / 4.68;
    const e = (land[i]-1) / 255;
    const slope = (land[i+2] - land[i-2] + land[i+2*w] - land[i-2*w]) / 55;
    const light = edge ? .4 + .95 * rand() :
      (.15 + rand() ** 3 * 1.15) * (.66 + e * 1.45) * clamp(1 + slope * .38, .32, 1.65);
    const p = {x, y, lon, lat, e, light, z: e * .065, chance: 0, peak: 0, phase: rand() * 6.28};
    (edge ? coast : inland).push(p);
    if (!edge && rand() < .14) columns.push(p);
  }
  return {coast, inland, columns};
}

// Keep a single vertical scale across the scrubber, including strong storms.
// Refit only when the camera or forecast changes, never between time samples.
export function bounds(map, samples) {
  for (const p of map.columns) {
    let high = 0;
    for (const grid of samples) high = Math.max(high, at(grid, p.lon, p.lat));
    p.peak = high ** .68;
  }
  map.samples = samples;
}

export function update(map, values) {
  let total = 0;
  for (const p of map.columns) {
    p.chance = at(values, p.lon, p.lat);
    total += p.chance;
  }
  // Soften the accumulated light of overlapping strands on very clear nights.
  map.exposure = 1 / (1 + Math.max(0, total / map.columns.length - .13) * 1.65);
}

// Orthographic projection with a fixed centre. The two rows of the rotation
// matrix are also used for picking a geographic sample under the pointer.
function projection(width, height, view) {
  const {tilt, yaw, zoom} = view;
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const depth = Math.hypot(.36 * Math.cos(yaw), .56 * Math.sin(yaw));
  const overhead = .12 * s;
  const scale = Math.min(width * (width < height ? .92 : .78),
    height * Math.min(1.18, .38 / (depth * c + overhead))) * zoom;
  const a = scale * Math.cos(yaw), b = scale * Math.sin(yaw);
  const dz = -s * scale;
  const dx = width * .50, dy = height * .433 + scale * overhead;
  return {scale, a, b, c, dz, dx, dy};
}

export function project(p, view, canvas) {
  const m = projection(canvas.clientWidth, canvas.clientHeight, view);
  return [m.dx + p.x * m.a - p.y * m.b,
    m.dy + (p.x * m.b + p.y * m.a) * m.c + p.z * m.dz];
}

export function pick(map, view, canvas, x, y) {
  const m = projection(canvas.clientWidth, canvas.clientHeight, view);
  let nearest, distance = 25 * 25;
  for (const p of map.inland) {
    const dx = m.dx + p.x * m.a - p.y * m.b - x;
    const dy = m.dy + (p.x * m.b + p.y * m.a) * m.c + p.z * m.dz - y;
    const d = dx * dx + dy * dy;
    if (d < distance) {
      nearest = p;
      distance = d;
    }
  }
  return nearest;
}

export function renderer(canvas, map, redraw) {
  const ground = new Float32Array(5 * (map.inland.length + map.coast.length));
  const columns = new Float32Array(6 * map.columns.length);
  let layer = document.createElement('canvas');
  let paint, last, samples, lift, w, h;

  function fallback() {
    if (layer === canvas) return;
    layer.remove();
    layer = canvas;
    paint = software(canvas);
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
    last = null;
    const {clientWidth: width, clientHeight: height} = canvas;
    const dpr = Math.min(2.6, Math.max(1.35, devicePixelRatio), Math.sqrt(2300000 / (width * height)));
    w = layer.width = Math.max(1, Math.round(width * dpr));
    h = layer.height = Math.max(1, Math.round(height * dpr));
    try { paint.resize(w, h); }
    catch (error) {
      if (layer === canvas) throw error;
      fallback();
    }
  }

  function drawLand({a, b, c, dz, dx, dy}, light) {
    let i = 0;
    for (const p of map.inland) {
      const x = dx + p.x * a - p.y * b;
      const y = dy + (p.x * b + p.y * a) * c + p.z * dz;
      const k = light * p.light * .85;
      ground[i++] = x;
      ground[i++] = y;
      ground[i++] = k * (118 + p.e * 80);
      ground[i++] = k * (162 + p.e * 80);
      ground[i++] = k * 260;
    }
    for (const p of map.coast) {
      const x = dx + p.x * a - p.y * b;
      const y = dy + (p.x * b + p.y * a) * c + p.z * dz;
      const k = light * p.light;
      ground[i++] = x;
      ground[i++] = y;
      ground[i++] = 116*k;
      ground[i++] = 213*k;
      ground[i++] = 288*k;
    }
  }

  function draw(view, t, rise) {
    const m = projection(w, h, view);
    const {scale, a, b, c, dz, dx, dy} = m;
    const light = clamp(scale / 1120, .145, 2) ** 1.55 * clamp(c / .7, .55, 1.1);
    const changed = !last || a !== last.a || b !== last.b || c !== last.c;
    if (changed) drawLand(m, light);
    if (changed || map.samples !== samples) {
      samples = map.samples;
      lift = .81;
      for (const p of map.columns) {
        const top = dy + (p.x * b + p.y * a) * c + p.z * dz;
        const room = top - h * .04 + h * .393 * (view.zoom - 1);
        if (p.peak && dz < 0) lift = Math.min(lift, room / (-dz * p.peak));
      }
    }
    last = m;
    let i = 0;
    for (const p of map.columns) {
      const chance = p.chance * rise;
      if (chance < .006) continue;
      const x = dx + p.x * a - p.y * b, y = dy + (p.x * b + p.y * a) * c + p.z * dz;
      const wave = 33*p.y + 2.45*Math.sin(p.x*11 + t*.23) +
        1.15*Math.sin(p.x*24 - p.y*7 + t*.25) + .36*Math.sin(52*p.x + 21*p.y + t*.17);
      const arc = .5 + .5*Math.sin(wave+t*.19);
      const square = arc * arc, fourth = square * square;
      const ribbon = fourth * fourth * arc;
      const height = chance ** .68 * lift * (.89 + .11 * arc);
      const intensity = light * map.exposure * Math.sqrt(chance) * (.068 + .932*ribbon);
      const power = .82 + .28*Math.sin(t*.62 + p.phase*4);
      const wind = scale * .064 * (.62+Math.sin(wave*.24 + t*.2));
      columns[i++] = x;
      columns[i++] = y;
      columns[i++] = height * wind;
      columns[i++] = height * dz;
      columns[i++] = intensity * power;
      columns[i++] = p.phase * 81 | 0;
    }
    paint.draw(ground, changed, columns, i);
  }
  return {draw, resize};
}
