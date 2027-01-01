import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {at, bulletin, conditions, currentMinute, field, forecast, HOUR, HOURS, prepare, validForecast} from './forecast.js';
import {advanceSweep, drift, particles, pickLight, sky, update} from './cloud.js';
import {anchor, appleMapsURL, clearerAbove, dragTilt, focus, interpolate, maxZoom, minZoom, overview, pan, pick, project, projection, tilt, zoomAt} from './view.js';
import {afterglow} from './paint.js';

const archive = JSON.parse(readFileSync(new URL('./archive.json', import.meta.url)));
const midnight = Date.UTC(2026, 11, 31);
const skies = Array.from({length: 77}, (_, i) => ({
  hourly: {
    time: Array.from({length: 72}, (_, h) => (midnight + h * HOUR) / 1000),
    cloud_cover: Array(72).fill(i)
  }
}));
const kp = Array.from({length: 24}, (_, i) => ({
  time_tag: new Date(midnight + 3 * i * HOUR).toISOString().slice(0, 19), kp: i % 9
}));

test('now follows the UTC minute across midnight and stays within an archived forecast', () => {
  const start = Date.UTC(2026, 11, 31, 23);
  const nextYear = Date.UTC(2027, 0, 1);
  assert.equal(currentMinute(start, start - 1), 0);
  assert.equal(currentMinute(start, start), 0);
  assert.equal(currentMinute(start, start + 38 * 60000 - 1), 37);
  assert.equal(currentMinute(start, nextYear - 1), 59);
  assert.equal(currentMinute(start, nextYear), 60);
  assert.equal(currentMinute(nextYear, nextYear), 0);
  const now = archive.start + 27 * HOUR + 125000;
  assert.equal(field(archive, currentMinute(archive.start, now) / 60).time, now - 5000);
  assert.equal(currentMinute(archive.start, nextYear), HOURS * 60);
});

test('UTC hours, three-hour activity blocks and interpolation cross New Year', () => {
  const data = prepare(midnight + 2.75 * HOUR, kp, skies);
  assert.equal(data.start, midnight + 2 * HOUR);
  assert.equal(data.hours.length, 49);
  assert.equal(field(data, 0).k, 0);
  assert.equal(field(data, .5).k, .5);
  assert.equal(field(data, 1).k, 1);
  assert.equal(field(data, HOURS).time, Date.UTC(2027, 0, 2, 2));
  assert.equal(field(data, 48.01).time, field(data, 48).time);
});

const table = `:Issued: 2026 Dec 31 1230 UTC
NOAA Kp index breakdown Dec 31-Jan 02 2027

            Dec 31    Jan 01     Jan 02
00-03UT       1.33      5.00 (G1)  3.67
03-06UT       1.67      4.00       2.67
06-09UT       1.67      1.33       2.33
09-12UT       1.33      1.33       2.33
12-15UT       0.67      1.67       2.33
15-18UT       0.67      1.67       2.33
18-21UT       1.67      1.67       2.00
21-00UT       1.67      1.33       2.00`;

test('the NOAA bulletin fills missing blocks only, including across New Year', async t => {
  const rows = bulletin(table);
  assert.equal(rows.length, 24);
  assert.deepEqual(rows[8], {time_tag: '2027-01-01T00:00:00.000Z', kp: 5});
  for (const bad of ['Jan 01', '03-06UT', '1.33']) assert.deepEqual(bulletin(table.replace(bad, 'x')), []);
  let main = kp;
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('open-meteo.com')) return Response.json(skies);
    if (url.includes('index-forecast.json')) return Response.json(main);
    if (url.endsWith('3-day-forecast.txt')) {
      requests++;
      return new Response(table);
    }
    return Response.json({});
  });
  const full = await forecast(midnight);
  assert.equal(requests, 0);
  main = kp.slice(8);
  const merged = await forecast(midnight);
  assert.equal(requests, 1);
  assert.equal(merged.hours[0].k, 1.33);
  assert.equal(merged.hours[23].k, 1.67);
  assert.deepEqual(merged.hours.slice(24), full.hours.slice(24));
  assert.ok(validForecast(merged));
});

test('the 11 by 7 weather grid runs east, then north and clamps at the coast', () => {
  const data = prepare(midnight, kp, skies);
  const {clouds} = field(data, 0);
  assert.equal(at(clouds, -24.8, 63.1), 0);
  assert.equal(at(clouds, -13.2, 66.7), 76);
  assert.ok(Math.abs(at(clouds, -23.68, 63.75) - 6) < 1e-8);
  assert.equal(at(clouds, -19, 65), 38);
});

