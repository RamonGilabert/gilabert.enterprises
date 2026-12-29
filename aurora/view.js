import {clamp} from './forecast.js?v=d46672df822f';

// Coordinates are fractions of Iceland's width. Keep the same ground transform
// for the coast, the rising lights, pointer hits and the location marker.
export const overview = Object.freeze({zoom: 1, x: 0, y: 0});
export const maxZoom = 4;
const inclination = .655; // sine of a 41° elevation

export function projection(width, height, camera = overview) {
  const {zoom, x, y} = camera;
  const base = Math.min(width * .94, height * 1.19);
  const scale = base * zoom;
  const depth = scale * inclination;
  return {
    scale, depth, base, zoom,
    dx: width * .5 - scale * x,
    dy: height * .49 + base * .028 - depth * y,
    lift: Math.min(height * 1.1, base * .71 + height * .285) * Math.sqrt(zoom)
  };
}

export function project(p, frame, camera) {
  const {scale, dx, dy, depth} = projection(frame.clientWidth, frame.clientHeight, camera);
  return [dx + p.x * scale, dy + p.y * depth];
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

// Pinching over a plume or open water should bring the nearest coast closer.
// On land keep the exact touch position, even between individual particles.
export function anchor(map, frame, camera, x, y) {
  const place = pick(map, frame, x, y, camera, Infinity);
  const [u, v] = project(place, frame, camera);
  return Math.hypot(u-x, v-y) < 22 ? {x, y} : {x: u, y: v};
}

// Limit travel towards the ocean and ease back to the full island at 1×.
export function focus(point, zoom) {
  if (zoom <= 1) return overview;
  zoom = Math.min(zoom, maxZoom);
  const range = Math.min(1, (zoom - 1) * 1.25);
  return {
    zoom,
    x: clamp(point.x, -.44 * range, .44 * range),
    y: clamp(point.y, -.31 * range, .31 * range)
  };
}

// The ground beneath a wheel cursor or pinch midpoint stays under it.
export function zoomAt(frame, camera, x, y, zoom) {
  zoom = clamp(zoom, 1, maxZoom);
  const {scale, depth, dx, dy} = projection(frame.clientWidth, frame.clientHeight);
  const change = 1 / camera.zoom - 1 / zoom;
  return focus({
    x: camera.x + (x - dx) * change / scale,
    y: camera.y + (y - dy) * change / depth
  }, zoom);
}

// Interpolate screen-space translation with scale so the zoom anchor never bows.
export function interpolate(a, b, t) {
  const from = a.zoom * (1 - t), to = b.zoom * t;
  const zoom = from + to;
  return {
    zoom,
    x: (from * a.x + to * b.x) / zoom,
    y: (from * a.y + to * b.y) / zoom
  };
}
