'use strict';

// Canvas fallback. The shadow changes only with the terrain. The blades
// above it are redrawn back to front as the wind changes.
class PencilRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    // Once planted, a tuft keeps its blades and their widths. Drawing in
    // another corner must never change the density of the existing meadow.
    this.count = 3;
    this.widthScale = Math.sqrt(8 / this.count);
    // A fixed palette replaces thousands of Canvas gradient fills per frame.
    const mix = (a, b, t) => a + (b - a) * t;
    this.colors = new Uint32Array(64 * 64 + 3);
    this.colors.set([0xff57a5c1, 0xff83d6f3, 0xff60aacf], 4096); // Seed stem and grains, RGBA bytes.
    for (let i = 0; i < 64; ++i) {
      const sun = i / 63;
      for (let j = 0; j < 64; ++j) {
        const t = j / 63;
        const ramp = (root, leaf, tip) => Math.round(t < .6 ? mix(root, leaf, t / .6) : mix(leaf, tip, (t - .6) / .4));
        const r = ramp(mix(15, 78, sun), mix(33, 203, sun), mix(80, 255, sun));
        const g = ramp(mix(30, 99, sun), mix(65, 217, sun), mix(114, 252, sun));
        const b = ramp(mix(9, 21, sun), mix(11, 65, sun), mix(37, 167, sun));
        this.colors[i * 64 + j] = 0xff000000 | b << 16 | g << 8 | r;
      }
    }
  }

  // Blend only the two antialiased edge pixels. Interior runs are opaque.
  edge(i, color, coverage) {
    const dst = this.pixels32[i], a = (coverage * 255 + .5) | 0;
    if (!dst) {
      this.pixels32[i] = (a << 24) | (color & 0xffffff);
      return;
    }
    const rb = (((color & 0xff00ff) * a + (dst & 0xff00ff) * (256 - a)) >>> 8) & 0xff00ff;
    const ga = ((((color >>> 8) & 0xff00ff) * a + ((dst >>> 8) & 0xff00ff) * (256 - a))) & 0xff00ff00;
    this.pixels32[i] = rb | ga;
  }

  // Draw a tapered projected ribbon in short spans along its dominant axis.
  // The centres follow the same quadratic arc as the seed heads.
  segment(x0, y0, x1, y1, r0, r1, tone, t0, t1, prev = null) {
    const steep = Math.abs(y1-y0) > Math.abs(x1-x0);
    let a = steep ? y0 : x0, b = steep ? y1 : x1;
    let u = steep ? x0 : y0, v = steep ? x1 : y1;
    // A change of scan direction leaves a small wedge at the joint.
    // Extend only that joint so neighbouring spans meet on the outside.
    if (prev !== null && prev !== steep && b !== a) {
      const overlap = Math.min(.85 * r0 / Math.abs(b - a), 1);
      a += (a - b) * overlap;
      u += (u - v) * overlap;
    }
    if (a > b) {
      let swap = a; a = b; b = swap;
      swap = u; u = v; v = swap;
      swap = r0; r0 = r1; r1 = swap;
      swap = t0; t0 = t1; t1 = swap;
    }
    const first = Math.max(0, Math.ceil(a - .5));
    const end = Math.min(steep ? this.H : this.W, Math.ceil(b - .5));
    if (first >= end) return steep;
    const limit = steep ? this.W : this.H, step = steep ? 1 : this.W;
    const slope = (v - u) / (b - a);
    const scale = Math.sqrt(1 + slope * slope);
    const dr = (r1 - r0) * scale / (b - a), dt = (t1 - t0) / (b - a);
    const data = this.pixels32;
    const rowStep = steep ? this.W : 1;
    for (let i = first, base = first * rowStep; i < end; i++, base += rowStep) {
      const d = i + .5 - a;
      const center = u + slope * d, radius = r0 * scale + d * dr;
      const lo = Math.max(0, center - radius), hi = Math.min(limit, center + radius);
      if (lo >= hi) continue;
      // Bounds are already clipped. Convert to positive integer pixel and palette indices.
      const left = lo | 0, right = hi | 0;
      const color = this.colors[tone + ((t0 + dt * d + .5) | 0)];
      let idx = base + left * step;
      if (left === right) {
        this.edge(idx, color, hi - lo);
      } else {
        this.edge(idx, color, left + 1 - lo);
        idx += step;
        for (let j = left + 1; j < right; j++, idx += step) data[idx] = color;
        if (hi > right) this.edge(idx, color, hi - right);
      }
    }
    return steep;
  }

  prepare(m) {
    const { points, cols, rows } = m;
    if (this.field !== m) {
      this.field = m;
      this.size = 0;
      this.blades = new Float32Array(0);
      this.cellAt = new Int32Array(cols * rows);
      this.order = new Int32Array(cols * rows);
    }
    const total = points.length;
    const roots = m.makeRoots(this.size, this.count);
    if (!this.size && Number.isFinite(m.fillFrom)) {
      this.blades = roots;
    } else {
      const offset = 8 * m.bladeCount(this.size, this.count);
      if (this.blades.length < offset + roots.length) {
        const capacity = Math.min(cols * rows, Math.ceil(total * 1.5));
        const array = new Float32Array(8 * m.bladeCount(capacity, this.count));
        array.set(this.blades);
        this.blades = array;
      }
      this.blades.set(roots, offset);
    }
    // Scan the grid in depth order. New roots can interleave with old
    // ones, but their relative drawing order is independent of the stroke.
    const cells = this.cellAt;
    for (let i = this.size; i < total; i++) cells[points[i]] = i + 1;
    let at = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i]) this.order[at++] = cells[i] - 1;
    }
    this.size = total;
  }

  shade(m) {
    const { cols, rows, map } = m;
    if (!this.ground || this.ground.width !== cols || this.ground.height !== rows) {
      const layer = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(cols, rows)
        : this.ctx.canvas.ownerDocument.createElement('canvas');
      layer.width = cols;
      layer.height = rows;
      this.ground = layer;
      this.shadow = layer.getContext('2d');
      this.pixels = this.shadow.createImageData(cols, rows);
      this.density = new Float32Array(cols * rows);
    }
    const d = this.density, rgba = this.pixels.data;
    d.fill(0);
    for (const i of m.points) {
      const k = 4 * i, cover = map[k + 3];
      d[i] += .59 * cover + .24 * map[k + 1];
      // Each tuft casts a soft tail toward the lower right.
      const reach = Math.min(14, 3 + map[k + 1] * 5 + map[k] * .11);
      for (let j = 1; j <= reach; ++j) {
        const q = i + j + Math.round(j * .68) * cols;
        const a = cover * (.026 - j * .00115);
        d[q] += a;
        d[q - cols] += a * .46;
        d[q + cols] += a * .46;
      }
    }
    for (let i = cols; i < d.length - cols; ++i) {
      const k = 4 * i;
      rgba[k] = 21;
      rgba[k+1] = 30;
      rgba[k+2] = 24;
      rgba[k+3] = 132 * d[i] + 30 * (d[i-1] + d[i+1] + d[i-cols] + d[i+cols]);
    }
    this.shadow.putImageData(this.pixels, 0, 0);
  }

  draw(m, wind, w, h, dirty, sky = 1) {
    const c = this.ctx, { width, height } = c.canvas;
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (!m.points.length) {
      c.clearRect(0, 0, width, height);
      return;
    }
    const { map, points, cols, rows } = m;
    if (this.field !== m || this.size !== points.length) {
      this.prepare(m);
      dirty = true;
    }
    const full = Number.isFinite(m.fillFrom);
    if (dirty && !full) this.shade(m);
    if (!this.image || width !== this.W || height !== this.H) {
      this.W = width;
      this.H = height;
      this.image = c.createImageData(width, height);
      this.pixels32 = new Uint32Array(this.image.data.buffer);
    }
    this.pixels32.fill(full ? 0xff0e3020 : 0);
    const scaleX = width / w, scaleY = height / h;
    const r = this.blades;
    const widthScale = this.widthScale;
    const air = wind.data, stride = wind.cols * 2;
    for (let index = 0; index < this.size; index++) {
      const cell = this.order[index];
      const k = 4 * points[cell];
      const growth = map[k+1], rise = map[k] * UP;
      if (growth < .01) continue;
      // The outside leaves grow away from denser tufts.
      const fringe = 1 - smooth(.08, .67, growth);
      const ox = map[k-3] - map[k+5], oz = map[k+1-4*cols] - map[k+1+4*cols];
      const outward = fringe / Math.sqrt(ox*ox + oz*oz + .003);
      const sx = (map[k-4] - map[k+4]) / (2 * CELL);
      const sz = (map[k-4*cols] - map[k+4*cols]) / (2 * CELL);
      const lean = .18 * smooth(5, 25, map[k]) / Math.sqrt(1 + sx*sx + sz*sz);
      const first = m.bladeCount(cell, this.count), end = m.bladeCount(cell + 1, this.count);
      for (let a = 8 * first; a < 8 * end; a += 8) {
        const x = r[a], y = r[a+1] * DEPTH - rise, variation = r[a+7];
        const t = smooth(.006, .185, growth - .105 * variation);
        const len = t * r[a+2] * (.32 + .68 * growth) * (1 + fringe * (.88 * variation - .16));
        if (len < 1) continue;
        if (full && (Math.abs(x) > w/2 + len + 7 || y - len > h/2 + 7 || y + len * DEPTH < -h/2 - 7)) continue;
        const u = clamp((x / w + .5) * wind.cols - .5, 0, wind.cols - 1.0001);
        const v = clamp(((y - .37 * len) / h + .5) * wind.rows - .5, 0, wind.rows - 1.0001);
        const n = Math.floor(v) * stride + 2 * Math.floor(u), b = n + stride;
        const fx = u % 1, fy = v % 1;
        const wx = (air[n]*(1-fx)+air[n+2]*fx)*(1-fy) + (air[b]*(1-fx)+air[b+2]*fx)*fy;
        const wz = (air[n+1]*(1-fx)+air[n+3]*fx)*(1-fy) + (air[b+1]*(1-fx)+air[b+3]*fx)*fy;
        const sweep = outward * (.42 + 1.63 * variation);
        const dx = r[a+4] * (1 + 1.94 * fringe) - .194 * fringe + ox * sweep + sx * lean + (1.28 + .34 * variation) * wx;
        const dz = r[a+5] * (1 + 1.94 * fringe) + oz * sweep + sz * lean + (1.28 + .34 * variation) * wz;
        const ear = r[a+3] < 0;
        // Match a quadratic to the arc's end and midpoint. This keeps the
        // tips from stretching when a gust folds a blade nearly flat.
        const force = Math.sqrt(dx*dx + dz*dz) || .0001;
        const half = (1 - Math.exp(-1.02 * force)) * (ear ? .98 : 1.36);
        const angle = Math.min(1.54, 1.2 * half + .14 * Math.max(0, force - .7) + .28 * variation * fringe * smooth(0, .15, force));
        const chord = len * Math.sin(half) / half, reach = chord * Math.sin(angle) / force;
        const tipX = x + dx * reach;
        const tipY = y + DEPTH * dz * reach - UP * chord * Math.cos(angle);
        const offset = chord * .5 * Math.tan(half * .5);
        const ctrlX = .5 * (x + tipX) - offset * dx / force * Math.cos(angle);
        const ctrlY = .5 * (y + tipY) - offset * (DEPTH * dz / force * Math.cos(angle) + UP * Math.sin(angle));

        const tone = map[k+2] + (r[a+6] - .5) * .62 + (variation - .5) * .26
          - .20 * dx / force * Math.sin(angle) + .21 * wx + .12 * Math.sin(x * .04 + r[a+1] * .047 + r[a+6] * 3);
        const light = clamp(Math.floor(63 * tone), 0, 63);
        const size = scaleX * (ear ? .41 : .49 * t * widthScale * r[a+3]);
        const tx = tipX - x, ty = tipY - y;
        const curveX = 2 * (ctrlX - x) - tx, curveY = 2 * (ctrlY - y) - ty;
        const cx = x * scaleX + width / 2, cy = y * scaleY + height / 2;
        const segments = clamp(Math.ceil(Math.sqrt((Math.abs(curveX) + Math.abs(curveY)) * scaleX * .8)), 2, 10);
        const head = ear && len > 54;
        let ax = cx, ay = cy, radius = size, prior = null;
        const shade = head ? 0 : 63 / segments;
        for (let j = 1; j <= segments; j++) {
          const f = j / segments, bend = f * (1 - f);
          const bx = cx + scaleX * (tx * f + curveX * bend);
          const by = cy + scaleY * (ty * f + curveY * bend);
          const thickness = head ? .29 * scaleX : size * (1 - f*f);
          prior = this.segment(ax, ay, bx, by, radius, thickness, head ? 4096 : light * 64,
            (j - 1) * shade, j * shade, prior);
          ax = bx; ay = by; radius = thickness;
        }
        if (head) {
          // Draw the seeds now so nearer blades can hide the stalk.
          for (let q = 1; q <= 16; q++) {
            const f = q * .017, g = 1 - f;
            const angle = Math.atan2(ty + curveY * (2*f - 1), tx + curveX * (2*f - 1)) + (q % 2 ? .65 : -.65);
            const length = (2 + 2.5 * Math.sin(q * .19)) * scaleX;
            const ox = cx + scaleX * (tx * g + curveX * f * g);
            const oy = cy + scaleY * (ty * g + curveY * f * g);
            this.segment(ox, oy, ox + length * Math.cos(angle), oy + length * Math.sin(angle),
              .53 * scaleX, .22 * scaleX, q % 2 ? 4097 : 4098, 0, 0);
          }
        }
      }
    }
    c.putImageData(this.image, 0, 0);
    if (full) return;
    c.setTransform(scaleX, 0, 0, scaleY, width / 2, height / 2);
    c.globalCompositeOperation = 'destination-over';
    c.globalAlpha = .95 - .12 * sky;
    c.drawImage(this.ground, -cols * CELL * .5, -rows * CELL * DEPTH * .5, cols * CELL, rows * CELL * DEPTH);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }
}