test('Apple Maps receives the selected coordinates even under a rounded label or nearby town name', () => {
  const point = {lat: 64.14871973, lon: -21.93813487};
  for (const name of ['Reykjavík', '64.15° N  21.94° O']) {
    const url = new URL(appleMapsURL(point, name));
    assert.equal(url.origin + url.pathname, 'https://maps.apple.com/place');
    assert.equal(url.searchParams.get('coordinate'), '64.14871973,-21.93813487');
    assert.equal(url.searchParams.get('name'), name);
  }
});

test('the oblique view keeps the coastline readable and pin targets aligned at every scale', () => {
  const north = {x: -.23, y: -.22}, south = {x: -.23, y: .16};
  const map = {points: [north, south]};
  for (const [clientWidth, clientHeight] of [[1280, 800], [390, 844], [844, 378]]) {
    const frame = {clientWidth, clientHeight};
    const [x, y] = project(north, frame);
    const [east, bottom] = project(south, frame);
    const [center] = project({x: 0, y: 0}, frame);
    assert.equal(x, east);
    assert.ok(x > 0 && x < center);
    assert.ok(y > 0 && bottom < clientHeight);
    const depth = (bottom - y) / (south.y - north.y);
    const scale = (center - x) / -north.x;
    assert.ok(depth > scale * .6 && depth < scale * .75);
    assert.equal(pick(map, frame, x + 2, y - 1), north);
    assert.equal(pick(map, frame, x - 1, bottom + 2), south);
    assert.equal(pick(map, frame, 0, 0), undefined);
    for (const point of [north, south]) {
      for (const zoom of [1.25, 2, 3.35, 4]) {
        const camera = focus(point, zoom);
        const [u, v] = project(point, frame, camera);
        assert.ok(u > 0 && u < clientWidth && v > 0 && v < clientHeight);
        assert.equal(pick(map, frame, u, v, camera), point);
      }
    }
  }
});

test('dragging up reveals the profile, dragging down reveals the overhead view', () => {
  for (const [clientWidth, clientHeight] of [[390,844], [844,390], [1280,800]]) {
    const frame = {clientWidth, clientHeight};
    const start = focus({x: -.08, y: .14}, 2);
    const up = dragTilt(start, frame, 100, 70);
    const down = dragTilt(start, frame, 100, 130);
    assert.ok(up.pitch < start.pitch && down.pitch > start.pitch);
    assert.deepEqual(dragTilt(start, frame, clientHeight, 0), tilt(start, -Math.PI));
    assert.deepEqual(dragTilt(start, frame, 0, clientHeight), tilt(start, Math.PI));
    assert.deepEqual(dragTilt(start, frame, 100, 100), start);
  }
});

test('tilt reaches a true side profile and a true overhead view without moving the pivot', () => {
  const frame = {clientWidth: 390, clientHeight: 844};
  const center = {x: 0, y: 0}, east = {x: .2, y: 0}, south = {x: 0, y: .2};
  const [x, y] = project(center, frame);
  const flat = tilt(overview, -Math.PI), top = tilt(overview, Math.PI);
  assert.equal(flat.pitch, 0);
  assert.equal(top.pitch, Math.PI / 2);
  assert.deepEqual(project(south, frame, flat), [x, y]);
  assert.deepEqual(project(east, frame, flat), project(east, frame));
  assert.equal(projection(390, 844, top).vertical, 0);
  assert.ok(Math.abs((project(south, frame, top)[1]-y) - (project(east, frame, top)[0]-x)) < 1e-8);
  for (const camera of [flat, top, interpolate(flat, top, .5)]) {
    assert.deepEqual(project(center, frame, camera), [x,y]);
  }
});

test('tilt keeps every longitude fixed, even with an off-centre zoom', () => {
  for (const [clientWidth, clientHeight] of [[390,844], [844,390], [1280,800]]) {
    const frame = {clientWidth, clientHeight};
    for (const start of [overview, focus({x: -.2, y: .1}, 3)]) {
      for (const point of [{x: .18, y: -.22}, {x: -.24, y: .15}]) {
        const [x] = project(point, frame, start);
        for (let n = 0; n <= 24; n++) {
          const camera = tilt(start, Math.PI*n/48 - start.pitch);
          assert.equal(project(point, frame, camera)[0], x);
        }
      }
    }
    const top = tilt(overview, Math.PI);
    assert.ok(project({x: 0, y: -.347}, frame, top)[1] > 0);
    assert.ok(project({x: 0, y: .352}, frame, top)[1] < clientHeight*.87);
  }
});

