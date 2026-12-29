import {clamp} from './forecast.js?v=a7fa1c914fba';

// Coordinates are fractions of Iceland's width. Keep the same ground transform
// for the coast, the rising lights, pointer hits and the location marker.
const overhead = Math.PI / 2;
const initialSlope = .655;
const profileSlope = .4;
const latitudeLimit = .31;
export const overview = Object.freeze({zoom: 1, x: 0, y: 0, pitch: Math.asin(initialSlope), offsetY: 0, skyY: 0});
export const maxZoom = 4;
const initialLift = Math.cos(overview.pitch);

export function tilt(camera, delta) {
  const pitch = clamp(camera.pitch + delta, 0, overhead);
  // A profile can be lifted in the frame. Ease that extra shift away as
  // the island opens out and latitude once again spans the screen.
  const before = profileSlope - Math.sin(camera.pitch);
  const fade = before > 0 ? clamp((profileSlope - Math.sin(pitch)) / before) : 0;
  const offsetY = camera.offsetY * fade;
  return {...camera, pitch, offsetY};
}

export function dragTilt(camera, frame, fromY, toY) {
  const travel = Math.min(1.34 * frame.clientWidth, 1.12 * frame.clientHeight, 960);
  return tilt(camera, (toY - fromY) * Math.PI / travel);
}

export function projection(width, height, camera = overview) {
  const {zoom, x, y, pitch, skyY} = camera;
  const slope = Math.sin(pitch);
  const vertical = pitch === overhead ? 0 : Math.cos(pitch) / initialLift;
  // Keep every longitude fixed. On wide screens lift the map slightly as
  // it opens out, so the south coast still clears the clock from overhead.
  const base = Math.min(width * .94, height * 1.19);
  const t = Math.max(0, (pitch - overview.pitch) / (overhead - overview.pitch));
  const margin = Math.max(0, base * .355 - height * .34) * t*t*(3 - 2*t);
  const scale = base * zoom;
  const depth = scale * slope;
  const skyOrigin = height * .49 + base * .028;
  const ox = width * .5, oy = skyOrigin - margin;
  // Rotating a phone can leave far less room for a lifted profile.
  const limit = latitudeLimit * Math.max(height, depth);
  const shift = clamp(depth * y + scale * camera.offsetY, -limit, limit);
  return {
    scale, depth, base, zoom, ox, oy, vertical,
    centerX: x, centerY: y, referenceDepth: scale * initialSlope,
    dx: ox - scale * x,
    dy: oy - shift,
    // Keep the zoom anchor independent of tilt, even over a distant fjord.
    skyOrigin, skyShift: -scale * skyY,
    skyTilt: (overview.pitch - pitch) * Math.min(height, width * 1.45) * .07,
    lift: Math.min(height * 1.1, base * .71 + height * .285) * Math.sqrt(zoom)
  };
}

export function project(p, frame, camera) {
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  return [m.dx + p.x * m.scale, m.dy + p.y * m.depth];
}

// A nearby town can name the pin, but the destination is the selected point.
export function appleMapsURL({lat, lon}, name) {
  return 'https://maps.apple.com/place?coordinate=' + lat + ',' + lon + '&name=' + encodeURIComponent(name);
}

