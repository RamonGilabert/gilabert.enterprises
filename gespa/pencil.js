'use strict';

// Canvas fallback. The shadow changes only with the terrain. The blades
// above it are redrawn back to front as the wind changes.
class PencilRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    const ramp = (a, b) => Array.from({ length:64 }, (_, i) =>
      'rgb(' + a.map((v, j) => Math.round(v + (b[j] - v) * i / 63)).join(',') + ')');
    const roots = ramp([15, 30, 9], [78, 99, 21]);
    const leaves = ramp([33, 65, 11], [203, 217, 65]);
    const tips = ramp([80, 114, 37], [255, 252, 167]);
    this.colors = roots.map((root, i) => {
      const g = ctx.createLinearGradient(0, 0, 0, 1);
      g.addColorStop(0, root);
      g.addColorStop(.6, leaves[i]);
      g.addColorStop(1, tips[i]);
      return g;
    });
  }

  prepare(m) {
    const total = m.points.length;
    const count = clamp(Math.floor(13000 / total), 1, 7);
    if (this.field !== m || this.count !== count) {
      this.field = m;
      this.count = count;
      this.size = 0;
      this.blades = new Float32Array(0);
    }
    const stride = count * 8;
    if (this.blades.length < total * stride) {
      const array = new Float32Array(stride * Math.ceil(total * 1.5));
      array.set(this.blades);
      this.blades = array;
    }
    this.blades.set(m.makeRoots(this.size, count), this.size * stride);
    this.size = total;
    this.order = [];
    // Thin very large fields without skipping entire rows of the grid.
    const fraction = 13000 / total;
    for (let i = 0; i < total; i++) {
      if (fraction >= 1 || (Math.imul(m.points[i], 2654435761) >>> 0) < fraction * 4294967296) this.order.push(i);
    }
    this.order.sort((a, b) => m.points[a] - m.points[b]);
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
    c.clearRect(0, 0, width, height);
    if (!m.points.length) return;
    const { map, points, cols, rows } = m;
    if (this.field !== m || this.size !== points.length) {
      this.prepare(m);
      dirty = true;
    }
    if (dirty) this.shade(m);
    c.setTransform(width / w, 0, 0, height / h, width / 2, height / 2);
    c.globalAlpha = .95 - .12 * sky;
    c.drawImage(this.ground, -cols * CELL * .5, -rows * CELL * DEPTH * .5, cols * CELL, rows * CELL * DEPTH);
    c.globalAlpha = 1;

    const scaleX = width / w, scaleY = height / h;
    const r = this.blades;
    const widthScale = Math.pow(8 * points.length / (this.order.length * this.count), .59);
    const air = wind.data, stride = wind.cols * 2;
    for (const cell of this.order) {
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
      for (let j = 0; j < this.count; j++) {
        const a = 8 * (cell * this.count + j);
        const x = r[a], y = r[a+1] * DEPTH - rise, variation = r[a+7];
        const t = smooth(.006, .185, growth - .105 * variation);
        const len = t * r[a+2] * (.32 + .68 * growth) * (1 + fringe * (.88 * variation - .16));
        if (len < 1) continue;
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
        const angle = Math.min(1.54, 1.2 * half + .14 * Math.max(0, force - .7) + .28 * variation * fringe);
        const chord = len * Math.sin(half) / half, reach = chord * Math.sin(angle) / force;
        const tipX = x + dx * reach;
        const tipY = y + DEPTH * dz * reach - UP * chord * Math.cos(angle);
        const offset = chord * .5 * Math.tan(half * .5);
        const ctrlX = .5 * (x + tipX) - offset * dx / force * Math.cos(angle);
        const ctrlY = .5 * (y + tipY) - offset * (DEPTH * dz / force * Math.cos(angle) + UP * Math.sin(angle));

        const tone = map[k+2] + (r[a+6] - .5) * .62 + (variation - .5) * .26
          - .20 * dx / force * Math.sin(angle) + .21 * wx + .12 * Math.sin(x * .04 + r[a+1] * .047 + r[a+6] * 3);
        const light = clamp(Math.floor(63 * tone), 0, 63);
        // In local blade space the root is at (0,0), the tip at (0,1).
        // Reuse one gradient per tone across every blade and every frame.
        const tx = tipX - x, ty = tipY - y, dist = Math.max(.1, Math.sqrt(tx*tx + ty*ty));
        const nx = -ty / dist, ny = tx / dist;
        const cx = (ctrlX-x) * nx + (ctrlY-y) * ny;
        const cy = ((ctrlX-x) * ny - (ctrlY-y) * nx) / dist;
        const size = ear ? .41 : .49 * t * widthScale * r[a+3];
        c.setTransform(nx * scaleX, ny * scaleY, tx * scaleX, ty * scaleY,
          width * .5 + x * scaleX, height * .5 + y * scaleY);
        c.fillStyle = this.colors[light];
        c.beginPath();
        c.moveTo(-size, 0);
        c.quadraticCurveTo(cx - size, cy, 0, 1);
        c.quadraticCurveTo(cx + size, cy, size, 0);
        c.fill();
        if (ear && len > 54) {
          c.setTransform(scaleX, 0, 0, scaleY, width / 2, height / 2);
          c.beginPath();
          c.moveTo(x, y);
          c.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
          c.strokeStyle = '#c1a557';
          c.lineWidth = .57;
          c.stroke();
          for (let q = 1; q <= 16; q++) {
            const f = q * .017, g = 1 - f;
            const a = Math.atan2((tipY-ctrlY)*g + (ctrlY-y)*f, (tipX-ctrlX)*g + (ctrlX-x)*f) + (q % 2 ? .65 : -.65);
            const s = 1 + 1.25 * Math.sin(q * .19);
            c.beginPath();
            c.ellipse(tipX*g*g + ctrlX*2*f*g + x*f*f + Math.cos(a)*s,
              tipY*g*g + ctrlY*2*f*g + y*f*f + Math.sin(a)*s, s, .48, a, 0, Math.PI * 2);
            c.fillStyle = q % 2 ? '#f3d683' : '#cfaa60';
            c.fill();
          }
        }
      }
    }
    c.setTransform(scaleX, 0, 0, scaleY, width / 2, height / 2);
  }
}