test('picking and zooming follow the coast at all elevations', () => {
  const place = {x: .18, y: -.11};
  const map = {points: [place, {x: -.23, y: .2}]};
  for (const [clientWidth, clientHeight] of [[390,844], [844,390], [1280,800]]) {
    const frame = {clientWidth, clientHeight};
    for (const delta of [-1, -.65, .25, 1]) {
      const start = tilt(overview, delta);
      const [x, y] = project(place, frame, start);
      const {x: u, y: v} = anchor(map, frame, start, x, y);
      const end = zoomAt(frame, start, u, v, 3);
      for (const camera of [start, interpolate(start, end, .3), end]) {
        const [px, py] = project(place, frame, camera);
        assert.ok(Math.hypot(px-x, py-y) < 1e-8);
        assert.equal(pick(map, frame, x, y, camera), place);
      }
      const reset = zoomAt(frame, end, x, y, 1);
      assert.deepEqual(project(place, frame, reset), [x, y]);
      assert.equal(reset.pitch, start.pitch);
    }
  }
});

test('pinch and wheel zoom preserve the pointer anchor even between animation frames', () => {
  const place = {x: -.26, y: .16};
  const map = {points: [place, {x: .34, y: -.22}]};
  for (const [clientWidth, clientHeight] of [[1280, 800], [390, 844], [844, 378]]) {
    const frame = {clientWidth, clientHeight};
    const [x, y] = project(place, frame);
    assert.deepEqual(anchor(map, frame, overview, x+1, y+1), {x: x+1, y: y+1});
    assert.deepEqual(anchor(map, frame, overview, 0, clientHeight), {x, y});
    const goal = zoomAt(frame, overview, x, y, 100);
    assert.equal(goal.zoom, maxZoom);
    assert.deepEqual(zoomAt(frame, goal, x, y, 1), overview);
    assert.deepEqual(zoomAt(frame, goal, x, y, .2), {...overview, zoom: minZoom});
    for (let i = 0; i <= 20; i++) {
      const camera = interpolate(overview, goal, i/20);
      const [u, v] = project(place, frame, camera);
      assert.ok(Math.hypot(u-x, v-y) < 1e-8);
      assert.equal(pick(map, frame, x, y, camera), place);
    }
  }
});

test('pulling back past the opening view preserves tilt and keeps the pin on the coast', () => {
  const place = {x: -.155, y: .252};
  const map = {points: [place]};
  for (const [clientWidth, clientHeight] of [[1160, 744], [390, 844], [844, 390]]) {
    const frame = {clientWidth, clientHeight};
    for (const delta of [-Math.PI, 0, Math.PI]) {
      const start = tilt(overview, delta);
      const [x, y] = project(place, frame, start);
      const close = focus(place, 2, start);
      const wide = zoomAt(frame, close, x, y, .1);
      assert.equal(wide.zoom, .5);
      assert.equal(wide.pitch, start.pitch);
      assert.equal(pan(frame, wide, 36, 60), wide);
      const [cx, cy] = project(overview, frame, start);
      const [u, v] = project(place, frame, wide);
      assert.ok(Math.hypot(u - (x + cx)/2, v - (y + cy)/2) < 1e-8);
      assert.equal(pick(map, frame, u, v, wide), place);
      assert.deepEqual(zoomAt(frame, wide, u, v, 1), start);
    }
  }
});

test('a zoomed drag moves the island and the pin by the finger distance at any pitch', () => {
  const place = {x: -.11, y: -.08};
  for (const [clientWidth, clientHeight] of [[390,844], [844,390], [1280,800]]) {
    const frame = {clientWidth, clientHeight};
    for (const pitch of [0, .00001, .22, overview.pitch, Math.PI/2]) {
      const first = tilt(overview, pitch - overview.pitch);
      assert.equal(pan(frame, first, 120, -40), first);
      const start = focus(place, 2.5, first);
      const [x, y] = project(place, frame, start);
      const end = pan(frame, start, 44, -32);
      assert.equal(end.zoom, start.zoom);
      assert.equal(end.pitch, start.pitch);
      for (const t of [0, .35, 1]) {
        const camera = interpolate(start, end, t);
        const [u, v] = project(place, frame, camera);
        assert.ok(Math.hypot(u - x - 44*t, v - y + 32*t) < 1e-8);
        assert.equal(pick({points:[place]}, frame, u, v, camera), place);
      }
      const back = pan(frame, end, -44, 32);
      const [u, v] = project(place, frame, back);
      assert.ok(Math.hypot(u-x, v-y) < 1e-8);
      assert.deepEqual(zoomAt(frame, end, x, y, 1), first);
    }
  }
});

test('a pinch can travel with its midpoint after a pan, including in profile', () => {
  const frame = {clientWidth:390, clientHeight:844};
  const point = {x: -.06, y: -.24};
  for (const delta of [-1, -.5, 0, 1]) {
    const start = focus(point, 2, tilt(overview, delta));
    const camera = pan(frame, start, 21, 26);
    const [x, y] = project(point, frame, camera);
    const end = pan(frame, zoomAt(frame, camera, x, y, 3), 31, -17);
    const [u, v] = project(point, frame, end);
    assert.ok(Math.hypot(u-x-31, v-y+17) < 1e-8);
    assert.equal(end.pitch, start.pitch);
  }
});

