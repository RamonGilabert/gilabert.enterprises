import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {at, field, HOUR, HOURS, prepare, validForecast} from './forecast.js';
import {bounds, pick, project, update} from './cloud.js';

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

test('the 11 by 7 weather grid runs east, then north and clamps at the coast', () => {
  const data = prepare(midnight, kp, skies);
  const {clouds} = field(data, 0);
  assert.equal(at(clouds, -24.8, 63.1), 0);
  assert.equal(at(clouds, -13.2, 66.7), 76);
  assert.ok(Math.abs(at(clouds, -23.68, 63.75) - 6) < 1e-8);
  assert.equal(at(clouds, -19, 65), 38);
});

test('a pinned location tracks the same land sample through rotation, zoom and resize', () => {
  const place = {x: -.23, y: .16, z: .02};
  const map = {inland: [{x: .18, y: -.22, z: .01}, place]};
  for (const [clientWidth, clientHeight] of [[1280, 800], [390, 844], [844, 378]]) {
    const canvas = {clientWidth, clientHeight};
    for (const [yaw, tilt, zoom] of [[-.054, .91, 1], [1.4, .45, 1.65], [-.7, 1.3, .7]]) {
      const view = {yaw, tilt, zoom};
      const [x, y] = project(place, view, canvas);
      assert.equal(pick(map, view, canvas, x + 2, y - 1), place);
      assert.equal(pick(map, view, canvas, 0, 0), undefined);
    }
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
  const map = {columns: [{lat: 64, lon: -18}, {lat: 65.5, lon: -22}]};
  const samples = archive.hours.map((_, h) => field(archive, h).values);
  bounds(map, samples);
  const peaks = map.columns.map(p => p.peak);
  const ratings = [];
  for (let minute = 0; minute <= HOURS * 60; minute++) {
    const {values} = field(archive, minute / 60);
    assert.ok(values.every(v => v >= 0 && v <= 1));
    update(map, values);
    ratings.push(map.columns.map(p => p.chance));
  }
  assert.ok(ratings.some(([east, west]) => east > west));
  assert.ok(ratings.some(([east, west]) => west > east));
  update(map, samples[0]);
  assert.deepEqual(map.columns.map(p => p.chance), ratings[0]);
  assert.deepEqual(map.columns.map(p => p.peak), peaks);
});
