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

function brushRadius(load) {
  return (RADIUS + 32 * Math.log1p(Math.max(0, load - 1) * .22)) / CELL;
}

function footprint(q) {
  return q < 2 ? Math.exp(-2.08 * q) * (1 - smooth(.85, 2, q)) : 0;
}

// Lift the centre more than the shoulders on repeated passes. Two low
// ridges stay fixed in world space while the mound grows through them.
function elevation(m, x, z) {
  const hill = 56 * Math.log1p(.66 * m * m / (4 + m));
  const rise = hill - 18;
  if (rise <= 0) return hill;
  const fold = Math.abs(Math.sin(x * .166 + z * .098 + .54 * Math.sin(z * .23)));
  const spur = Math.sin(z * .19 - x * .085 + .85 * Math.cos(x * .18 + z * .09));
  const peak = hill + (rise * rise / (rise + 27)) * (.87 - .30 * fold + .11 * spur);
  return peak < 285 ? peak : 285 + 100 * Math.tanh((peak - 285) / 100);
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
    this.normals = new Uint8Array(this.map.length).fill(127);
    this.points = [];
    this.fillFrom = Infinity;
    // Each row tracks only the unsettled part of the brush trail.
    this.left = new Int32Array(this.rows).fill(this.cols);
    this.right = new Int32Array(this.rows);
    this.shadeLeft = new Int32Array(this.rows).fill(this.cols);
    this.shadeRight = new Int32Array(this.rows);
    this.dirtyBounds = null;
    this.firstChanged = this.target.length;
    this.lastChanged = -1;
    this.tallest = 0;
    this.changing = false;
  }

  // A hill can be painted at its original footprint or up on the visible
  // crown. Freeze the surface for one stroke so growth under a held brush
  // cannot pull that brush along with it.
  brushSurface() {
    if (!this.points.length) return (x, z) => z;
    const heights = this.surface ??= new Float32Array(this.target.length);
    // Only refresh heights touched since the previous snapshot. Terrain
    // rises monotonically within a Meadow (undo creates a new one).
    const { firstChanged, lastChanged, map, points } = this;
    const span = Math.max(0, lastChanged - firstChanged + 1);
    const count = Math.min(span, points.length);
    let tallest = this.tallest;
    for (let n = 0; n < count; n++) {
      const i = span > points.length ? points[n] : firstChanged + n;
      heights[i] = map[4 * i];
      tallest = Math.max(tallest, heights[i]);
    }
    this.tallest = tallest;
    this.firstChanged = this.target.length;
    this.lastChanged = -1;
    const reach = (tallest * UP + 48) / DEPTH;
    return (x, z) => {
      const col = Math.round(x / CELL) + this.halfX;
      const last = Math.min(this.rows - 1, Math.floor((z + reach) / CELL) + this.halfZ);
      let best = 0, crest = z;
      for (let row = Math.ceil(z / CELL) + this.halfZ; row <= last; row++) {
        const h = heights[row * this.cols + col];
        if (h <= Math.max(10, best)) continue;
        const depth = (row - this.halfZ) * CELL;
        const above = (depth - z) * DEPTH - h * UP;
        // The tips project slightly higher than their roots.
        const score = h * (1 - smooth(30, 48, above));
        if (score > best) { best = score; crest = depth; }
      }
      return crest - z < CELL ? z : z + (crest - z) * smooth(10, 30, best);
    };
  }

  // Carry the meadow past the frame, including the roots of the tall
  // foreground blades. World coordinates keep the light fixed on resize.
  extendMeadow(blendMargins = false) {
    this.blendMargins = blendMargins;
    const { cols, rows, target, points, left, right } = this;
    this.fillFrom = points.length;
    const base = blendMargins ? .415 : .38;
    const sunlight = this.sunlight = new Float32Array(target.length);
    for (let j = 12; j < rows - 2; j++) {
      left[j] = Math.min(left[j], 9);
      right[j] = Math.max(right[j], cols - 10);
      // Re-light the original hills as well as the newly filled margins.
      this.shadeRow(j, 9, cols - 10);
      const z = j - this.halfZ;
      for (let i = 9; i < cols - 9; i++) {
        const x = i - this.halfX, p = j * cols + i;
        const wave = Math.sin(.063 * x + .086 * z + this.seed + Math.sin(.088 * z));
        const light = Math.cos(.103 * x - .054 * z + this.seed);
        const bed = base + .046 * wave + .036 * light;
        if (target[p] < .027) points.push(p);
        target[p] = Math.max(target[p], bed);
        sunlight[p] = .13 + .088 * wave + .046 * light - .095 * Math.tanh(.019 * (x + z));
      }
    }
    this.lastX = this.lastZ = undefined;
    this.changing = true;
  }

  // A fresh tuft has a small footprint. As it rises, the next layer
  // spreads down the flanks instead of stacking on a fixed cylinder.
  stamp(x, z, weight) {
    const u = x / CELL + this.halfX, v = z / CELL + this.halfZ;
    // A held press is stored as one deposit. Integrate between the two
    // footprints so replay does not depend on how many frames it took.
    const col = Math.round(u), row = Math.round(v);
    const base = x === this.lastX && z === this.lastZ ? this.lastLoad
      : col >= 0 && col < this.cols && row >= 0 && row < this.rows
        ? this.target[row * this.cols + col] : 0;
    this.lastX = x;
    this.lastZ = z;
    this.lastLoad = base + weight;
    const before = brushRadius(base), after = brushRadius(this.lastLoad);
    const extent = after * Math.SQRT2;
    const x0 = Math.max(1, Math.ceil(u - extent)), x1 = Math.min(this.cols - 2, u + extent);
    const z0 = Math.max(1, Math.ceil(v - extent)), z1 = Math.min(this.rows - 2, v + extent);
    if (x0 > x1 || z0 > z1) return;
    for (let j = z0; j <= z1; j++) {
      this.left[j] = Math.min(this.left[j], x0);
      this.right[j] = Math.max(this.right[j], x1);
      const dz = j - v;
      for (let i = x0; i <= x1; i++) {
        const dx = i - u, distance = dx * dx + dz * dz;
        const q = distance / (after * after);
        if (q >= 2) continue;
        const index = j * this.cols + i;
        const m = this.target[index];
        const cover = footprint(q);
        const spread = before === after || !base ? 0 : base * (cover - footprint(distance / (before * before)));
        this.target[index] += weight * cover + spread;
        if (m < .027 && this.target[index] >= .027) this.points.push(index);
      }
    }
    this.changing = true;
  }

  // Track the cells that sample a changed row, including sun occlusion.
  // Flat array shadow offsets can carry across the right edge.
  shadeRow(z, lo, hi) {
    if (z < 1 || z >= this.rows - 1) return;
    if (hi >= this.cols) this.shadeRow(z + 1, lo - this.cols, hi - this.cols);
    if (lo >= this.cols - 1 || hi < 1) return;
    this.shadeLeft[z] = Math.min(this.shadeLeft[z], Math.max(1, lo));
    this.shadeRight[z] = Math.max(this.shadeRight[z], Math.min(this.cols - 2, hi));
  }

  step(dt, instant) {
    this.dirtyBounds = null;
    if (!this.changing) return false;
    const { map, normals, target, mass, cols, rows, left, right } = this;
    const blend = instant ? 1 : 1 - Math.exp(-dt * 10);
    this.changing = false;
    for (let z = 1; z < rows - 1; z++) {
      const a = left[z], b = right[z];
      if (a > b) continue;
      const row = z * cols;
      let nextLeft = cols, nextRight = 0, lo = cols, hi = 0;
      let leafLo = cols, leafHi = 0;
      for (let x = a; x <= b; x++) {
        const i = row + x, d = target[i] - mass[i];
        if (!d || target[i] < .027) continue;
        if (d < .001 || instant) mass[i] = target[i];
        else {
          mass[i] += blend * d;
          nextLeft = Math.min(nextLeft, x);
          nextRight = x;
        }
        lo = Math.min(lo, x);
        hi = x;
        const m = mass[i], k = 4 * i;
        map[k] = elevation(m, x - this.halfX, z - this.halfZ);
        if (map[k + 1] < 1) {
          map[k + 1] = m >= .5 ? 1 : Math.pow(smooth(.028, .50, m), .52);
          leafLo = Math.min(leafLo, x);
          leafHi = x;
        }
        map[k + 3] = smooth(.01, .17, m);
      }
      left[z] = nextLeft;
      right[z] = nextRight;
      if (nextRight) this.changing = true;
      if (!hi) continue;
      this.firstChanged = Math.min(this.firstChanged, row + lo);
      this.lastChanged = Math.max(this.lastChanged, row + hi);
      this.shadeRow(z - 1, lo, hi);
      this.shadeRow(z, lo - 1, hi + 1);
      this.shadeRow(z + 1, lo, hi);
      // Only canopy coverage casts a shadow. Mature leaves stop changing.
      if (leafHi) {
        this.shadeRow(z + 3, leafLo + 4, leafHi + 4);
        this.shadeRow(z + 5, leafLo + 9, leafHi + 9);
        this.shadeRow(z + 9, leafLo + 17, leafHi + 17);
      }
    }

    let x0 = cols, x1 = 0, z0 = rows, z1 = 0;
    const stride = 4 * cols;
    for (let z = 1; z < rows - 1; z++) {
      const a = this.shadeLeft[z], b = this.shadeRight[z];
      this.shadeLeft[z] = cols;
      this.shadeRight[z] = 0;
      if (a > b) continue;
      x0 = Math.min(x0, a);
      x1 = Math.max(x1, b);
      z0 = Math.min(z0, z);
      z1 = z;
      const last = z * cols + b;
      for (let i = z * cols + a; i <= last; i++) {
        if (target[i] < .027) continue;
        const k = 4 * i;
        const dx = (map[k + 4] - map[k - 4]) / (2 * CELL);
        const dz = (map[k + stride] - map[k - stride]) / (2 * CELL);
        const slope = Math.sqrt(1 + dx * dx + dz * dz);
        // Fade the old glint around a saved patch where it meets the new
        // grass. Keep the directional light on its raised ridges.
        const relief = this.blendMargins ? .25 + .75 * smooth(1.4,3.8,mass[i]) : 1;
        const front = (.81 * dx + .59 * dz) / slope * relief;
        const upSun = map[k - 3 * stride - 16 + 1] || 0;
        const middle = map[k - 5 * stride - 36 + 1] || 0;
        const far = map[k - 9 * stride - 68 + 1] || 0;
        const light = .18 * (1 - upSun) + .13 * (1 - middle) + .17 * (1 - far);
        map[k + 2] = clamp(.40 + .52 * front + light + (this.sunlight?.[i] ?? 0), 0, 1);

        // Cache downhill and fringe directions once per cell for all blades.
        const u = map[k - 3] - map[k + 5], v = map[k - stride + 1] - map[k + stride + 1];
        const fringe = Math.sqrt(u*u + v*v + .003);
        normals[k] = Math.round(127 - 127 * dx / slope);
        normals[k + 1] = Math.round(127 - 127 * dz / slope);
        normals[k + 2] = Math.round(127 + 127 * u / fringe);
        normals[k + 3] = Math.round(127 + 127 * v / fringe);
      }
    }
    if (z1 < z0) return false;
    this.dirtyBounds = { x:x0, y:z0, width:x1 - x0 + 1, height:z1 - z0 + 1 };
    return true;
  }

  // Keep every original tuft. The continuous ground cover beyond those
  // tufts uses one pair of stems per cell (one stem on Canvas). The split
  // stays fixed when drawing, regardless of frame rate or meadow size.
  bladeCount(n, blades) {
    const original = Math.min(n, this.fillFrom);
    return original * blades + (n - original) * Math.ceil(blades / 3);
  }

  makeRoots(from, blades) {
    const { points, cols } = this;
    const data = new Float32Array((this.bladeCount(points.length, blades) - this.bladeCount(from, blades)) * 8);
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
      const fill = n >= this.fillFrom;
      const count = fill ? Math.ceil(blades / 3) : blades;
      for (let j = 0; j < count; j++) {
        const angle = rand() * Math.PI * 2;
        const spread = Math.sqrt(rand());
        const px = Math.cos(angle) * spread, pz = Math.sin(angle) * spread;
        const head = rand() < (fill ? .00273 : .00091);
        data[at++] = x + px * 4.4;
        data[at++] = z + pz * 4.4;
        data[at++] = length * (head ? 1.32 + rand() * .31 : .61 + .53 * rand());
        data[at++] = head ? -1 : (.82 + rand() * 1.28) * (fill ? 1.35 : 1);
        data[at++] = lean + .33 * px + .096 * (rand() - .5);
        data[at++] = away + .38 * pz + .094 * (rand() - .5);
        data[at++] = tint + (rand() - .5) * .22;
        data[at++] = rand();
      }
    }
    return data;
  }
}