test('a lifted profile stays on screen on rotation and drags from its visible position', () => {
  const tall = {clientWidth:390, clientHeight:844};
  const wide = {clientWidth:844, clientHeight:390};
  const point = {x:0, y:0};
  const flat = focus(point, maxZoom, tilt(overview, -Math.PI));
  for (const sign of [-1, 1]) {
    const moved = pan(tall, flat, 0, sign * 400);
    const [, y] = project(point, wide, moved);
    assert.ok(y > 0 && y < wide.clientHeight * .85);
    const [, back] = project(point, wide, pan(wide, moved, 0, -sign * 9));
    assert.ok(Math.abs(back - y + sign * 9) < 1e-8);
  }
});

test('extreme drags stay near the coast, and reversing direction responds immediately', () => {
  const frame = {clientWidth:1180, clientHeight:780};
  const start = focus({x:0, y:0}, maxZoom, tilt(overview, Math.PI));
  for (const dx of [-1, 1]) {
    const coast = dx === 1 ? {x:-.34, y:.22} : {x:.36, y:.1};
    const end = pan(frame, start, dx * 5000, -5000);
    const [x, y] = project(coast, frame, end);
    assert.ok(x > 0 && x < frame.clientWidth && y > 0 && y < frame.clientHeight);
    const stuck = pan(frame, end, dx * 400, -400);
    assert.deepEqual(project(coast, frame, stuck), [x, y]);
    const [u, v] = project(coast, frame, pan(frame, stuck, -dx * 11, 7));
    assert.ok(Math.hypot(u-x+dx*11, v-y-7) < 1e-8);
  }
});

test('zoom crops offscreen points and leaves the marker over the selected ground', () => {
  const p = {x: .28, y: .1, lat: 64.5, lon: -16, ground: true,
    phase: 0, seed: .5, speed: .02, drift: 0, light: 1, radius: 1, wave: 0};
  const camera = focus(p, 3);
  const frame = {clientWidth: 390, clientHeight: 844};
  const map = {points: [{...p, x: -.35}, p]};
  const out = new Float32Array(12);
  update(map, Array(77).fill(.75));
  const used = particles(map, out, 780, 1688, 1, 1, {padY: 224, camera});
  assert.equal(used, 6);
  const [x, y] = project(p, frame, camera);
  assert.ok(Math.abs(out[0] / 2 - x) < .001);
  assert.ok(Math.abs((out[1] - 224) / 2 - y) < .001);
});

test('ice silver turns green with the forecast, with a matching tint at the source', () => {
  const p = {x: .1, y: .1, lat: 64.5, lon: -18, phase: 0, seed: .5,
    speed: .02, drift: 0, light: 1, radius: 1, wave: 0};
  const map = {points: [p, {...p, ground: true}]};
  const render = chance => {
    update(map, Array(77).fill(chance));
    const data = new Float32Array(12);
    particles(map, data, 390, 844, 0, 1);
    return data;
  };
  const silver = render(0), green = render(.45);
  assert.ok(silver[4] > silver[3] && silver[10] > silver[9]);
  assert.ok(green[3] > 1.5 * green[4] && green[3] > green[2]);
  assert.ok(green[9] > green[10] && green[9] > green[8]);
  assert.equal(green[7], silver[7]);
  assert.ok(green[1] < silver[1]);
  assert.deepEqual(render(0), silver);
});

test('green light scatters upward, stays in its own column and clears on a time change', () => {
  const glow = afterglow(60, 200);
  const at = (col, row) => glow.pixels[(row*glow.width + col)*4 + 1];
  glow.draw([31.5, 152.5, 15, 350, 115, 2]);
  assert.ok(at(10, 30) > at(10, 28) && at(10, 28) > 0);
  assert.equal(at(10, 32), 0);
  assert.equal(at(7, 30), 0);
  glow.draw([31.5, 152.5, 15, 350, 115, 2], 0);
  assert.ok(at(10, 30) > 0);
  assert.equal(at(10, 28), 0);
  glow.draw([31.5, 152.5, 139, 163, 172, 2]);
  assert.equal(at(10, 30), 0);
  assert.equal(at(10, 28), 0);
});

test('only the island pass contributes a glow, leaving sky points sharp', () => {
  const glow = afterglow(60, 200);
  const source = [10.5, 152.5, 15, 350, 115, 2];
  const sky = [40.5, 152.5, 15, 350, 115, 2];
  const land = glow.draw(source).slice();
  assert.deepEqual(glow.draw([...source, ...sky], 1, source.length), land);
  assert.notDeepEqual(glow.draw([...source, ...sky]), land);
});

