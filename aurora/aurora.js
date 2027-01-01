import {field, at, clamp, conditions, currentMinute, forecast, validForecast, HOUR, HOURS} from './forecast.js?v=a7fa1c914fba';
import {landscape, renderer, update, advanceSweep} from './cloud.js?v=48e5a1885aa7';
import {overview, tilt, dragTilt, pan, focus, anchor, zoomAt, interpolate, project, pick, clearerAbove, appleMapsURL} from './view.js?v=668cef783be0';

const $ = selector => document.querySelector(selector);
const canvas = $('#island'), view = $('main'), controls = $('#controls'), range = $('input');
const probe = $('#probe'), label = $('#label'), placeLink = $('#place'), readout = $('#readout');
const scrubber = $('#scrubber'), fit = $('#fit');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const day = new Intl.DateTimeFormat('ca', {day:'2-digit', month:'short', timeZone:'UTC'});
const month = new Intl.DateTimeFormat('ca', {month:'long', timeZone:'UTC'});
const clock = time => new Date(time).toISOString().slice(11, 16);
const stamp = time => day.format(time) + ' ' + new Date(time).getUTCFullYear() + ', ' + clock(time) + ' UTC';
const cache = 'aurora.forecast.1';

// Some WebKit ports substitute a proportional face for unavailable system fonts.
const measure = document.createElement('canvas').getContext('2d');
measure.font = '1em ' + getComputedStyle(view).fontFamily;
if (measure.measureText('i').width !== measure.measureText('M').width) view.style.fontFamily = 'monospace';

function saved() {
  try {
    const data = JSON.parse(localStorage.getItem(cache));
    if (validForecast(data) && data.start <= Date.now() && data.received <= Date.now()) return data;
  } catch { /* Storage is optional. */ }
}

// Centre the visible frame before waiting for the map or the forecast.
function centerView() {
  const page = document.scrollingElement;
  if (page && Math.abs(page.scrollTop - view.offsetTop) > .5) page.scrollTop = view.offsetTop;
}
centerView();
window.addEventListener('pageshow', centerView);
document.addEventListener('scrollend', centerView);

const [map, backup] = await Promise.all([
  landscape(), saved() || fetch('./archive.json').then(r => r.json())
]);
const scene = renderer(canvas, map, schedule);
const areas = map.points.filter((p, i) => i % 200 === 0);
let data, start, selected, location, lastCheck = 0, pending, touched = false;
let followingNow = true, clockTimer;
let frame = 0, last = 0, elapsed = 0, playing = false, minute = 0;
let opening = reduced.matches ? 1 : 0;
let visibleGrid, blending = false, sweep;
let camera = overview, flight;
let playTimer, lastClockTap = -Infinity, preferAbove = false;
const doubleTapDelay = 310;
const end = HOURS * 60;

function average(grid) {
  let total = 0;
  for (const p of areas) total += at(grid, p.lon, p.lat);
  return total / areas.length;
}

function apply(next) {
  data = next;
  start = data?.start ?? Math.floor(Date.now() / HOUR) * HOUR;
  controls.hidden = false;
  // A refresh may roll the forecast forward. Keep a manually chosen time
  // at the same instant whenever it still falls inside the new window.
  const offset = followingNow ? currentMinute(start) : (selected.time - start) / 60000;
  seek(offset >= 0 && offset <= end ? offset : minute);
  freshness();
}

function freshness(offline = false) {
  if (!data) {
    $('#source').textContent = 'Carregant…';
    $('#source').hidden = false;
    range.setAttribute('aria-description', 'S’està carregant la previsió.');
    return;
  }
  const old = offline || !data.received || Date.now() >= start + HOUR || Date.now() < start;
  $('#source').textContent = 'Arxiu';
  $('#source').hidden = !old;
  range.setAttribute('aria-description', (old ? 'Previsió desada' : 'Previsió') + ' del ' + stamp(start) + '.');
}

async function refresh() {
  if (pending || document.hidden) return;
  const now = Date.now();
  const hour = Math.floor(now / HOUR) * HOUR;
  if ((lastCheck >= hour && now - lastCheck < 5 * 60000) ||
      (data?.start === hour && now - data.received < HOUR / 2)) return;
  freshness();
  pending = true;
  lastCheck = now;
  try {
    const next = await forecast(now);
    apply(next);
    try { localStorage.setItem(cache, JSON.stringify(next)); } catch {}
  } catch {
    // Keep a usable, dated forecast even when a feed cannot be reached.
    if (!data) apply(backup);
    freshness(true);
  } finally {
    pending = false;
  }
}

