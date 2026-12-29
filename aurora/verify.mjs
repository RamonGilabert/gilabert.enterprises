import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {at, bulletin, field, forecast, HOUR, HOURS, prepare, validForecast} from './forecast.js';
import {advanceSweep, drift, particles, pick, project, sky, update} from './cloud.js';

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

test('the low profile preserves distinct north and south targets across screen sizes', () => {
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
    assert.ok(bottom - y > 22 && bottom - y < (center - x) / 2);
    assert.equal(pick(map, frame, x + 2, y - 1), north);
    assert.equal(pick(map, frame, x - 1, bottom + 2), south);
    assert.equal(pick(map, frame, 0, 0), undefined);
  }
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

test('the interpolated lift tracks the original curve through darkness and peak activity', () => {
  const point = {lat: 64.6, lon: -18};
  const map = {points: [point]};
  let lift = -1;
  for (let n = 0; n <= 8192; n++) {
    const chance = (n / 8192) ** 2;
    update(map, Array(77).fill(chance));
    assert.ok(point.lift > lift);
    assert.ok(Math.abs(point.lift - chance ** .68) < .000003);
    lift = point.lift;
  }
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
    function frame(t) {
      const out = new Float32Array(6 * (1 + grains.length));
      out.fill(-1, 0, 6);
      drift(grains, out, width, height, 1, t);
      assert.ok(out.subarray(0, 6).every(n => n === -1));
      assert.ok(out.every(Number.isFinite));
      return out;
    }
    const still = frame(0);
    const xs = still.filter((x, i) => i > 0 && i % 6 === 0 && x >= 0 && x <= width);
    assert.ok(xs.some(x => x < .05 * width));
    assert.ok(xs.some(x => x > .95 * width));
    assert.notDeepEqual(frame(1), still);
    assert.deepEqual(frame(0), still);
  }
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