test('a tilting aurora stays above its pin and collapses onto it from overhead', () => {
  const p = {x: .17, y: -.04, lat: 65.1, lon: -17, phase: .3, seed: .86,
    speed: .02, drift: 0, light: 1, radius: 1, wave: 0};
  const map = {points: [p, {...p, ground: true}]};
  update(map, Array(77).fill(.95));
  const frame = {clientWidth: 1200, clientHeight: 630};
  const out = new Float32Array(12);
  for (const zoom of [1, 1.5, 2, 4]) {
    for (const delta of [-1, -.6, 0, .4, 1]) {
      const camera = tilt(focus(p, zoom), delta);
      const transform = projection(1200, 630, camera);
      const used = particles(map, out, 1200, 630, 0, 1, {transform});
      assert.equal(used, 12);
      const [x, y] = project(p, frame, camera);
      assert.ok(Math.hypot(out[6] - x, out[7] - y) < .001);
      assert.equal(out[0], out[6]);
      if (camera.pitch === Math.PI / 2) assert.equal(out[1], out[7]);
      else assert.ok(out[1] > 0 && out[1] < out[7]);
    }
  }
});

test('the probability label favours open space and avoids bright columns above a pin', () => {
  const frame = {clientWidth: 390, clientHeight: 844};
  const place = {x: -.12, y: -.1};
  const camera = focus(place, 2);
  const lower = {x: -.12, y: .13, ground: true, light: 1, glow: 0};
  const upper = {...lower, y: -.33};
  const plume = {...lower, y: -.10, ground: false, lift: .3, seed: .5, glow: .8};
  const above = (...points) => clearerAbove({points}, place, frame, camera, 174, 60);
  assert.equal(above(), false);
  const cluster = Array(30).fill(lower);
  assert.equal(above(...cluster), true);
  assert.equal(above(...cluster, ...Array(30).fill(upper)), false);
  assert.equal(above(...cluster, ...Array(30).fill(plume)), false);
  assert.equal(above(...cluster, ...Array(30).fill({...upper, x: .23})), true);
});

test('the ground stays fixed as lights rise vertically, including under mobile browser bars', () => {
  const point = {x: .1, y: .05, lat: 64.7, lon: -18,
    phase: .3, seed: .75, speed: .02, drift: 0, light: 1, radius: 1, wave: 1.3};
  const map = {points: [point, {...point, ground: true}]};
  const out = new Float32Array(12);
  const [x, y] = project(point, {clientWidth: 390, clientHeight: 844});
  for (const [padX, padY] of [[0, 0], [40, 112]]) {
    for (const t of [0, 7, 25]) {
      let last = Infinity;
      for (const chance of [0, .03, .15, .45, .8, 1]) {
        update(map, Array(77).fill(chance));
        particles(map, out, 390, 844, t, 1, {padX, padY});
        assert.ok(Math.abs(out[6] - x - padX) < .001);
        assert.ok(Math.abs(out[7] - y - padY) < .001);
        assert.equal(out[0], out[6]);
        if (!chance) assert.equal(out[1], out[7]);
        assert.ok(out[1] < last && out[1] > padY);
        last = out[1];
      }
    }
  }
});

test('weak forecasts stay low and pale, then brighten continuously into the high range', () => {
  const point = {lat: 64.6, lon: -18};
  const map = {points: [point]};
  assert.deepEqual([0, .0399, .04, .1999, .2, .3999, .4, .6499, .65, 1].map(conditions),
    ['Molt baixa', 'Molt baixa', 'Baixa', 'Baixa', 'Moderada', 'Moderada', 'Alta', 'Alta', 'Molt alta', 'Molt alta']);
  let lift = -1, glow = -1;
  for (let n = 0; n <= 8192; n++) {
    const chance = n / 8192;
    update(map, Array(77).fill(chance));
    assert.equal(point.chance, chance);
    assert.ok(point.lift > lift && point.glow > glow);
    if (n) assert.ok(point.lift - lift < .001 && point.glow - glow < .001);
    if (chance < .2) assert.ok(point.lift < .1 && point.glow < .05);
    if (chance >= .4) assert.ok(point.lift > .5 && point.glow > .6);
    lift = point.lift;
    glow = point.glow;
  }
  assert.equal(lift, 1);
  assert.equal(glow, 1);
});