function syncClock() {
  clearTimeout(clockTimer);
  if (document.hidden) return;
  const now = Date.now();
  const current = currentMinute(start, now);
  if (followingNow && minute !== current) seek(current);
  refresh();
  clockTimer = setTimeout(syncClock, 60000 - now % 60000);
}

function describeTime() {
  if (!data) {
    range.setAttribute('aria-valuetext', stamp(selected.time));
    return;
  }
  const local = location
    ? placeLink.textContent + '. Probabilitat ' + conditions(at(selected.values, location.lon, location.lat)).toLowerCase()
    : 'Probabilitat mitjana ' + conditions(average(selected.values)).toLowerCase();
  range.setAttribute('aria-valuetext', stamp(selected.time) + '. ' + local);
}

function seek(value) {
  minute = clamp(value, 0, end);
  range.value = Math.round(minute);
  selected = data ? field(data, +range.value / 60) : {time: start + range.value * 60000};
  blending = !!data;
  scrubber.style.setProperty('--position', 100 * minute / end + '%');
  const iso = new Date(selected.time).toISOString();
  const date = iso.slice(8, 10) + ' ' + month.format(selected.time).slice(0, 3);
  if ($('#date').textContent !== date) $('#date').textContent = date;
  $('time').dateTime = iso;
  $('time').textContent = iso.slice(11, 16);
  describeTime();
  schedule();
}

function setPlaying(on) {
  playing = on;
  if (on) followingNow = false;
  probe.setAttribute('aria-live', playing ? 'off' : 'polite');
  readout.setAttribute('aria-pressed', String(on));
  readout.setAttribute('aria-description', (on ? 'Atura' : 'Reprodueix') +
    ' la previsió. Fes dos tocs o prem Inici per tornar a l’hora actual.');
  if (on && minute >= end) seek(0);
  schedule();
}

function cancelClockTap() {
  clearTimeout(playTimer);
  lastClockTap = -Infinity;
}

function scrub(value, follow = false) {
  cancelClockTap();
  followingNow = follow;
  touched = true;
  if (playing) setPlaying(false);
  if (value === minute) return;
  const vertical = gesture?.kind === 'side';
  if (!reduced.matches && sweep?.vertical !== vertical) {
    sweep = {position: minute / end, flow: 0, vertical};
  }
  seek(value);
}

function goToNow() {
  scrub(currentMinute(start), true);
  refresh();
}

range.addEventListener('input', () => scrub(+range.value));
range.addEventListener('keydown', e => {
  const steps = {ArrowLeft:-15, ArrowDown:-15, ArrowRight:15, ArrowUp:15, PageDown:-60, PageUp:60};
  if (steps[e.key]) {
    e.preventDefault();
    scrub(minute + steps[e.key]);
  }
});
function tapClock(time, second) {
  if (second) return goToNow();
  touched = true;
  lastClockTap = time;
  // Avoid a brief burst of playback between the two taps.
  if (playing) setPlaying(false);
  else playTimer = setTimeout(() => setPlaying(true), doubleTapDelay);
}

// Pointer taps are handled on release. Keep native button activation for
// keyboards and assistive technology, which do not send pointer events.
readout.addEventListener('click', e => {
  if (e.detail) return;
  cancelClockTap();
  touched = true;
  setPlaying(!playing);
});

function schedule() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
}

function moveCamera(to, duration = 680) {
  fit.hidden = to.zoom === 1 && Math.abs(to.pitch-overview.pitch) < .001;
  if (reduced.matches || !duration) {
    flight = null;
    camera = to;
    positionPin();
  } else {
    flight = {from: camera, to, start: performance.now(), duration};
  }
  schedule();
}

function animateCamera(time, dt) {
  const {from, to, start, duration} = flight;
  const t = reduced.matches ? 1 : clamp((time - start) / duration);
  if (t === 1) {
    camera = to;
    flight = null;
  } else if (duration < 300) {
    // Follow the latest finger or wheel position without restarting an
    // animation on every event. Both the island and the sky use this pose.
    camera = interpolate(camera, to, 1 - Math.exp(-6000 * dt / duration));
  } else {
    camera = interpolate(from, to, t*t*(3 - 2*t));
  }
  positionPin();
}

