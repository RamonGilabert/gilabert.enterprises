import {clamp} from './forecast.js?v=d46672df822f';

// Coordinates are fractions of Iceland's width. Keep the same ground transform
// for the coast, the rising lights, pointer hits and the location marker.
const overhead = Math.PI / 2;
const initialSlope = .655;
export const overview = Object.freeze({zoom: 1, x: 0, y: 0, yaw: 0, pitch: Math.asin(initialSlope)});
export const maxZoom = 4;
const initialLift = Math.cos(overview.pitch);

function wrap(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function orbit(camera, turn, tilt) {
  return {
    ...camera,
    yaw: wrap(camera.yaw + turn),
    pitch: clamp(camera.pitch + tilt, 0, overhead)
  };
}

export function projection(width, height, camera = overview) {
  const {zoom, x, y, yaw, pitch} = camera;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const slope = Math.sin(pitch);
  const vertical = pitch === overhead ? 0 : Math.cos(pitch) / initialLift;
  // Keep the pivot still. Only pull back if turning the island lengthwise
  // would clip the fjords or put the south coast behind the clock.
  const fit = Math.min(width * .94, height * 1.19);
  const extent = .355 + .17*Math.abs(s) + .03*Math.abs(s*c);
  const base = Math.min(fit, height * .34 / Math.max(.01, slope * extent));
  const scale = base * zoom;
  const depth = scale * slope;
  const ox = width * .5, oy = height * .49 + fit * .028;
  return {
    scale, depth, base, zoom, c, s, ox, oy, vertical,
    centerX: x, centerY: y, referenceDepth: scale * initialSlope,
    dx: ox - scale * (x*c - y*s),
    dy: oy - depth * (x*s + y*c),
    lift: Math.min(height * 1.1, base * .71 + height * .285) * Math.sqrt(zoom)
  };
}

export function project(p, frame, camera) {
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  return [m.dx + (p.x*m.c - p.y*m.s) * m.scale, m.dy + (p.x*m.s + p.y*m.c) * m.depth];
}

export function pick(map, frame, x, y, camera, radius = 22) {
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  let nearest, distance = radius * radius;
  for (const p of map.points) {
    const dx = m.dx + (p.x*m.c - p.y*m.s) * m.scale - x;
    const dy = m.dy + (p.x*m.s + p.y*m.c) * m.depth - y;
    const d = dx * dx + dy * dy;
    if (d < distance) {
      nearest = p;
      distance = d;
    }
  }
  return nearest;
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
export function focus(point, zoom, camera = overview) {
  if (zoom <= 1 && camera.pitch === overview.pitch && !camera.yaw) return overview;
  zoom = clamp(zoom, 1, maxZoom);
  const range = Math.min(1, (zoom - 1) * 1.25);
  return {
    zoom, yaw: camera.yaw, pitch: camera.pitch,
    x: clamp(point.x, -.44 * range, .44 * range),
    y: clamp(point.y, -.31 * range, .31 * range)
  };
}

// The ground beneath a wheel cursor or pinch midpoint stays under it.
export function zoomAt(frame, camera, x, y, zoom) {
  zoom = clamp(zoom, 1, maxZoom);
  const m = projection(frame.clientWidth, frame.clientHeight, camera);
  const change = 1 - camera.zoom / zoom;
  const u = (x - m.ox) * change / m.scale;
  // Looking exactly along the surface, screen Y no longer resolves latitude.
  const v = m.depth ? (y - m.oy) * change / m.depth : 0;
  return focus({
    x: camera.x + u*m.c + v*m.s,
    y: camera.y - u*m.s + v*m.c
  }, zoom, camera);
}

// Interpolate screen-space translation with scale so the zoom anchor never bows.
export function interpolate(a, b, t) {
  const from = a.zoom * (1 - t), to = b.zoom * t;
  const zoom = from + to;
  return {
    zoom,
    yaw: a.yaw + wrap(b.yaw - a.yaw) * t,
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    x: (from * a.x + to * b.x) / zoom,
    y: (from * a.y + to * b.y) / zoom
  };
}