test('a tap through a bright curtain selects its actual source instead of the cloudy ground behind it', () => {
  const front = {x: 0, y: .2, lat: 64, lon: -19, phase: 0, seed: .5,
    speed: .02, drift: 0, light: 1, radius: 1, wave: 0};
  const back = {...front, ground: true, lat: 66, y: -.23};
  const map = {points: [front, back]};
  const values = Array.from({length: 77}, (_, i) => i < 33 ? .65 : .01);
  const frame = {clientWidth: 1280, clientHeight: 800};
  const out = new Float32Array(12), sources = [];
  const {dy, depth} = projection(1280, 800);
  update(map, values);
  particles(map, out, 1280, 800, 0, 1, {sources});
  const x = out[0], y = out[1];
  back.y = (y - dy) / depth;
  particles(map, out, 1280, 800, 0, 1, {sources});
  assert.equal(pick(map, frame, x, y), back);
  assert.equal(conditions(back.chance), 'Molt baixa');
  assert.equal(pickLight(sources, out, x + 2, y - 1, 8), front);
  assert.equal(conditions(front.chance), 'Molt alta');
  assert.equal(pickLight(sources, out, x + 10, y, 8), undefined);

  // Scrub back to cloud cover. Neither silver dots nor the previous frame
  // should keep pointing to the vanished light.
  update(map, Array(77).fill(.12));
  particles(map, out, 1280, 800, 0, 1, {sources, sweep: {position: .5, flow: 1}});
  assert.equal(pickLight(sources, out, x, y, 8), undefined);
  assert.equal(pickLight(sources, out, out[0], out[1], 8), undefined);
  assert.equal(pick(map, frame, x, y), back);
  particles(map, out, 1280, 800, 0, 1, {sources, camera: focus({x:.4, y:0}, 4)});
  assert.equal(sources.length, 0);
});

test('a scrub follows the drag, reverses and settles at different refresh rates', () => {
  for (const fps of [15, 30, 60, 120]) {
    let sweep = {position: 0, flow: 0, vertical: true};
    for (let i = 0; i < fps / 5; i++) {
      const next = advanceSweep(sweep, 1, 1 / fps);
      assert.ok(next.position > sweep.position && next.position <= 1);
      assert.ok(next.flow > 0 && next.flow <= 1);
      assert.equal(next.vertical, true);
      sweep = next;
    }
    assert.ok(Math.abs(sweep.position - .6) < .001);
    for (let i = 0; i < fps / 5; i++) sweep = advanceSweep(sweep, 0, 1 / fps);
    assert.ok(sweep.flow < 0 && sweep.position >= 0 && sweep.position < .1);
    for (let i = 0; i < fps && sweep; i++) sweep = advanceSweep(sweep, 0, 1 / fps);
    assert.equal(sweep, undefined);
  }
});

test('the scrub ripple lifts only the lights and leaves the shore and forecast unchanged', () => {
  const p = {x: 0, y: 0, lat: 64.9, lon: -19, phase: .3, seed: .5, speed: .02,
    drift: .007, light: 1, radius: 1, wave: 0};
  const map = {points: [p, {...p, edge: true, ground: true}, {...p, ground: true}]};
  update(map, Array(77).fill(.26));
  const snapshot = structuredClone(map);
  function draw(sweep) {
    const out = new Float32Array(18);
    particles(map, out, 390, 844, 0, 1, {sweep});
    return out;
  }
  const original = draw();
  for (const vertical of [true, false]) {
    const active = draw({position: .5, flow: 1, vertical});
    assert.equal(active[0], original[0]);
    assert.ok(active[1] < original[1]);
    assert.ok(active[2] > original[2]);
    assert.deepEqual(active.slice(6, 8), original.slice(6, 8));
    assert.deepEqual(active.slice(12, 14), original.slice(12, 14));
  }
  assert.deepEqual(draw(), original);
  assert.deepEqual(map, snapshot);
});

test('particles drift without moving their anchors and rise with the forecast', () => {
  const point = {x: -.12, y: .14, lat: 64.3, lon: -20.3,
    phase: .3, seed: .65, speed: .02, drift: .007, light: 1, radius: 1, wave: 1.3};
  const map = {points: [point]};
  const screen = {clientWidth: 1280, clientHeight: 800};
  const pin = project(point, screen);
  function frame(chance, time) {
    const out = new Float32Array(6);
    update(map, Array(77).fill(chance));
    particles(map, out, 1280, 800, time, 1);
    assert.ok(out.every(Number.isFinite));
    return out;
  }
  assert.notDeepEqual(frame(0, 0), frame(0, 1));
  assert.notDeepEqual(frame(.43, 0), frame(.43, 1));
  for (const t of [0, 5, 16, 25]) {
    let y = frame(0, t)[1];
    for (let i = 1; i <= 100; i++) {
      const next = frame(i / 100, t)[1];
      assert.ok(next < y);
      y = next;
    }
  }
  assert.deepEqual(project(point, screen), pin);
  const still = frame(.3, 0);
  frame(.9, 10);
  assert.deepEqual(frame(.3, 0), still);
});