// Show the chosen minute immediately. Ease the local weather values once per
// frame so a long jump never flashes through the intervening days and nights.
function blendForecast(dt) {
  const target = selected.values;
  if (!visibleGrid) visibleGrid = Array(target.length).fill(0);
  const step = reduced.matches ? 1 : 1 - Math.exp(-14 * dt);
  blending = false;
  for (let i = 0; i < target.length; i++) {
    const delta = target[i] - visibleGrid[i];
    if (step === 1 || Math.abs(delta) < .00004) visibleGrid[i] = target[i];
    else {
      visibleGrid[i] += delta * step;
      blending = true;
    }
  }
  update(map, visibleGrid);
  updateConditions();
}

function draw(time) {
  // Avoid running the full particle pass at 120 Hz on high-refresh screens.
  if (last && time - last < 15) {
    frame = requestAnimationFrame(draw);
    return;
  }
  const dt = last ? Math.min((time - last) / 1000, .1) : 0;
  last = time;
  if (playing) {
    seek(minute + dt * 90);
    if (minute >= end) setPlaying(false);
  }
  if (!reduced.matches) elapsed += dt;
  if (blending) blendForecast(dt);
  if (sweep) {
    sweep = reduced.matches || playing ? undefined : advanceSweep(sweep, minute / end, dt);
    const drift = sweep ? sweep.position - minute / end : 0;
    scrubber.style.setProperty('--drift', 100 * drift + '%');
    scrubber.style.setProperty('--stretch', 1 + .55 * Math.abs(sweep?.flow || 0));
  }
  opening = reduced.matches ? 1 : Math.min(1, opening + dt / (touched ? .32 : 1.8));
  if (flight) animateCamera(time, dt);
  scene.draw(elapsed, opening * opening * (3 - 2 * opening), sweep, camera);
  frame = 0;
  if (playing || !reduced.matches) schedule();
}

function resize() {
  centerView();
  scene.resize();
  positionPin();
  schedule();
}
const viewportObserver = new ResizeObserver(resize);
viewportObserver.observe(view);
viewportObserver.observe(canvas);
window.addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  clearGesture();
  cancelClockTap();
  last = 0;
  syncClock();
  if (!document.hidden) resize();
});
reduced.addEventListener('change', schedule);

// A tap holds a location while time moves. Return cycles a few reference towns.
const towns = [
  ['Reykjavík', 64.15, -21.94], ['Ísafjörður', 66.07, -23.12],
  ['Akureyri', 65.68, -18.1], ['Húsavík', 66.04, -17.34],
  ['Egilsstaðir', 65.27, -14.4], ['Höfn', 64.25, -15.21],
  ['Vík', 63.42, -19.01], ['Selfoss', 63.93, -20.99],
  ['Keflavík', 64, -22.56], ['Stykkishólmur', 65.08, -22.73]
];
let town = 0;

function selectLocation(point, destination) {
  location = point;
  probe.hidden = !location;
  if (!location) {
    placeLink.removeAttribute('href');
    return describeTime();
  }
  const {lon, lat} = location;
  const city = towns.find(([, north, east]) => Math.hypot(north - lat, (east - lon) * .42) < .15);
  placeLink.textContent = city ? city[0] : lat.toFixed(2) + '° N  ' + (-lon).toFixed(2) + '° O';
  placeLink.href = appleMapsURL(location, placeLink.textContent);
  describeTime();
  updateConditions();
  // Decide once at the destination, so changing weather never flips the text.
  preferAbove = clearerAbove(map, location, view, destination, label.offsetWidth, label.offsetHeight);
  positionPin();
  // Replay the reveal only on a new pin, never when the forecast changes.
  for (const animation of probe.getAnimations({subtree: true})) animation.currentTime = 0;
}

function updateConditions() {
  if (!location || !data) return;
  const {lon, lat} = location;
  // While easing between hours, use the same sample as the visible particles.
  const chance = 'Probabilitat ' + conditions(at(visibleGrid ?? selected.values, lon, lat)).toLowerCase();
  const sky = Math.round(at(selected.clouds, lon, lat)) + '% de núvols  ·  Kp ' +
    selected.k.toFixed(1).replace('.', ',');
  if ($('#label span').textContent !== chance) $('#label span').textContent = chance;
  if ($('#label small').textContent !== sky) $('#label small').textContent = sky;
}

