import {field, at, clamp, forecast, validForecast, HOUR, HOURS} from './forecast.js?v=d46672df822f';
import {landscape, renderer, update, pick, project, advanceSweep} from './cloud.js?v=c833d41c283b';

const $ = selector => document.querySelector(selector);
const canvas = $('#island'), view = $('main'), controls = $('#controls'), range = $('input');
const dialog = $('dialog'), probe = $('#probe'), label = $('#label'), readout = $('#readout');
const scrubber = $('#scrubber');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const day = new Intl.DateTimeFormat('ca', {day:'numeric', month:'short', timeZone:'UTC'});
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

const [map, initial] = await Promise.all([
  landscape(), saved() || fetch('./archive.json').then(r => r.json())
]);
const scene = renderer(canvas, map, schedule);
const areas = map.points.filter((p, i) => i % 200 === 0);
let data, selected, location, lastCheck = 0, pending, touched = false;
let frame = 0, last = 0, elapsed = 0, playing = false, minute = 0;
let opening = reduced.matches ? 1 : 0;
let tilt = 0, targetTilt = 0;
let visibleGrid, blending = false, sweep;
const end = HOURS * 60;

function average(grid) {
  let total = 0;
  for (const p of areas) total += at(grid, p.lon, p.lat);
  return total / areas.length;
}

function apply(next) {
  const prior = selected?.time;
  data = next;
  let best = 0, highest = 0;
  for (let i = 0; i <= HOURS * 2; i++) {
    const hour = i / 2;
    const {values} = field(data, hour);
    const mean = average(values);
    if (mean > highest) {
      highest = mean;
      best = hour;
    }
  }
  controls.hidden = false;
  const offset = (prior - data.start) / HOUR;
  seek(touched ? (offset >= 0 && offset <= HOURS ? offset * 60 : minute) : best * 60);
  freshness();
}

function freshness() {
  const old = !data.received || Date.now() >= data.start + HOUR || Date.now() < data.start;
  $('#source').hidden = !old;
  $('#source').textContent = old ? 'Arxiu' : '';
  $('#freshness').textContent = (old ? 'Previsió desada' : 'Previsió') + ' del ' + stamp(data.start) + '.';
}

async function refresh() {
  if (pending || document.hidden) return;
  const now = Date.now();
  if (now - lastCheck < 5 * 60000 ||
      (now - data.received < HOUR / 2 && now - data.start < HOUR)) return;
  freshness();
  pending = true;
  lastCheck = now;
  try {
    const next = await forecast(now);
    apply(next);
    try { localStorage.setItem(cache, JSON.stringify(next)); } catch {}
  } catch {
    // Keep a usable, dated forecast even when a feed cannot be reached.
    $('#source').hidden = false;
    $('#source').textContent = 'Arxiu';
    $('#freshness').textContent = 'Sense connexió amb la previsió. Dades desades del ' + stamp(data.start) + '.';
  } finally {
    pending = false;
  }
}

function conditions(value) {
  if (value < .04) return 'Molt baixa';
  if (value < .2) return 'Baixa';
  if (value < .4) return 'Moderada';
  if (value < .65) return 'Alta';
  return 'Molt alta';
}

function seek(value) {
  minute = clamp(value, 0, end);
  range.value = Math.round(minute);
  selected = field(data, +range.value / 60);
  blending = true;
  scrubber.style.setProperty('--position', 100 * minute / end + '%');
  const date = day.format(selected.time);
  if ($('#date').textContent !== date) $('#date').textContent = date;
  $('time').dateTime = new Date(selected.time).toISOString();
  $('time').textContent = clock(selected.time);
  range.setAttribute('aria-valuetext', stamp(selected.time) + '. Probabilitat mitjana ' +
    conditions(average(selected.values)).toLowerCase());
  updateConditions();
  schedule();
}

function setPlaying(on) {
  playing = on;
  probe.setAttribute('aria-live', playing ? 'off' : 'polite');
  readout.classList.toggle('playing', playing);
  readout.setAttribute('aria-description', on ? 'Atura la previsió' : 'Dades i reproducció');
  readout.setAttribute('aria-haspopup', on ? 'false' : 'dialog');
  if (on && minute >= end) seek(0);
  schedule();
}