test('the background moves independently and fills both sides at different sizes', () => {
  for (const [width, height] of [[390, 844], [1280, 800], [3840, 2160]]) {
    const grains = sky(width, height);
    assert.ok(grains.length <= 12000);
    function frame(t, camera) {
      const out = new Float32Array(6 * (1 + 4*grains.length));
      out.fill(-1, 0, 6);
      const end = drift(grains, out, width, height, 1, t, projection(width, height, camera), 0, 6);
      assert.ok(end <= out.length);
      assert.ok(out.subarray(0, 6).every(n => n === -1));
      assert.ok(out.subarray(6, end).every(Number.isFinite));
      return out.subarray(0, end);
    }
    const still = frame(0);
    for (const skyFrame of [still, frame(0, tilt({...overview, zoom: minZoom}, Math.PI))]) {
      const xs = skyFrame.filter((x, i) => i > 0 && i % 6 === 0 && x >= 0 && x <= width);
      assert.ok(xs.some(x => x < .05 * width));
      assert.ok(xs.some(x => x > .95 * width));
      const ys = skyFrame.filter((y, i) => i > 6 && i % 6 === 1 && y >= 0 && y <= height);
      assert.ok(ys.some(y => y < .05 * height));
      assert.ok(ys.some(y => y > .95 * height));
    }
    assert.notDeepEqual(frame(1), still);
    assert.deepEqual(frame(0), still);
  }
});

test('the sky contracts continuously through 1×, with more movement in the foreground', () => {
  const grains = [0, 1].map(depth => ({x:.67, y:.36, speed:0, phase:0, depth, radius:2, power:1}));
  for (const [w, h, pad] of [[1280, 720, 0], [390, 844, 112], [844, 390, 112]]) {
    for (const pitch of [0, overview.pitch, Math.PI/2]) {
      function sample(zoom) {
        const m = projection(w, h, {...overview, pitch, zoom});
        const out = new Float32Array(4 * 6 * grains.length);
        drift(grains, out, w, h + 2*pad, 1, 0, m, pad);
        return [0, 6].map(i => Math.hypot(out[i]-w/2, out[i+1]-pad-m.skyOrigin));
      }
      const [wide, before, base, after] = [minZoom, .99, 1, 1.01].map(sample);
      assert.ok(wide[1]/base[1] < wide[0]/base[0]);
      for (const i of [0, 1]) {
        assert.ok(wide[i] < before[i] && before[i] < base[i] && base[i] < after[i]);
        assert.ok(Math.abs((base[i]-before[i]) - (after[i]-base[i])) < .001);
      }
    }
  }
});

test('near and far sky particles zoom around the same off-centre touch as Iceland', () => {
  const frame = {clientWidth: 390, clientHeight: 844};
  const camera = tilt(overview, .4);
  const [x, y] = project({x: -.14, y: .08}, frame, camera);
  const grains = [0, 1].map(depth => ({x: .55, y: .5, speed: 0, depth, power: .3, phase: 0, radius: 2}));
  const padY = 112;
  const draw = camera => {
    const out = new Float32Array(12);
    drift(grains, out, 390, 844 + 2*padY, 1, 0, projection(390, 844, camera), padY);
    return out;
  };
  const start = draw(camera);
  const end = zoomAt(frame, camera, x, y, 3);
  const zoomed = draw(end);
  const distance = (out, i) => Math.hypot(out[i]-x, out[i+1]-padY-y);
  assert.equal(start[0], start[6]);
  assert.ok(start[7] < start[1]);
  assert.ok(distance(zoomed, 0) > distance(start, 0));
  assert.ok(distance(zoomed, 6) > distance(zoomed, 0));
  assert.ok(zoomed[11] > zoomed[5] && zoomed[5] > start[5]);
  for (const i of [0, 6]) {
    const ratio = (zoomed[i]-x) / (start[i]-x);
    assert.ok(Math.abs((zoomed[i+1]-padY-y) - ratio*(start[i+1]-padY-y)) < .001);
  }
  assert.deepEqual(draw(zoomAt(frame, end, x, y, 1)), start);
});

test('panning carries the sky with the map, with less travel for the distant grains', () => {
  const frame = {clientWidth:390, clientHeight:844};
  const grains = [0,1].map(depth => ({x:.5, y:.5, speed:0, power:1, phase:0, radius:1, depth}));
  const draw = camera => {
    const out = new Float32Array(12);
    drift(grains, out, 390, 1068, 1, 0, projection(390,844,camera), 112);
    return out;
  };
  for (const angle of [-1, 0, 1]) {
    const camera = focus({x:0,y:0}, 2, tilt(overview, angle));
    const start = draw(camera);
    const end = draw(pan(frame, camera, 50, -36));
    const far = end[0]-start[0], near = end[6]-start[6];
    assert.ok(0 < far && far < near && near < 50);
    assert.ok(0 < start[1]-end[1] && start[1]-end[1] < start[7]-end[7] && start[7]-end[7] < 36);
  }
});