function positionPin() {
  if (!location) return;
  const [x, y] = project(location, view, camera);
  probe.hidden = x < 0 || x > view.clientWidth || y < 0 || y > controls.offsetTop;
  if (probe.hidden) return;
  const half = label.offsetWidth / 2 + 10;
  const below = controls.offsetTop - y - label.offsetHeight - 22;
  const upper = y - label.offsetHeight - 22;
  const above = upper > 24 && (below < 24 || preferAbove && upper >= 48);
  const room = above ? upper : below;
  probe.style.left = x + 'px';
  probe.style.top = y + 'px';
  probe.classList.toggle('above', above);
  probe.style.setProperty('--stem', Math.max(8, Math.min(room, 64)) + 'px');
  label.style.left = 2.5 + clamp(x, half, view.clientWidth - half) - x + 'px';
}

let lastTap;
function resetView() {
  lastTap = null;
  selectLocation(null);
  moveCamera(overview);
}
// A fast swipe can suppress the follow-up click on mobile browsers.
fit.addEventListener('pointerup', e => {
  if (e.pointerType === 'touch' && e.isPrimary && fit.contains(document.elementFromPoint(e.clientX, e.clientY))) resetView();
});
fit.addEventListener('click', () => { if (!fit.hidden) resetView(); });

function visit(place, zoom = Math.max(2, camera.zoom)) {
  const destination = focus(place, zoom, camera);
  selectLocation(place, destination);
  moveCamera(destination);
}

function tap(x, y, time) {
  // The first tap may already have moved the coast under a second tap.
  if (lastTap && time - lastTap.time < 340 && Math.hypot(x-lastTap.x, y-lastTap.y) < 25) {
    visit(lastTap.place, Math.max(3.35, camera.zoom * 1.65));
    lastTap = null;
    return;
  }
  if (location) {
    const [px, py] = project(location, view, camera);
    if (Math.hypot(px - x, py - y) < 16) return resetView();
  }
  // From overhead the surface already identifies the exact location.
  const light = camera.pitch < Math.PI / 2 && scene.lightAt(x, y);
  const place = light || pick(map, view, x, y, camera);
  if (!place) return resetView();
  lastTap = {place, time, x, y};
  visit(place);
}

// Accumulate short input steps, but interrupt a longer trip at the point
// actually on screen instead of jumping to its destination.
function currentView() {
  return flight?.duration < 300 ? flight.to : camera;
}

function magnify(x, y, factor) {
  lastTap = null;
  const start = currentView();
  const origin = anchor(map, view, start, x, y);
  moveCamera(zoomAt(view, start, origin.x, origin.y, start.zoom * factor), 190);
}

// Keep zoom working when the pointer is over the pin's link or the clock.
view.addEventListener('wheel', e => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientHeight : 1;
  const amount = e.deltaY * unit * (e.ctrlKey ? .009 : .0023);
  magnify(e.clientX, e.clientY, Math.exp(-amount));
}, {passive: false});

// Safari reports trackpad magnification as gesture events. Touchscreen
// pinches already have two captured pointers and are handled below.
let trackpad;
view.addEventListener('gesturestart', e => {
  e.preventDefault();
  if (gesture) return;
  trackpad = {camera, ...anchor(map, view, camera, e.clientX, e.clientY)};
});
view.addEventListener('gesturechange', e => {
  e.preventDefault();
  if (!trackpad || gesture) return;
  const {camera: start, x, y} = trackpad;
  moveCamera(zoomAt(view, start, x, y, start.zoom * e.scale), 105);
});
view.addEventListener('gestureend', () => { trackpad = null; });

