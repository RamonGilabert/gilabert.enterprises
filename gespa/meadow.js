'use strict';

// All plants have permanent roots in the same horizontal plane. The camera looks
// down about 40 degrees. A stroke is stored as deposits on that plane, so the
// same drawing can be grown again on a different size screen.
const CELL = 6;
const DEPTH = 0.64;
const UP = Math.sqrt(1 - DEPTH * DEPTH);
const RADIUS = 68;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(x, lo));
function smooth(lo, hi, a) {
  const f = clamp((a - lo) / (hi - lo), 0, 1);
  return f * f * (3 - 2 * f);
}

function randomSequence(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let a = Math.imul(seed ^ seed >>> 15, 1 | seed);
    a = a + Math.imul(a ^ a >>> 7, 61 | a) ^ a;
    return ((a ^ a >>> 14) >>> 0) / 4294967296;
  };
}

class Meadow {
  constructor(width, height, seed) {
    this.seed = seed;
    this.halfX = Math.ceil(width / (2 * CELL)) + 20;
    this.halfZ = Math.ceil(height / (2 * CELL * DEPTH)) + 24;
    this.cols = 2 * this.halfX + 1;
    this.rows = 2 * this.halfZ + 1;
    this.target = new Float32Array(this.cols * this.rows);
    this.mass = new Float32Array(this.target.length);
    this.map = new Float32Array(this.target.length * 4);
    this.points = [];
    this.changing = false;
  }

  // The brush leaves a soft footprint. Accumulated deposits gradually raise
  // the soil after the initial flush of grass, then broaden the slopes.
  stamp(x, z, weight) {
    const u = x / CELL + this.halfX, v = z / CELL + this.halfZ;
    const radius = RADIUS / CELL, extent = radius * 1.45;
    const x0 = Math.max(1, Math.ceil(u - extent)), x1 = Math.min(this.cols - 2, u + extent);
    const z0 = Math.max(1, Math.ceil(v - extent)), z1 = Math.min(this.rows - 2, v + extent);
    for (let j = z0; j <= z1; j++) {
      const dz = (j - v) / radius;
      for (let i = x0; i <= x1; i++) {
        const dx = (i - u) / radius, q = dx * dx + dz * dz;
        if (q >= 2) continue;
        const index = j * this.cols + i;
        const m = this.target[index];
        this.target[index] += weight * Math.exp(-2.08 * q) * (1 - smooth(0.85, 2, q));
        if (m < .027 && this.target[index] >= .027) this.points.push(index);
      }
    }
    this.changing = true;
  }

  step(dt, instant) {
    if (!this.changing) return false;
    const { points, map, target, mass, cols } = this;
    const blend = instant ? 1 : 1 - Math.exp(-dt * 10);
    this.changing = false;
    for (let j = 0; j < points.length; j++) {
      const i = points[j], d = target[i] - mass[i];
      if (!d) continue;
      if (d < .001 || instant) mass[i] = target[i];
      else {
        mass[i] += blend * d;
        this.changing = true;
      }
      const m = mass[i];
      map[4 * i] = 88 * Math.log1p(.218 * m * m / (2.4 + m));
      map[4 * i + 1] = Math.pow(smooth(.028, .50, m), .52);
      map[4 * i + 3] = smooth(.01, .17, m);
    }
    // Estimate the sun exposure from the surface gradient and from the
    // canopy uphill to the left. The far side of a mound lies in its shadow.
    const stride = 4 * cols;
    for (let j = 0; j < points.length; j++) {
      const k = 4 * points[j];
      const dx = (map[k + 4] - map[k - 4]) / (2 * CELL);
      const dz = (map[k + stride] - map[k - stride]) / (2 * CELL);
      const front = (.81 * dx + .59 * dz) / Math.sqrt(1 + dx * dx + dz * dz);
      const upSun = map[k - 3 * stride - 16 + 1] || 0;
      const middle = map[k - 5 * stride - 36 + 1] || 0;
      const far = map[k - 9 * stride - 68 + 1] || 0;
      const light = .18 * (1 - upSun) + .13 * (1 - middle) + .17 * (1 - far);
      map[k + 2] = clamp(.40 + .52 * front + light, 0, 1);
    }
    return true;
  }

  // Generate in a repeatable order. At very high coverage, keep the same
  // leading blades in each tuft and let them grow a little wider.
  makeRoots(from, blades) {
    const { points, cols } = this;
    const data = new Float32Array((points.length - from) * blades * 8);
    let at = 0;
    for (let n = from; n < points.length; n++) {
      const index = points[n];
      const ix = index % cols - this.halfX, iz = Math.floor(index / cols) - this.halfZ;
      const rand = randomSequence(Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ this.seed);
      const x = ix * CELL, z = iz * CELL;
      // Adjacent tufts share growing conditions, with finer differences
      // inside each tuft. Keep the phase stable as deposits accumulate.
      const phase = (this.seed % 331) * .019;
      const sweep = Math.sin(ix * .165 - iz * .235 + phase + Math.sin(.24 * iz));
      const wave = Math.sin(ix * .39 + iz * .19 + Math.sin(iz * .45) + sweep) * .47
                 + Math.sin(iz * .50 + Math.cos(ix * .56) + phase) * .33 + sweep * .20;
      const lean = .25 * wave + .095 * sweep + (rand() - .5) * .16 + .12;
      const away = .245 * Math.sin(iz * .31 - ix * .24 + wave * 1.85);
      const length = (86 + 18 * wave) * (.88 + .24 * rand());
      const tint = .5 + .32 * wave + (rand() - .5) * .12;
      for (let j = 0; j < blades; j++) {
        const angle = rand() * Math.PI * 2;
        const spread = Math.sqrt(rand());
        const px = Math.cos(angle) * spread, pz = Math.sin(angle) * spread;
        const head = rand() < .00091;
        data[at++] = x + px * 4.4;
        data[at++] = z + pz * 4.4;
        data[at++] = length * (head ? 1.32 + rand() * .31 : .61 + .53 * rand());
        data[at++] = head ? -1 : .82 + rand() * 1.28;
        data[at++] = lean + .33 * px + .096 * (rand() - .5);
        data[at++] = away + .38 * pz + .094 * (rand() - .5);
        data[at++] = tint + (rand() - .5) * .22;
        data[at++] = rand();
      }
    }
    return data;
  }
}
