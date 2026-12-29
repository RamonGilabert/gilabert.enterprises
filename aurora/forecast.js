// All times, including Iceland's civil time, are UTC. Each row runs west to east.
export const HOUR = 3600000, HOURS = 48;
const cols = 11, rows = 7, count = cols * rows;
const longitude = i => -24.2 + i % cols * 1.04;
const latitude = i => 63.5 + Math.floor(i / cols) * .5;
const indices = Array.from({length: count}, (_, i) => i);

const swpc = 'https://services.swpc.noaa.gov/';
const weather = 'https://api.open-meteo.com/v1/forecast?latitude=' + indices.map(latitude) +
  '&longitude=' + indices.map(i => longitude(i).toFixed(2)) +
  '&hourly=cloud_cover&forecast_days=4&timeformat=unixtime&cell_selection=nearest';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const valid = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;

// An archived forecast may no longer include the current minute. Keep its
// original dates and use the closest available reading in that case.
export function currentMinute(start, now = Date.now()) {
  return clamp(Math.floor((now - start) / 60000), 0, HOURS * 60);
}

// The rendering and the pin share these boundaries on the viewing estimate.
export const levels = {low: .04, moderate: .2, high: .4, veryHigh: .65};

export function conditions(value) {
  if (value < levels.low) return 'Molt baixa';
  if (value < levels.moderate) return 'Baixa';
  if (value < levels.high) return 'Moderada';
  if (value < levels.veryHigh) return 'Alta';
  return 'Molt alta';
}

// Reduce the global 1° OVATION grid to Iceland. This is a single short-range
// prediction, so never extrapolate it over the whole two-day forecast.
function localOval(feed, now) {
  const time = Date.parse(feed?.['Forecast Time']);
  if (!Array.isArray(feed?.coordinates) || !Number.isFinite(time) ||
      time < now - HOUR || time > now + 2 * HOUR) return;
  const values = Array(13 * 5).fill(null);
  for (const row of feed.coordinates) {
    if (!Array.isArray(row)) continue;
    const [lon, lat, value] = row;
    if (lon >= 335 && lon <= 347 && lat >= 63 && lat <= 67) {
      values[(lat - 63) * 13 + lon - 335] = value;
    }
  }
  if (values.every(v => valid(v, 100))) {
    return {time, grid: indices.map(i => sample(values, longitude(i) + 25, latitude(i) - 63, 13, 5))};
  }
}

function sample(values, x, y, width, height) {
  const ix = Math.min(width - 2, Math.floor(x)), iy = Math.min(height - 2, Math.floor(y));
  const k = iy * width + ix;
  return mix(mix(values[k], values[k + 1], x - ix),
    mix(values[k + width], values[k + width + 1], x - ix), y - iy);
}

const kpTime = row => Date.parse(row.time_tag.endsWith('Z') ? row.time_tag : row.time_tag + 'Z');
const block = time => Math.floor(time / (3 * HOUR)) * 3 * HOUR;

// The JSON feed can skip a day at the midnight handover. NOAA also publishes
// a dated three-day table. Check every column and interval before using it.
export function bulletin(text) {
  const issued = text.match(/^:Issued:\s+(\d{4})\s+(\w{3})\s+(\d{1,2})\b/m);
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  if (!issued || !months.includes(issued[2])) return [];
  const start = Date.UTC(+issued[1], months.indexOf(issued[2]), +issued[3]);
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const first = lines.findIndex(line => line.startsWith('00-03UT'));
  const header = lines[first - 1]?.split(/\s+/);
  if (header?.length !== 6) return [];
  const rows = [];
  for (let day = 0; day < 3; day++) {
    const date = new Date(start + day * 24 * HOUR);
    if (header[2*day] !== months[date.getUTCMonth()] || +header[2*day+1] !== date.getUTCDate()) return [];
    for (let i = 0; i < 8; i++) {
      const cells = lines[first+i]?.replace(/\s*\(G[1-5]\)/g, '').split(/\s+/);
      const hour = String(i * 3).padStart(2, '0');
      const end = String((i + 1) * 3 % 24).padStart(2, '0');
      if (cells?.length !== 4 || cells[0] !== hour + '-' + end + 'UT') return [];
      const kp = Number(cells[day+1]);
      if (!valid(kp, 9)) return [];
      rows.push({time_tag: new Date(+date + i * 3 * HOUR).toISOString(), kp});
    }
  }
  return rows;
}

