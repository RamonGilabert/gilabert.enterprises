import {field, at, clamp, forecast, validForecast, HOUR, HOURS} from './forecast.js';
import {landscape, stars, renderer, bounds, update, pick, project} from './cloud.js';

const $ = selector => document.querySelector(selector);
const canvas = $('#island'), range = $('input'), play = $('#play');
const dialog = $('dialog'), probe = $('#probe');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const origin = {tilt: .91, yaw: -.054, zoom: 1};
const view = {...origin};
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
const areas = map.inland.filter((p, i) => i % 200 === 0);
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
  const bars = document.createDocumentFragment();
  const samples = [];
  for (let i = 0; i <= HOURS * 2; i++) {
    const hour = i / 2;
    const {values} = field(data, hour);
    samples.push(values);
    const mean = average(values);
    if (mean > highest) {
      highest = mean;
      best = hour;
    }
    const level = Math.sqrt(mean) * (1.42 - .42 * mean);
    const bar = document.createElement('i');
    bar.style.height = (i % 6 ? 6 : 11) + 28 * level + 'px';
    bar.style.color = 'rgb(' + (83 + 10 * level) + ',' + (95 + 160 * level) + ',' + (114 + 114 * level) + ')';
    bars.appendChild(bar);
  }
  bounds(map, samples);
  $('#bars').replaceChildren(bars);
  const until = data.start + HOURS * HOUR;
  $('#ends span:first-child').textContent = day.format(data.start) + ' · ' + clock(data.start);
  $('#ends span:last-child').textContent = day.format(until) + ' · ' + clock(until);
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
  $('#marker').style.left = minute / end * 100 + '%';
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
  play.classList.toggle('playing', on);
  play.setAttribute('aria-label', on ? 'Atura la previsió' : 'Reprodueix la previsió');
  if (on && minute >= end) seek(0);
  schedule();
}

function scrub(value) {
  touched = true;
  opening = 1;
  setPlaying(false);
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
play.addEventListener('click', () => {
  touched = true;
  setPlaying(!playing);
});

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
  scene.draw(view, elapsed, opening * opening * (3 - 2 * opening));
  frame = 0;
  if (playing || (!reduced.matches && selected.values.some(v => v > .006))) schedule();
}

function resize() {
  stars($('#sky'));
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
$('#info').addEventListener('click', () => {
  setPlaying(false);
  dialog.showModal();
});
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
  const [x, y] = project(location, view, canvas);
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

function move(yaw, tilt, zoom = view.zoom) {
  view.yaw += yaw;
  view.tilt = clamp(view.tilt + tilt, 0, 1.38);
  view.zoom = clamp(zoom, .65, 2.4);
  showLocation();
  schedule();
}

function reset() {
  location = null;
  Object.assign(view, origin);
  showLocation();
  schedule();
}

const pointers = new Map();
let down, distance, tap;
function span() {
  const [a, b] = pointers.values();
  return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
}

canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, e);
  down = pointers.size === 1 ? e : null;
  if (pointers.size === 2) distance = span();
});
canvas.addEventListener('pointermove', e => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  pointers.set(e.pointerId, e);
  if (pointers.size === 2) {
    const d = span();
    move(0, 0, view.zoom * d / distance);
    distance = d;
  } else if (pointers.size === 1) {
    if (down && Math.hypot(e.x - down.x, e.y - down.y) < 5) return;
    down = null;
    move((e.x-prev.x) * .008, (e.y-prev.y) * .006);
  }
});

function release(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (down && e.type === 'pointerup') {
    if (tap && e.timeStamp - tap.timeStamp < 320 && Math.hypot(e.x - tap.x, e.y - tap.y) < 24) {
      reset();
      tap = null;
    } else {
      tap = e;
      location = pick(map, view, canvas, e.offsetX, e.offsetY);
      showLocation();
    }
  }
  down = null;
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('lostpointercapture', release);
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  move(0, 0, view.zoom * Math.exp(-clamp(e.deltaY * .001, -.25, .25)));
}, {passive: false});

document.addEventListener('keydown', e => {
  if (dialog.open || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('button, a')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) play.click();
    return;
  }
  if (e.key === 'Escape') {
    location = null;
    showLocation();
    return;
  }
  if (e.target === range) return;
  switch (e.key) {
    case 'Home': case '0': reset(); break;
    case 'ArrowLeft': move(-.12, 0); break;
    case 'ArrowRight': move(.12, 0); break;
    case 'ArrowUp': move(0, -.09); break;
    case 'ArrowDown': move(0, .09); break;
    case '+': case '=': move(0, 0, view.zoom * 1.1); break;
    case '-': move(0, 0, view.zoom / 1.1); break;
    case 'Enter': {
      const [,lat,lon] = towns[town++ % towns.length];
      location = {lat, lon, x: (lon + 19) * Math.cos(lat * Math.PI / 180) / 4.68, y: (64.94 - lat) / 4.68, z: 0};
      showLocation();
      break;
    }
    default: return;
  }
  e.preventDefault();
});

apply(initial);
canvas.parentElement.removeAttribute('data-poster');
resize();
refresh();
setInterval(refresh, 5 * 60000);
