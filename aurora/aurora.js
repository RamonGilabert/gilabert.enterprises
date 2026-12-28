import {field, at, clamp, forecast, validForecast, HOUR, HOURS} from './forecast.js';
import {landscape, renderer, update, pick, project} from './cloud.js?v=546b3bedc99a';

const $ = selector => document.querySelector(selector);
const canvas = $('#island'), range = $('input'), pause = $('#pause'), info = $('#info');
const dialog = $('dialog'), probe = $('#probe');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const day = new Intl.DateTimeFormat('ca', {day:'numeric', month:'short', timeZone:'UTC'});
const clock = time => new Date(time).toISOString().slice(11, 16);
const stamp = time => day.format(time) + ' ' + new Date(time).getUTCFullYear() + ', ' + clock(time) + ' UTC';
const cache = 'aurora.forecast.1';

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
  $('#controls').hidden = false;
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
  update(map, selected.values);
  $('#date').textContent = day.format(selected.time);
  $('time').dateTime = new Date(selected.time).toISOString();
  $('time').textContent = clock(selected.time);
  range.setAttribute('aria-valuetext', stamp(selected.time) + '. Probabilitat mitjana ' +
    conditions(average(selected.values)).toLowerCase());
  showLocation();
  schedule();
}

function setPlaying(on) {
  playing = on;
  probe.setAttribute('aria-live', playing ? 'off' : 'polite');
  info.hidden = playing;
  pause.hidden = !playing;
  if (on && minute >= end) seek(0);
  schedule();
}

function scrub(value) {
  touched = true;
  opening = 1;
  if (playing) setPlaying(false);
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
pause.addEventListener('click', () => setPlaying(false));

function schedule() {
  if (!frame && !document.hidden && !dialog.open) frame = requestAnimationFrame(draw);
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
  opening = reduced.matches ? 1 : Math.min(1, opening + dt / 1.8);
  scene.draw(elapsed, opening * opening * (3 - 2 * opening));
  frame = 0;
  if (playing || !reduced.matches) schedule();
}

function resize() {
  scene.resize();
  showLocation();
  schedule();
}
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  last = 0;
  if (!document.hidden) {
    refresh();
    schedule();
  }
});
reduced.addEventListener('change', schedule);
info.addEventListener('click', () => dialog.showModal());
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

function showLocation() {
  if (!location) {
    probe.hidden = true;
    return;
  }
  const {lon, lat} = location;
  const [x, y] = project(location, canvas);
  if (x < 0 || x > canvas.clientWidth || y < 0 || y > canvas.clientHeight - 60) {
    probe.hidden = true;
    return;
  }
  const city = towns.find(([, north, east]) => Math.hypot(north - lat, (east - lon) * .42) < .15);
  $('#label strong').textContent = city ? city[0] : lat.toFixed(2) + '° N  ' + (-lon).toFixed(2) + '° O';
  $('#label span').textContent = 'Probabilitat ' + conditions(at(selected.values, lon, lat)).toLowerCase();
  $('#label small').textContent = Math.round(at(selected.clouds, lon, lat)) + '% de núvols  ·  Kp ' +
    selected.k.toFixed(1).replace('.', ',');
  probe.hidden = false;
  probe.style.left = x + 'px';
  probe.style.top = y + 'px';
  const portrait = canvas.clientHeight > 1.55 * canvas.clientWidth;
  probe.classList.toggle('below', y < 140 || (portrait && y > canvas.clientHeight * .45 && y < canvas.clientHeight - 290));
  probe.style.setProperty('--stem', portrait ? '72px' : '38px');
  const half = $('#label').offsetWidth / 2 + 10;
  $('#label').style.left = 3 + clamp(x, half, canvas.clientWidth - half) - x + 'px';
}

// The bottom uses a native range input. Vertical edge drags work on
// either side, leaving taps for location selection and the camera fixed.
let gesture;
function atSide(x) {
  const width = canvas.clientWidth;
  return Math.min(x, width - x) < clamp(width * .055, 32, 76);
}
function clearGesture() {
  gesture = null;
  $('#controls').classList.remove('scrubbing');
}
canvas.addEventListener('pointerdown', e => {
  clearGesture();
  if (e.button !== 0 || !e.isPrimary) return;
  gesture = {id: e.pointerId, x: e.x, y: e.y, edge: atSide(e.x), moving: false};
  canvas.setPointerCapture(e.pointerId);
});
function follow(e) {
  if (!gesture && e.pointerType === 'mouse') canvas.style.cursor = atSide(e.x) ? 'ns-resize' : '';
  if (gesture?.id !== e.pointerId) return;
  if (!gesture.moving) {
    const dx = Math.abs(e.x - gesture.x), dy = Math.abs(e.y - gesture.y);
    if (Math.max(dx, dy) < 6) return;
    if (!gesture.edge || dx > dy) {
      gesture = null;
      return;
    }
    gesture.moving = true;
    $('#controls').classList.add('scrubbing');
  }
  const position = clamp((e.y - 12) / Math.max(1, canvas.clientHeight - 24));
  const value = Math.round(end * (1 - position));
  if (playing || value !== minute) scrub(value);
}
canvas.addEventListener('pointermove', follow);
function release(e) {
  if (gesture?.id !== e.pointerId) return;
  if (e.type === 'pointerup') {
    follow(e);
    if (gesture && !gesture.moving) {
      location = pick(map, canvas, e.offsetX, e.offsetY);
      showLocation();
    }
  }
  clearGesture();
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('lostpointercapture', release);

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
    location = null;
    showLocation();
    return;
  }
  if (e.key === 'Enter' && e.target === canvas) {
    e.preventDefault();
    const [,lat,lon] = towns[town++ % towns.length];
    location = {lat, lon, x: (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68, y: (64.94 - lat) / 4.68};
    showLocation();
  }
});

apply(initial);
canvas.parentElement.removeAttribute('data-poster');
resize();
refresh();
setInterval(refresh, 5 * 60000);