async function activity(now) {
  const json = await request(swpc + 'products/noaa-planetary-k-index-forecast.json', 10000).catch(() => []);
  const rows = Array.isArray(json) ? json.filter(r => typeof r?.time_tag === 'string' && valid(r.kp, 9)) : [];
  const times = new Set(rows.map(kpTime));
  for (let t = block(now); t <= now + HOURS * HOUR; t += 3 * HOUR) {
    if (times.has(t)) continue;
    const text = await request(swpc + 'text/3-day-forecast.txt', 5000, 'text');
    // Keep the primary reading wherever both products cover the same time.
    return [...bulletin(text), ...rows];
  }
  return rows;
}

export function prepare(now, geomagnetic, skies, oval) {
  const start = Math.floor(now / HOUR) * HOUR;
  const kp = new Map(geomagnetic.map(row => [kpTime(row), row.kp]));
  const offset = skies[0].hourly.time.indexOf(start / 1000);
  if (offset < 0 || skies.length !== count) throw Error('Missing cloud grid');
  const hours = [];
  for (let h = 0; h <= HOURS; h++) {
    const time = start + h * HOUR;
    const k = kp.get(block(time));
    const clouds = skies.map(({hourly}) => {
      if (hourly.time[offset + h] === time / 1000) return hourly.cloud_cover[offset + h];
    });
    if (!valid(k, 9) || !clouds.every(v => valid(v, 100))) {
      throw Error('Incomplete forecast');
    }
    hours.push({k, clouds});
  }
  return {start, hours, oval: localOval(oval, now), received: now};
}

export function validForecast(data) {
  return Number.isFinite(data?.start) && data.start % HOUR === 0 &&
    Array.isArray(data.hours) && data.hours.length === HOURS + 1 &&
    data.hours.every(h => valid(h?.k, 9) && Array.isArray(h.clouds) &&
      h.clouds.length === count && h.clouds.every(v => valid(v, 100))) &&
    (!data.oval || (Number.isFinite(data.oval.time) && Array.isArray(data.oval.grid) &&
      data.oval.grid.length === count && data.oval.grid.every(v => valid(v, 100))));
}

async function request(url, timeout, format = 'json') {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {signal: controller.signal, credentials: 'omit'});
    if (!response.ok) throw Error(response.statusText);
    return await response[format]();
  } finally {
    clearTimeout(id);
  }
}

export async function forecast(now) {
  const [kp, clouds, oval] = await Promise.all([
    activity(now),
    request(weather, 10000),
    request(swpc + 'json/ovation_aurora_latest.json', 5000).catch(() => null)
  ]);
  return prepare(now, kp, clouds, oval);
}

// Fractional-year approximation for the Sun's declination and equation of time.
function daylight(time) {
  const date = new Date(time), year = date.getUTCFullYear();
  const hour = time / HOUR % 24, rad = Math.PI / 180;
  const start = Date.UTC(year, 0, 1);
  const a = 2 * Math.PI * (time - start - 12 * HOUR) / (Date.UTC(year + 1, 0, 1) - start);
  const c = Math.cos, s = Math.sin;
  const equation = 229.18 * (.000075 + .001868*c(a) - .032077*s(a) - .014615*c(2*a) - .040849*s(2*a));
  const dec = .006918 - .399912*c(a) + .070257*s(a) - .006758*c(2*a) +
    .000907*s(2*a) - .002697*c(3*a) + .00148*s(3*a);
  return (lon, lat) => {
    const angle = (15 * (hour - 12) + lon + equation / 4) * rad;
    return Math.asin(s(lat * rad) * s(dec) + c(lat * rad) * c(dec) * c(angle)) / rad;
  };
}

// A relative viewing estimate, not a calibrated sighting percentage. Iceland
// sits under the oval even at low Kp. Local cloud and twilight matter most.
export function field(data, hour) {
  hour = clamp(hour, 0, HOURS);
  const h = Math.min(Math.floor(hour), HOURS - 1), f = hour - h;
  const a = data.hours[h], b = data.hours[h + 1];
  const k = mix(a.k, b.k, f);
  const time = data.start + hour * HOUR;
  const sun = daylight(time);
  const weight = data.oval ? clamp(1 - (time - data.oval.time) / HOUR) : 0;
  const clouds = a.clouds.map((v, i) => mix(v, b.clouds[i], f));
  const values = indices.map(i => {
    const lat = latitude(i), lon = longitude(i);
    const dusk = clamp((-sun(lon, lat) - 3) / 9);
    const darkness = dusk * dusk * (3 - 2 * dusk);
    const activity = 1 - Math.exp(-.32 * (k + .75 + (lat - 65) * .18));
    const aurora = weight ? mix(activity, data.oval.grid[i] / 100, weight) : activity;
    return aurora * darkness * (1 - clouds[i] / 100);
  });
  return {time, k, values, clouds};
}

export function at(values, lon, lat) {
  return sample(values, clamp((lon + 24.2) / 1.04, 0, cols - 1), clamp((lat - 63.5) * 2, 0, rows - 1), cols, rows);
}