function scrub(value) {
  touched = true;
  if (playing) setPlaying(false);
  if (value === minute) return;
  const vertical = gesture?.kind === 'side';
  if (!reduced.matches && sweep?.vertical !== vertical) {
    sweep = {position: minute / end, flow: 0, vertical};
  }
  seek(value);
}

range.addEventListener('input', () => scrub(+range.value));
range.addEventListener('keydown', e => {
  const steps = {ArrowLeft:-15, ArrowDown:-15, ArrowRight:15, ArrowUp:15, PageDown:-60, PageUp:60};
  if (steps[e.key]) {
    e.preventDefault();
    scrub(minute + steps[e.key]);
  }
});
$('#play').addEventListener('click', () => {
  dialog.close();
  touched = true;
  setPlaying(true);
});
readout.addEventListener('click', e => {
  if (e.detail && ignoreClick) return;
  if (playing) setPlaying(false);
  else dialog.showModal();
});

function schedule() {
  if (!frame && !document.hidden && !dialog.open) frame = requestAnimationFrame(draw);
}

// Show the chosen minute immediately. Ease the local weather values once per
// frame so a long jump never flashes through the intervening days and nights.
function blendForecast(dt) {
  const target = selected.values;
  if (!visibleGrid) visibleGrid = target.slice();
  const step = reduced.matches ? 1 : 1 - Math.exp(-18 * dt);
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
    const tail = sweep ? clamp(100 * (sweep.position - minute / end), -15, 15) : 0;
    scrubber.style.setProperty('--tail', tail + '%');
    scrubber.style.setProperty('--stretch', 1 + .55 * Math.abs(sweep?.flow || 0));
  }
  if (targetTilt !== tilt) {
    const delta = targetTilt - tilt;
    tilt = reduced.matches || Math.abs(delta) < .0005 ? targetTilt : tilt + delta * (1 - Math.exp(-27 * dt));
    positionPin();
  }
  opening = reduced.matches ? 1 : Math.min(1, opening + dt / (touched ? .32 : 1.8));
  scene.draw(elapsed, opening * opening * (3 - 2 * opening), tilt, sweep);
  frame = 0;
  if (playing || !reduced.matches) schedule();
}