// Lock each drag to its starting region. Panning or tilting past the bottom
// edge must never scrub time.
let gesture, hold, draggedLink = false;
// The place name is a link on tap, but should never trap a map drag.
placeLink.addEventListener('click', e => {
  if (draggedLink && e.detail) e.preventDefault();
});
function atSide(x) {
  const width = view.clientWidth;
  return Math.min(x, width - x) < clamp(width * .055, 32, 76);
}
function clearGesture() {
  clearTimeout(hold);
  gesture = null;
  controls.classList.remove('scrubbing');
  canvas.style.cursor = '';
}
function revealScrubber() {
  cancelClockTap();
  if (playing) setPlaying(false);
  gesture.held = true;
  controls.classList.add('scrubbing');
}
function seekPointer(e) {
  // Side drags use the full height. Horizontal drags follow the visible track.
  const {left, width} = scrubber.getBoundingClientRect();
  const fraction = gesture.kind === 'side'
    ? (view.clientHeight - e.clientY - 12) / Math.max(1, view.clientHeight - 24)
    : (e.clientX - left) / Math.max(1, width);
  scrub(Math.round(end * clamp(fraction)));
}

function finger(e) {
  return {id: e.pointerId, x: e.clientX, y: e.clientY};
}
function distance(a, b) {
  return Math.max(12, Math.hypot(a.x - b.x, a.y - b.y));
}
function midpoint(a, b) {
  return {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
}
view.addEventListener('pointerdown', e => {
  const onDate = readout.contains(e.target);
  const onPlace = placeLink.contains(e.target);
  const second = onDate && e.timeStamp - lastClockTap <= doubleTapDelay;
  cancelClockTap();
  if (e.button !== 0 || fit.contains(e.target)) return;
  if (!e.isPrimary) {
    if (!gesture || gesture.kind === 'pinch' || e.pointerType !== 'touch') return;
    if (gesture.onPlace || onPlace) draggedLink = true;
    const a = gesture.current, b = finger(e);
    clearGesture();
    lastTap = null;
    view.setPointerCapture(b.id);
    const start = currentView(), center = midpoint(a, b);
    gesture = {
      kind: 'pinch', a, b, startA: a, startB: b, camera: start, center, distance: distance(a, b),
      origin: anchor(map, view, start, center.x, center.y)
    };
    return;
  }
  clearGesture();
  draggedLink = false;
  const bottom = controls.contains(e.target);
  const kind = bottom ? 'time' : !onPlace && atSide(e.clientX) ? 'side' : 'map';
  gesture = {...finger(e), current: finger(e), kind, onDate, onPlace, second, moving: false};
  (onDate ? readout : onPlace ? placeLink : view).setPointerCapture(e.pointerId);
  if (bottom && !onDate) {
    revealScrubber();
    seekPointer(e);
  } else if (kind !== 'map') hold = setTimeout(revealScrubber, onDate ? 200 : 115);
});
function pinch(g, ending = false) {
  const center = midpoint(g.a, g.b);
  const dx = center.x - g.center.x, dy = center.y - g.center.y;
  const span = distance(g.a, g.b);
  // When zoomed, parallel vertical fingers tilt. Lock the choice once so
  // minor changes in finger separation never turn a tilt into a pinch.
  if (g.camera.zoom > 1 && !g.mode) {
    const spread = Math.abs(span - g.distance);
    if (Math.max(Math.abs(dx), Math.abs(dy), spread) < 6) return;
    // Browsers report a pair of contacts one at a time. Give the other
    // finger a sample before deciding, but allow a stationary pinch anchor.
    if (!ending && !g.waiting && (g.a === g.startA || g.b === g.startB)) {
      g.waiting = true;
      return;
    }
    const parallel = (g.a.y - g.startA.y) * (g.b.y - g.startB.y) > 0;
    g.mode = parallel && Math.abs(dy) > 1.4 * Math.max(Math.abs(dx), spread) ? 'tilt' : 'zoom';
  }
  if (g.mode === 'tilt') {
    moveCamera(dragTilt(g.camera, view, g.center.y, center.y), 120);
    return;
  }
  const zoom = g.camera.zoom * span / g.distance;
  const next = zoomAt(view, g.camera, g.origin.x, g.origin.y, zoom);
  moveCamera(pan(view, next, dx, dy), 105);
}
function follow(e) {
  if (!gesture && e.pointerType === 'mouse' && e.target === canvas) {
    canvas.style.cursor = atSide(e.clientX) ? 'ns-resize' : '';
  }
  if (gesture?.kind === 'pinch') {
    const g = gesture;
    if (e.pointerId === g.a.id) g.a = finger(e);
    else if (e.pointerId === g.b.id) g.b = finger(e);
    else return;
    return pinch(g);
  }
  if (gesture?.id !== e.pointerId) return;
  const previous = gesture.moving ? gesture.current : gesture;
  gesture.current = finger(e);
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (!gesture.moving) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
    gesture.moving = true;
    if (gesture.onPlace) draggedLink = true;
    if (gesture.kind === 'side' && Math.abs(dx) > Math.abs(dy)) {
      clearTimeout(hold);
      controls.classList.remove('scrubbing');
      gesture.kind = 'map';
    }
    if (gesture.kind === 'map') {
      lastTap = null;
      canvas.style.cursor = 'grabbing';
      const start = currentView();
      if (start.zoom > 1 && !e.shiftKey) {
        gesture.kind = 'pan';
        gesture.camera = start;
      }
    } else revealScrubber();
  }
  if (gesture.kind === 'side' || gesture.kind === 'time') {
    seekPointer(e);
  } else if (gesture.kind === 'pan') {
    gesture.camera = pan(view, gesture.camera, e.clientX - previous.x, e.clientY - previous.y);
    moveCamera(gesture.camera, 85);
  } else if (previous.y !== e.clientY && (gesture.camera || Math.abs(dy) >= 6)) {
    gesture.camera = dragTilt(gesture.camera || camera, view, previous.y, e.clientY);
    moveCamera(gesture.camera, 140);
  }
}
function release(e) {
  if (gesture?.kind === 'pinch') {
    const {a, b} = gesture;
    if (a.id !== e.pointerId && b.id !== e.pointerId) return;
    if (e.type === 'pointerup' && gesture.waiting && !gesture.mode) pinch(gesture, true);
    const other = a.id === e.pointerId ? b : a;
    clearGesture();
    // Continue under the remaining fingertip without a jump or a stray tap.
    const start = currentView();
    if (e.type === 'pointerup' && start.zoom > 1) {
      gesture = {...other, current: other, moving: true, camera: start, kind: 'pan'};
    }
    return;
  }
  if (gesture?.id !== e.pointerId) return;
  if (e.type === 'pointerup') {
    follow(e);
    if (gesture && !gesture.moving && !gesture.held) {
      if (gesture.onDate) tapClock(e.timeStamp, gesture.second);
      else if (gesture.kind !== 'time' && !gesture.onPlace) tap(e.clientX, e.clientY, e.timeStamp);
    }
  }
  clearGesture();
}
view.addEventListener('pointermove', follow);
view.addEventListener('pointerup', release);
view.addEventListener('pointercancel', release);
view.addEventListener('lostpointercapture', release);
window.addEventListener('blur', () => {
  clearGesture();
  cancelClockTap();
});