test('tilt moves the sky vertically in depth, independently of zoom and latitude', () => {
  const grains = [0, 1].map(depth => ({x: .5, y: .5, power: .2, phase: 0, speed: 0, radius: 2, depth}));
  const frame = {clientWidth: 1280, clientHeight: 800};
  const draw = camera => {
    const out = new Float32Array(12);
    drift(grains, out, 1280, 800, 1, 0, projection(1280, 800, camera));
    return out;
  };
  for (const start of [overview, focus({x: .07, y: .12}, 2), focus({x: -.05, y: -.07}, 3)]) {
    const first = draw(start), flat = draw(tilt(start, -1));
    const top = tilt(start, 1), last = draw(top);
    for (const i of [0, 6]) {
      assert.equal(last[i], first[i]);
      assert.equal(flat[i], first[i]);
      assert.ok(last[i+1] < first[i+1] && first[i+1] < flat[i+1]);
    }
    assert.ok(first[7] - last[7] > first[1] - last[1]);
    assert.ok(first[7] - last[7] < 120);
    assert.deepEqual(draw(zoomAt(frame, top, 300, 240, top.zoom)), last);
    assert.deepEqual(draw(tilt(top, start.pitch - top.pitch)), first);
  }
});

test('a nearby particle keeps its path when the sky wraps in a low view', () => {
  const grain = {x: .5, y: .9, speed: .01, depth: 1, power: .3, phase: 0, radius: .72};
  const transform = projection(1280, 800, tilt(overview, -1));
  const draw = time => {
    const out = new Float32Array(6);
    drift([grain], out, 1280, 800, 1, time, transform);
    return out;
  };
  const a = draw(9.999), b = draw(10.001);
  assert.ok(a[1] > 0 && b[1] > 0);
  assert.ok(Math.hypot(a[0]-b[0], a[1]-b[1]) < .1);
  assert.ok(Math.abs(a[3]-b[3]) < .1);
});

test('darkness, Kp and hourly cloud cover affect viewing conditions', () => {
  const data = prepare(midnight, kp, skies);
  const index = 38;
  const night = field(data, 0).values[index];
  assert.ok(night > 0);
  data.hours[0].k = 5;
  assert.ok(field(data, 0).values[index] > night);
  assert.equal(field(data, 13).values[index], 0);
  data.hours[1].clouds[index] = 100;
  assert.equal(field(data, .5).clouds[index], 69);
  assert.equal(field(data, 1).values[index], 0);
  data.start = Date.UTC(2026, 5, 21);
  assert.ok(field(data, 1).values.every(v => v < .001));
});

test('OVATION is local, optional and short-lived', () => {
  const oval = {
    'Forecast Time': new Date(midnight + HOUR).toISOString(),
    coordinates: Array.from({length: 65}, (_, i) => [335 + i % 13, 63 + Math.floor(i / 13), i])
  };
  const without = prepare(midnight, kp, skies);
  const data = prepare(midnight, kp, skies, oval);
  assert.equal(data.oval.grid[38], 32);
  assert.ok(Math.abs(field(data, 1).values[38] - .32 * .62) < 1e-8);
  assert.deepEqual(field(data, 2), field(without, 2));
  oval.coordinates.pop();
  assert.equal(prepare(midnight, kp, skies, oval).oval, undefined);
  assert.equal(prepare(midnight, kp, skies, {}).oval, undefined);
  assert.equal(prepare(midnight + 4 * HOUR, kp, skies, oval).oval, undefined);
});

test('a broken feed cannot replace a working forecast', () => {
  assert.throws(() => prepare(midnight, kp.slice(0, 12), skies));
  assert.throws(() => prepare(midnight, kp, skies.slice(1)));
  const incomplete = structuredClone(skies);
  incomplete[0].hourly.cloud_cover[31] = null;
  assert.throws(() => prepare(midnight, kp, incomplete));
  const broken = structuredClone(archive);
  broken.hours[2].clouds[2] = 101;
  assert.equal(validForecast(broken), false);
  assert.equal(validForecast({}), false);
  assert.equal(validForecast(null), false);
});

test('the bundled forecast is usable and scrubbing is reversible', () => {
  assert.ok(validForecast(archive));
  const map = {points: [{lat: 64, lon: -18}, {lat: 65.5, lon: -22}]};
  const ratings = [];
  for (let minute = 0; minute <= HOURS * 60; minute++) {
    const {values} = field(archive, minute / 60);
    assert.ok(values.every(v => v >= 0 && v <= 1));
    update(map, values);
    ratings.push(map.points.map(p => p.chance));
  }
  assert.ok(ratings.some(([east, west]) => east > west));
  assert.ok(ratings.some(([east, west]) => west > east));
  update(map, field(archive, 0).values);
  assert.deepEqual(map.points.map(p => p.chance), ratings[0]);
});