function centerView() {
  const page = document.scrollingElement;
  if (page && Math.abs(page.scrollTop - view.offsetTop) > 1) page.scrollTop = view.offsetTop;
}
function resize() {
  centerView();
  scene.resize();
  positionPin();
  schedule();
}
new ResizeObserver(resize).observe(view);
window.addEventListener('pageshow', centerView);
document.addEventListener('scrollend', centerView);
document.addEventListener('visibilitychange', () => {
  clearGesture();
  last = 0;
  if (!document.hidden) {
    refresh();
    schedule();
  }
});
reduced.addEventListener('change', schedule);
dialog.addEventListener('close', schedule);
dialog.addEventListener('click', e => {
  if (e.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
});

// A tap holds a location while time moves. Return cycles a few reference towns.
const towns = [
  ['Reykjavík', 64.15, -21.94], ['Ísafjörður', 66.07, -23.12],
  ['Akureyri', 65.68, -18.1], ['Húsavík', 66.04, -17.34],
  ['Egilsstaðir', 65.27, -14.4], ['Höfn', 64.25, -15.21],
  ['Vík', 63.42, -19.01], ['Selfoss', 63.93, -20.99],
  ['Keflavík', 64, -22.56], ['Stykkishólmur', 65.08, -22.73]
];
let town = 0;

function selectLocation(point) {
  location = point;
  probe.hidden = !location;
  if (!location) return;
  const {lon, lat} = location;
  const city = towns.find(([, north, east]) => Math.hypot(north - lat, (east - lon) * .42) < .15);
  $('#label strong').textContent = city ? city[0] : lat.toFixed(2) + '° N  ' + (-lon).toFixed(2) + '° O';
  updateConditions();
  positionPin();
  // Replay the reveal only on a new pin, never when the forecast changes.
  for (const animation of probe.getAnimations({subtree: true})) animation.currentTime = 0;
}

function updateConditions() {
  if (!location) return;
  const {lon, lat} = location;
  const chance = 'Probabilitat ' + conditions(at(selected.values, lon, lat)).toLowerCase();
  const sky = Math.round(at(selected.clouds, lon, lat)) + '% de núvols  ·  Kp ' +
    selected.k.toFixed(1).replace('.', ',');
  if ($('#label span').textContent !== chance) $('#label span').textContent = chance;
  if ($('#label small').textContent !== sky) $('#label small').textContent = sky;
}

function positionPin() {
  if (!location) return;
  const [x, y] = project(location, view, tilt);
  const half = label.offsetWidth / 2 + 10;
  const below = controls.offsetTop - y - label.offsetHeight - 22;
  const above = below < 24;
  const room = above ? y - label.offsetHeight - 22 : below;
  const south = project({x: 0, y: .34}, view, tilt)[1];
  const stem = above ? 48 : Math.max(56, south - y + 10);
  probe.style.left = x + 'px';
  probe.style.top = y + 'px';
  probe.classList.toggle('above', above);
  probe.style.setProperty('--stem', Math.max(8, Math.min(room, stem)) + 'px');
  label.style.left = 2.5 + clamp(x, half, view.clientWidth - half) - x + 'px';
}

// Lock each gesture to its starting region. A drag on the island changes
// elevation only, even when it finishes over the time control.
let gesture, hold, ignoreClick = false;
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
  ignoreClick = true;
  controls.classList.add('scrubbing');
}
function seekPosition(position, length) {
  scrub(Math.round(end * clamp((position - 12) / Math.max(1, length - 24))));
}
view.addEventListener('pointerdown', e => {
  if (dialog.open || e.button !== 0) return;
  clearGesture();
  if (!e.isPrimary) return;
  ignoreClick = false;
  const bottom = controls.contains(e.target);
  const kind = bottom ? 'time' : atSide(e.clientX) ? 'side' : 'tilt';
  gesture = {id: e.pointerId, x: e.clientX, y: e.clientY, kind, moving: false};
  const onDate = readout.contains(e.target);
  (onDate ? readout : view).setPointerCapture(e.pointerId);
  if (kind !== 'tilt') hold = setTimeout(revealScrubber, onDate ? 200 : 115);
  if (bottom && !onDate) seekPosition(e.clientX, view.clientWidth);
});
function follow(e) {
  if (!gesture && e.pointerType === 'mouse' && e.target === canvas) {
    canvas.style.cursor = atSide(e.clientX) ? 'ns-resize' : 'grab';
  }
  if (gesture?.id !== e.pointerId) return;
  const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
  if (!gesture.moving) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
    if (gesture.kind !== 'time' && Math.abs(dx) > Math.abs(dy)) {
      clearGesture();
      return;
    }
    gesture.moving = true;
    if (gesture.kind === 'tilt') canvas.style.cursor = 'grabbing';
    else revealScrubber();
  }
  if (gesture.kind === 'tilt') {
    targetTilt = clamp(targetTilt + dy / Math.min(260, view.clientHeight * .32), -1, 1);
    gesture.y = e.clientY;
    schedule();
  } else if (gesture.kind === 'side') {
    seekPosition(view.clientHeight - e.clientY, view.clientHeight);
  } else {
    seekPosition(e.clientX, view.clientWidth);
  }
}
function release(e) {
  if (gesture?.id !== e.pointerId) return;
  if (e.type === 'pointerup') {
    follow(e);
    if (gesture && !gesture.moving && gesture.kind !== 'time' && !ignoreClick) {
      selectLocation(pick(map, view, e.clientX, e.clientY, tilt));
    }
  }
  clearGesture();
}
view.addEventListener('pointermove', follow);
view.addEventListener('pointerup', release);
view.addEventListener('pointercancel', release);
view.addEventListener('lostpointercapture', release);
window.addEventListener('blur', clearGesture);

document.addEventListener('keydown', e => {
  if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('button, a')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) {
      touched = true;
      setPlaying(!playing);
    }
    return;
  }
  if (e.key === 'Escape') {
    selectLocation(null);
    return;
  }
  if (e.target !== canvas) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home') {
    e.preventDefault();
    targetTilt = e.key === 'Home' ? 0 : clamp(targetTilt + (e.key === 'ArrowUp' ? -.15 : .15), -1, 1);
    schedule();
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    const [,lat,lon] = towns[town++ % towns.length];
    selectLocation({lat, lon, x: (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68, y: (64.94 - lat) / 4.68});
  }
});

apply(initial);
canvas.parentElement.removeAttribute('data-poster');
resize();
refresh();
setInterval(refresh, 5 * 60000);
