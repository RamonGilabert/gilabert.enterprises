'use strict';

// All plants have permanent roots in the same horizontal plane. The camera looks
// down about 40 degrees. A stroke is stored as deposits on that plane, so the
// same drawing can be grown again on a different size screen.
const CELL = 6;
// The front slopes can reach into the view from well below its lower edge.
const PAD = 40;
const BACK = PAD - 14;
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
    this.halfZ = Math.ceil(height / (2 * CELL * DEPTH)) + PAD;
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
    const full = Number.isFinite(this.fillFrom);
    return (x, z) => {
      const col = Math.round(x / CELL) + this.halfX;
      const last = Math.min(this.rows - 1, Math.floor((z + reach) / CELL) + this.halfZ);
      if (full) {
        // Trace the visible surface front to back. A distant summit
        // shouldn't pull a stroke away from the slope under the pointer.
        const first = Math.floor(z / CELL) + this.halfZ;
        let previous = Infinity;
        for (let row = last; row >= first; row--) {
          const depth = (row - this.halfZ) * CELL;
          const gap = (depth - z) * DEPTH - heights[row * this.cols + col] * UP;
          if (gap <= 0) return depth - CELL * gap / (previous - gap);
          previous = gap;
        }
        return z;
      }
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

  // A wide painting can contain several passes covering the same area.
  // Find the typical depth of its turf, excluding thin fringes. This is
  // the layer that continues past the painted boundary. Isolated strokes
  // and small hills have no such base.
  turfLevel() {
    const bins = new Uint32Array(128 * 16 + 1);
    let count = 0;
    for (const p of this.points) {
      const m = this.target[p];
      if (m < .5) continue;
      bins[Math.min(bins.length - 1, Math.round(m * 16))]++;
      count++;
    }
    let n = count * .6, i = 0;
    while (i < bins.length - 1 && (n -= bins[i]) > 0) i++;
    return Math.max(0, i / 16 - .5) * smooth(1500, 5400, count);
  }

  // Use a single surface across the whole view. Broad swells continue
  // through the old footprint. Only local relief rises above them.
  extendMeadow(hills = null) {
    const { cols, rows, target, points, left, right } = this;
    this.fillFrom = points.length;
    const level = hills ? 0 : this.turfLevel();
    const spread = smooth(0, 1.3, level);
    const floor = .5 + Math.min(2.64, level * .86);
    // A very deep base needs a longer transition to its peaks.
    const crest = .5 + level * (1.5 + .85 * smooth(4, 16, level));
    const sunlight = this.sunlight = new Float32Array(target.length);
    const phase = (this.seed % 953) * .047;
    // Include every up-sun sample for the visible left and rear edges.
    for (let j = BACK; j < rows - 2; j++) {
      left[j] = Math.min(left[j], 2);
      right[j] = Math.max(right[j], cols - 10);
      this.shadeRow(j, 2, cols - 10);
      const z = j - this.halfZ;
      const turn = Math.sin(z * .038 + phase), bend = Math.sin(.088 * z);
      for (let i = 2; i < cols - 9; i++) {
        const x = i - this.halfX, p = j * cols + i;
        const wave = Math.sin(.063 * x + .086 * z + this.seed + bend);
        const light = Math.cos(.103 * x - .054 * z + this.seed);
        const bank = Math.sin(.038 * x + .029 * z + phase + 1.26 * turn);
        const ripple = Math.cos(.018 * x - .058 * z + .8 * wave + .69 * light);
        const swell = .59 * bank + .41 * ripple;
        const m = target[p];
        if (m < .027) points.push(p);
        if (hills) {
          // Keep rolling beyond the composed hills on wide or tall screens.
          const outer = smooth(76, 132, Math.max(.81 * Math.abs(x), Math.abs(z - 20)));
          const rolls = (1.65 + 5.35 * outer) * smooth(-.28, .92, swell);
          // Let the main summits stand clear of the new foothills.
          const peak = m * (1 + .65 * smooth(3, 10, m));
          target[p] = Math.max(peak, .55 + .47 * (1 + swell) + rolls);
        } else if (level > 0 && m < crest) {
          const saddle = Math.cos(.072 * x - .036 * z + turn + .55 * wave + phase);
          const ridge = .5 * bank + .25 * (ripple + saddle);
          const bed = floor + spread * (1.95 * ridge + 3.25 * smooth(.25, 1, ridge));
          const raised = smooth(.5 + level * 1.04, crest, m);
          target[p] = Math.max(.5, bed + raised * (m - bed));
        } else target[p] = Math.max(.5, m);
        sunlight[p] = .14 + .082 * wave + .051 * light - .089 * Math.tanh(.019 * (x + z));
      }
    }
    if (hills) this.contours(hills);
    this.lastX = this.lastZ = undefined;
    this.changing = true;
  }

  // Overlapping, tilted slopes. Evaluate only their bounding rectangles
  // once on load, with a smooth falloff in both height and slope.
  contours(hills) {
    const {cols, rows, target, mass, halfX, halfZ} = this;
    for (const [cx, cz, rx, rz, tilt, lift] of hills) {
      const start = Math.max(2, halfX + cx - rx);
      const end = Math.min(cols - 10, halfX + cx + rx);
      for (let i = start; i <= end; i++) {
        const dx = i - halfX - cx, side = 1 - (dx / rx) ** 2;
        const mid = halfZ + cz + dx * tilt;
        const back = Math.max(BACK, Math.ceil(mid - rz));
        const front = Math.min(rows - 3, Math.floor(mid + rz));
        for (let j = back; j <= front; j++) {
          const d = side - ((j - mid) / rz) ** 2;
          if (d <= 0) continue;
          const p = j * cols + i;
          target[p] += lift * d * d * d * (1 - smooth(1, 8, mass[p]));
        }
      }
    }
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
        const front = (.81 * dx + .59 * dz) / slope;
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

  // Use the same tuft everywhere in a landscape, including the original
  // painting. The camera, wind and stroke order never change its density.
  bladeCount(n, blades) {
    return n * (Number.isFinite(this.fillFrom) ? Math.ceil(2 * blades / 3) : blades);
  }

  makeRoots(from, blades, points = this.points) {
    const { cols } = this;
    const full = Number.isFinite(this.fillFrom);
    const count = this.bladeCount(1, blades);
    const data = new Float32Array((points.length - from) * count * 8);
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
      for (let j = 0; j < count; j++) {
        const angle = rand() * Math.PI * 2;
        const spread = Math.sqrt(rand());
        const px = Math.cos(angle) * spread, pz = Math.sin(angle) * spread;
        const head = rand() < (full ? .001365 : .00091);
        data[at++] = x + px * 4.4;
        data[at++] = z + pz * 4.4;
        data[at++] = length * (head ? 1.32 + rand() * .31 : .61 + .53 * rand());
        data[at++] = head ? -1 : (.82 + rand() * 1.28) * (full ? 1.065 : 1);
        data[at++] = lean + .33 * px + .096 * (rand() - .5);
        data[at++] = away + .38 * pz + .094 * (rand() - .5);
        data[at++] = tint + (rand() - .5) * .22;
        data[at++] = rand();
      }
    }
    return data;
  }
}
