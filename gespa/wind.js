// Wind and blade deflection are separate fields. Moving the pointer sheds
// parcels of air. Their momentum carries on after the pointer has stopped.
class GespaWind {
  constructor(width, height, reduced = false) {
    this.scale = Math.max(.64, Math.min(1.28, Math.min(width, height) / 720));
    const cell = Math.max(13 * this.scale, Math.sqrt(width * height / 9400));
    this.cols = Math.max(2, Math.ceil(width / cell));
    this.rows = Math.max(2, Math.ceil(height / cell));
    this.dx = width / this.cols;
    this.dy = height / this.rows;
    const n = 2 * this.cols * this.rows;
    this.data = new Float32Array(n);
    this.velocity = new Float32Array(n);
    this.air = new Float32Array(n);
    this.parcels = [];
    this.reduced = reduced;
    this.clock = Math.random() * 500;
    this.delay = 1 + Math.random() * 2;
    if (!reduced) {
      this.breeze(0);
      this.data.set(this.air);
    }
  }

  leave() {
    this.last = null;
  }

  move(x, y, time = performance.now()) {
    const p = this.last;
    if (!p) {
      this.last = { x, y, time };
      return;
    }
    const s = this.scale;
    const dx = x - p.x, dy = y - p.y;
    const length = Math.hypot(dx, dy);
    if (length < 4 * s) return;
    this.last = { x, y, time };
    const seconds = Math.max(.003, Math.min(.08, (time - p.time) / 1000));
    const speed = length / (s * seconds);
    const drag = Math.min(.62, 430 / speed);
    const radius = s * (54 + 30 * Math.min(speed / 950, 1));
    // Distribute the impulse by distance, independent of pointer event rate.
    const count = Math.min(100, Math.ceil(length / (22 * s)));
    const strength = (1 - Math.exp(-speed / 350)) * (2.55 - 1.72 * drag) * length / (count * radius);
    for (let i = 0; i < count; ++i) {
      const t = (i + .5) / count;
      this.parcels.push({
        x: p.x + t * dx, y: p.y + t * dy, u: dx / length, v: dy / length,
        speed: s * speed * drag, radius, strength, age: 0
      });
    }
    if (this.parcels.length > 200) this.parcels.splice(0, this.parcels.length - 200);
  }

  // A front travels right across the view at an oblique angle. Finer ripples
  // drift through it at different rates, so nearby tufts don't move in lockstep.
  breeze(dt) {
    const { cols, rows, dx, dy, air, scale } = this;
    this.clock += dt;
    const t = this.clock;
    this.delay -= dt;
    if (this.delay <= 0 && !this.gust) {
      const a = (Math.random() - .5) * 1.5 + (Math.random() < .2 ? Math.PI : 0);
      const u = Math.cos(a), v = Math.sin(a);
      const radius = 145 + Math.random() * 170;
      const extent = (Math.abs(u) * cols * dx + Math.abs(v) * rows * dy) / (2 * scale) + radius;
      this.gust = { u, v, radius, extent, front: -extent,
        speed: 185 + 155 * Math.random(), strength: .38 + .61 * Math.random() };
    }
    const g = this.gust;
    if (g && (g.front += dt * g.speed) > g.extent) {
      this.gust = null;
      this.delay = Math.random() * 2.5;
    }
    let i = 0;
    for (let row = 0; row < rows; ++row) {
      const y = (row + .5 - rows * .5) * dy / scale;
      for (let col = 0; col < cols; ++col) {
        const x = (col + .5 - cols * .5) * dx / scale;
        const wave = Math.sin(.019 * x + .011 * y - 2.2 * t);
        const ripple = Math.sin(.036 * x - .043 * y - 4.45 * t + wave);
        const eddy = Math.sin(.013 * x + .029 * y - 1.61 * t + .42 * ripple);
        let u = .24 + .104 * wave + .054 * ripple, v = -.035 + .1 * eddy + .044 * ripple;
        if (g) {
          const d = (g.u * x + g.v * y - g.front + 19 * eddy) / g.radius;
          if (Math.abs(d) < 1) {
            const k = g.strength * (1 - d*d) * (1 - d*d) * (.91 + .1 * wave + .14 * ripple);
            u += k * g.u;
            v += k * g.v;
          }
        }
        air[i++] = u;
        air[i++] = v;
      }
    }
  }

  advect(dt) {
    const { cols, rows, dx, dy, air, parcels } = this;
    let kept = 0;
    for (const p of parcels) {
      p.age += dt;
      if (p.age > 1.25) continue;
      parcels[kept++] = p;
      const travel = p.speed * (1 - Math.exp(-1.6 * p.age)) / 1.6;
      const x = p.x + travel * p.u, y = p.y + travel * p.v;
      const r = p.radius * (1 + .63 * p.age);
      const strength = p.strength * Math.exp(-3.1 * p.age);
      const left = Math.max(0, Math.floor((x-r) / dx));
      const right = Math.min(cols, Math.ceil((x+r) / dx));
      const bottom = Math.min(rows, Math.ceil((y+r) / dy));
      for (let row = Math.max(0, Math.floor((y-r) / dy)); row < bottom; ++row) {
        const ry = ((row + .5) * dy - y) / r;
        let i = 2 * (row * cols + left);
        for (let col = left; col < right; ++col, i += 2) {
          const rx = ((col + .5) * dx - x) / r;
          const w = 1 - rx * rx - ry * ry;
          if (w <= 0) continue;
          const k = strength * w * w * w;
          // Slight outward shear at the flanks of the wake.
          const shear = .4 * (p.u * ry - p.v * rx);
          air[i] += k * (p.u - shear * p.v);
          air[i+1] += k * (p.v + shear * p.u);
        }
      }
    }
    parcels.length = kept;
  }

  step(dt) {
    dt = Math.min(.08, Math.max(0, dt));
    const { data, air, velocity } = this;
    if (this.reduced) air.fill(0);
    else this.breeze(dt);
    this.advect(dt);

    // Exact damped spring integration keeps the same lag and settling at
    // different refresh rates. Air speed saturates as the blades bend over.
    const decay = Math.exp(-11 * dt);
    const c = decay * Math.cos(15 * dt), s = decay * Math.sin(15 * dt) / 15;
    const a = c + 11 * s, b = c - 11 * s;
    for (let i = 0; i < data.length; i += 2) {
      const u = air[i], v = air[i+1];
      const scale = 1 / Math.sqrt(1 + .29 * (u*u + v*v));
      for (let j = i; j <= i+1; ++j) {
        const target = air[j] * scale;
        const offset = data[j] - target;
        data[j] = target + a * offset + s * velocity[j];
        velocity[j] = b * velocity[j] - 346 * s * offset;
      }
    }
  }
}