export function pick(map, frame, x, y, camera, radius = 22) {
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  let nearest, distance = radius * radius;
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

// Estimate the light under each possible label at the end of the zoom.
// Prefer the lower position unless the space above is clearly quieter.
export function clearerAbove(map, place, frame, camera, width, height) {
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  const half = width / 2 + 10;
  const center = clamp(m.dx + place.x*m.scale, half, frame.clientWidth - half);
  let upper = 0, lower = 0;
  for (const p of map.points) {
    if (Math.abs(m.dx + p.x*m.scale - center) > half) continue;
    const rise = p.ground ? 0 : p.lift * m.lift * m.vertical * p.seed;
    const y = (p.y-place.y)*m.depth - rise;
    if (Math.abs(y) < 64 || Math.abs(y) > 84 + height) continue;
    const light = p.light * (1 + p.glow);
    if (y < 0) upper += light;
    else lower += light;
  }
  return lower > 1.25*upper + 3;
}

// Pinching over a plume or open water should bring the nearest coast closer.
// On land keep the exact touch position, even between individual particles.
export function anchor(map, frame, camera, x, y) {
  const place = pick(map, frame, x, y, camera, Infinity);
  const [u, v] = project(place, frame, camera);
  if (Math.hypot(u-x, v-y) >= 22) return {x: u, y: v};
  return {x, y: camera.pitch < .1 ? v : y};
}

// Limit travel towards the ocean and ease back to the full island at 1×.
const travel = zoom => Math.min(1, (zoom - 1) * 1.25);

export function focus(point, zoom, camera = overview) {
  if (zoom <= 1) return camera.pitch === overview.pitch ? overview : {...overview, pitch: camera.pitch};
  zoom = clamp(zoom, 1, maxZoom);
  const range = travel(zoom);
  const x = clamp(point.x, -.44 * range, .44 * range);
  // Follow the two sloping stretches of the south coast. The corners of
  // a rectangular limit would show only ocean at 4× from overhead.
  const south = Math.min(latitudeLimit * range, .43 - .60*x, .46 + .48*x);
  const y = clamp(point.y, -latitudeLimit * range, south);
  return {
    zoom, pitch: camera.pitch,
    x, y, offsetY: 0, skyY: y * Math.sin(camera.pitch)
  };
}

// Pan and zoom share the same centre, measured in projected island widths.
// Bound the displacement on screen first. At a low angle even a pin close
// to the northern coast can move freely up and down in the frame.
function translate(frame, camera, m, zoom, u, v) {
  const slope = m.depth / m.scale;
  const span = Math.max(slope, Math.min(profileSlope, frame.clientHeight / (m.base * zoom)));
  const limit = latitudeLimit * travel(zoom) * span;
  const start = (m.oy - m.dy) / m.scale;
  const end = clamp(start + v, -limit, limit);
  // As the ground flattens, smoothly transfer the vertical movement from
  // latitude to the entire profile. Never divide by a vanishing depth.
  const y = slope >= span ? end / slope : camera.y + (end - start) * slope / (span * span);
  const next = focus({x: camera.x + u, y}, zoom, camera);
  if (slope < span) next.offsetY = end - next.y * slope;
  const shift = next.y * slope + next.offsetY - start;
  next.skyY = clamp(camera.skyY + shift, -.5 * travel(zoom), .5 * travel(zoom));
  return next;
}

export function pan(frame, camera, dx, dy) {
  if (camera.zoom <= 1 || (!dx && !dy)) return camera;
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  return translate(frame, camera, m, camera.zoom, -dx / m.scale, -dy / m.scale);
}

// The ground beneath a wheel cursor or pinch midpoint stays under it.
export function zoomAt(frame, camera, x, y, zoom) {
  zoom = clamp(zoom, 1, maxZoom);
  if (zoom === 1) return focus(camera, 1, camera);
  if (zoom === camera.zoom) return camera;
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  const change = 1 - camera.zoom / zoom;
  const u = (x - m.ox) * change / m.scale;
  const v = (y - m.oy) * change / m.scale;
  const next = translate(frame, camera, m, zoom, u, v);
  // The sky keeps its own vertical anchor. Projecting it through the land
  // again after a tilt would make the first pinch jump.
  const limit = .5 * travel(zoom);
  next.skyY = clamp(camera.skyY + (y - m.skyOrigin) * change / m.scale, -limit, limit);
  return next;
}

// Interpolate screen-space translation with scale so the zoom anchor never bows.
export function interpolate(a, b, t) {
  const from = a.zoom * (1 - t), to = b.zoom * t;
  const zoom = from + to;
  return {
    zoom,
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    offsetY: (from * a.offsetY + to * b.offsetY) / zoom,
    skyY: (from * a.skyY + to * b.skyY) / zoom,
    x: (from * a.x + to * b.x) / zoom,
    y: (from * a.y + to * b.y) / zoom
  };
}
