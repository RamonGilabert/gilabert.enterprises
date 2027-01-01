'use strict';

// A lighter drawing path for browsers with GPU rendering disabled. Use the
// same roots, contours and wind, and paint the tufts from back to front.
class PencilRenderer {
  constructor(ctx) {
    this.ctx = ctx;
    this.palette = Array.from({length:64}, (_, i) => {
      const t = i / 63;
      return 'rgb(' + [37 + t*t*194, 63 + t*167, 13 + t*t*75].map(Math.round).join(',') + ')';
    });
  }

  draw(m, wind, w, h) {
    const c = this.ctx, { width, height } = c.canvas;
    c.setTransform(width / w, 0, 0, height / h, width / 2, height / 2);
    c.fillStyle = '#fff';
    c.fillRect(-w/2, -h/2, w, h);
    if (!m.points.length) return;
    if (m !== this.field || this.order.length !== m.points.length) {
      this.field = m;
      this.order = m.points.map((_, i) => i).sort((a, b) => m.points[a] - m.points[b]);
      this.count = clamp(Math.floor(12500 / m.points.length), 1, 6);
      this.roots = m.makeRoots(0, this.count);
    }
    const skip = Math.max(1, Math.floor(this.order.length / 12000));
    const { map, points, cols } = m;
    const r = this.roots;
    for (let i = 0; i < this.order.length; i += skip) {
      const index = points[this.order[i]], k = index * 4;
      if (map[k+1] < .04) continue;
      const x = (index % cols - m.halfX) * CELL;
      const y = (Math.floor(index / cols) - m.halfZ) * CELL * DEPTH;
      c.fillStyle = 'rgba(31,34,12,.009)';
      c.beginPath();
      c.ellipse(x + 11, y + 5, 19, 11, .27, 0, Math.PI * 2);
      c.fill();
    }
    const thickness = Math.pow(8 * skip / this.count, .64);
    for (let i = 0; i < this.order.length; i += skip) {
      const cell = this.order[i], k = 4 * points[cell];
      const growth = map[k+1], rise = map[k] * UP;
      if (growth < .04) continue;
      for (let j = 0; j < this.count; j++) {
        const a = 8 * (cell * this.count + j);
        const x = r[a], y = r[a+1] * DEPTH - rise;
        const t = smooth(0, .28, growth - .1 * r[a+7]);
        const len = t * r[a+2] * (.39 + .61 * growth);
        if (len < 1) continue;
        const u = clamp(Math.floor((x / w + .5) * wind.cols), 0, wind.cols - 1);
        const v = clamp(Math.floor(((y - .38 * len) / h + .5) * wind.rows), 0, wind.rows - 1);
        const n = 2 * (v * wind.cols + u);
        const dx = r[a+4] + 1.46 * wind.data[n], dz = r[a+5] + 1.46 * wind.data[n+1];
        const bend = 1 / Math.sqrt(1 + dx*dx + dz*dz);
        const tipX = x + len * dx * bend;
        const tipY = y + len * (DEPTH * dz - UP) * bend;
        const ctrlX = x + .19 * (tipX - x), ctrlY = y - .58 * len * UP;
        const ear = r[a+3] < 0;
        const size = ear ? .43 : .61 * t * thickness * r[a+3];
        const tone = .16 + .64 * map[k+2] + .46 * (r[a+6] - .5) + .29 * (r[a+7] - .5);
        c.fillStyle = ear ? '#debe62' : this.palette[clamp(Math.floor(63 * tone), 0, 63)];
        c.beginPath();
        c.moveTo(x - size, y);
        c.quadraticCurveTo(ctrlX - size, ctrlY, tipX, tipY);
        c.quadraticCurveTo(ctrlX + size, ctrlY, x + size, y);
        c.fill();
        if (ear && len > 64) {
          c.beginPath();
          c.moveTo(x, y);
          c.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
          c.strokeStyle = '#dfc679';
          c.lineWidth = .62;
          c.stroke();
          const angle = Math.atan2(tipY - ctrlY, tipX - ctrlX);
          for (let q = 1; q < 10; q++) {
            const f = q * .016;
            c.beginPath();
            c.ellipse(tipX * (1-f)**2 + ctrlX * 2*f*(1-f) + x * f*f,
              tipY * (1-f)**2 + ctrlY * 2*f*(1-f) + y * f*f,
              2.45, .55, angle + (q % 2 ? .48 : -.48), 0, Math.PI * 2);
            c.fill();
          }
        }
      }
    }
  }
}