document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  cancelClockTap();
  if (e.target === readout && e.key === 'Home') {
    e.preventDefault();
    return goToNow();
  }
  if (e.code === 'Space' && e.target !== readout && e.target !== fit) {
    e.preventDefault();
    if (!e.repeat) {
      touched = true;
      setPlaying(!playing);
    }
    return;
  }
  if (e.key === 'Escape' || e.key === '0') return resetView();
  if (e.target === canvas && e.shiftKey && currentView().zoom > 1) {
    const step = {ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48]}[e.key];
    if (step) {
      e.preventDefault();
      return moveCamera(pan(view, currentView(), ...step), 105);
    }
  }
  if (e.target !== range && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const delta = (e.key === 'ArrowUp' ? 1 : -1) * Math.PI / 18;
    moveCamera(tilt(currentView(), delta), 165);
    return;
  }
  if (['+', '=', '-'].includes(e.key)) {
    e.preventDefault();
    const start = currentView();
    const [x, y] = project(location || start, view, start);
    magnify(x, y, e.key === '-' ? 1/1.35 : 1.35);
    return;
  }
  if (e.key === 'Enter' && e.target === canvas) {
    e.preventDefault();
    const [,lat,lon] = towns[town++ % towns.length];
    visit({lat, lon, x: (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68, y: (64.94 - lat) / 4.68});
  }
});

// Start the clock and scrubber at the current UTC hour even on a
// cold load. Only use an older archive if the live feeds fail.
apply(backup.start === Math.floor(Date.now() / HOUR) * HOUR ? backup : undefined);
canvas.parentElement.removeAttribute('data-poster');
resize();
syncClock();
