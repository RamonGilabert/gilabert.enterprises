// The three travelling waves reuse this tiny sine table. Interpolation
// keeps the error below 4e-7 without three trig calls per cell per frame.
const windSines = Float32Array.from({length: 4097}, (_, i) => Math.sin(i * Math.PI / 2048));
const waveSin = radians => {
  const phase = radians * (2048 / Math.PI);
  const floor = Math.floor(phase);
  const i = floor & 4095;
  return windSines[i] + (phase - floor) * (windSines[i+1] - windSines[i]);
};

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
    this.wake = new Float32Array(n);
    this.transient = new Float32Array(n);
    this.bend = new Float32Array(n);
    this.planted = new Uint32Array(n / 2);
    this.cover = new Float32Array(n / 2);
    this.count = 0;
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

  // Project the middle of each tuft onto the same wind grid sampled by
  // the blades. Only rebuild this sparse list as the planting changes.
  setMeadow(m, worldWidth, worldHeight) {
    const { cols, rows, cover, planted } = this;
    cover.fill(0);
    let count = 0;
    const sx = cols / worldWidth, sy = rows / worldHeight;
    this.clearance = .003 / sx;
    for (let n = 0; n < m.points.length; n++) {
      const i = m.points[n], growth = m.map[4*i + 1];
      if (growth < .1) continue;
      const x = (i % m.cols - m.halfX) * CELL;
      const z = (Math.floor(i / m.cols) - m.halfZ) * CELL;
      const center = m.map[4*i] + 35 * (.32 + .68 * growth);
      const col = Math.floor(cols * .5 + x * sx);
      const row = Math.floor(rows * .5 + (z * DEPTH - center * UP) * sy);
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      const p = row * cols + col;
      if (!cover[p]) planted[count++] = p;
      cover[p] = Math.max(cover[p], growth);
    }
    this.count = count;
  }

  // Tips can slide past one another until the canopy compresses. Exchange
  // equal and opposite impulses along the contact normal. The spring below
  // carries that motion onward with a small delay, then damps the rebound.
  touch(dt) {
    const { cols, planted, cover, data, velocity, clearance } = this;
    const gain = 300 * Math.min(dt, .032);
    // A diagonal component uses the sum or difference of the two bends.
    // Include both diagonals so contact has no preferred sweep direction.
    const gap = 2 * clearance;
    for (let k = 0; k < this.count; k++) {
      const p = planted[k], i = p*2, col = p % cols;
      const q = p+cols, j = q*2, u = data[i], v = data[i+1];
      const right = col < cols - 1 ? u - data[i+2] - clearance : 0;
      if (right > 0 && cover[p+1]) {
        const impulse = gain * Math.min(cover[p], cover[p+1]) * right / (1 + 2 * right);
        velocity[i] -= impulse;
        velocity[i+2] += impulse;
      }
      if (q >= cover.length) continue;
      const front = v - data[j+1] - clearance;
      if (front > 0 && cover[q]) {
        const impulse = gain * Math.min(cover[p], cover[q]) * front / (1 + 2 * front);
        velocity[i+1] -= impulse;
        velocity[j+1] += impulse;
      }
      for (let sign = -1; sign <= 1; sign += 2) {
        if (col + sign < 0 || col + sign >= cols) continue;
        const target = j + 2 * sign;
        const depth = (u - data[target]) * sign + v - data[target+1] - gap;
        if (depth <= 0 || !cover[q + sign]) continue;
        // Diagonal contacts are softer. Halve their force to project
        // both the compression and the response onto a unit diagonal.
        const impulse = .275 * gain * Math.min(cover[p], cover[q+sign]) * depth
                      / (1 + Math.SQRT2 * depth);
        velocity[i] -= sign * impulse;
        velocity[i+1] -= impulse;
        velocity[target] += sign * impulse;
        velocity[target+1] += impulse;
      }
    }
  }

  move(x, y, time = performance.now(), hover = false) {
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
    const width = s * (54 + 30 * Math.min(speed / 950, 1));
    // Free cursor sweeps reach farther across the grass. Keep each impulse
    // tied to the original width so short motions retain their strength.
    const radius = hover ? width * 1.83 : width;
    // Distribute the impulse by distance, independent of pointer event rate.
    const count = Math.min(100, Math.ceil(length / (22 * s)));
    const strength = (1 - Math.exp(-speed / 350)) * (2.55 - 1.72 * drag) * length / (count * width);
    for (let i = 0; i < count; ++i) {
      const t = (i + .5) / count;
      this.parcels.push({
        x: p.x + t * dx, y: p.y + t * dy, u: dx / length, v: dy / length,
        speed: s * speed * drag, radius, strength, hover, age: 0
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
    const sx = dx / scale, sy = dy / scale;
    const start = (.5 - cols * .5) * sx;
    const inverse = g ? 1 / g.radius : 0;
    let i = 0;
    for (let row = 0; row < rows; ++row) {
      const y = (row + .5 - rows * .5) * sy;
      const a = .011 * y - 2.2 * t, b = -.043 * y - 4.45 * t, c = .029 * y - 1.61 * t;
      const front = g ? g.v * y - g.front : 0;
      for (let col = 0, x = start; col < cols; ++col, x += sx) {
        const wave = waveSin(.019 * x + a);
        const ripple = waveSin(.036 * x + b + wave);
        const eddy = waveSin(.013 * x + c + .42 * ripple);
        let u = .24 + .104 * wave + .054 * ripple, v = -.035 + .1 * eddy + .044 * ripple;
        if (g) {
          const d = (g.u * x + front + 19 * eddy) * inverse;
          if (Math.abs(d) < 1) {
            const k = g.strength * (1 - d*d) * (1 - d*d) * (.91 + .1 * wave + .14 * ripple);
            this.transient[i] = k * g.u;
            this.transient[i+1] = k * g.v;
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
    let wake;
    for (const p of parcels) {
      p.age += dt;
      if (p.age >= (p.hover ? 1 : 1.25)) continue;
      parcels[kept++] = p;
      if (p.hover && !wake) wake = this.wake.fill(0);
      const flow = p.hover ? wake : air;
      const travel = p.speed * (1 - Math.exp(-1.6 * p.age)) / 1.6;
      const x = p.x + travel * p.u, y = p.y + travel * p.v;
      const r = p.radius * (1 + .63 * p.age);
      const inverse = 1 / r;
      // Ease the moving air away before the parcel expires, even when
      // a fast sweep leaves many overlapping parcels behind it.
      const fade = p.hover ? Math.max(0, (p.age - .3) / .7) : 0;
      const strength = p.strength * Math.exp(-3.1 * p.age) * (1 - fade*fade*(3 - 2*fade));
      const left = Math.max(0, Math.floor((x-r) / dx));
      const right = Math.min(cols, Math.ceil((x+r) / dx));
      const bottom = Math.min(rows, Math.ceil((y+r) / dy));
      for (let row = Math.max(0, Math.floor((y-r) / dy)); row < bottom; ++row) {
        const ry = ((row + .5) * dy - y) * inverse;
        let i = 2 * (row * cols + left);
        for (let col = left; col < right; ++col, i += 2) {
          const rx = ((col + .5) * dx - x) * inverse;
          const w = 1 - rx * rx - ry * ry;
          if (w <= 0) continue;
          const k = strength * w * w * w;
          // Slight outward shear at the flanks of the wake.
          const shear = .4 * (p.u * ry - p.v * rx);
          flow[i] += k * (p.u - shear * p.v);
          flow[i+1] += k * (p.v + shear * p.u);
        }
      }
    }
    parcels.length = kept;
    // Limit the combined hover wind so overlapping sweeps keep a wide,
    // soft edge without pinning stems down in the middle. The vector
    // keeps its direction and approaches a maximum magnitude of .42.
    if (wake) for (let i = 0; i < wake.length; i += 2) {
      const x = wake[i], y = wake[i+1];
      if (!x && !y) continue;
      const gain = .84 / Math.sqrt(1 + 4 * (x*x + y*y));
      this.transient[i] += x * gain;
      this.transient[i+1] += y * gain;
    }
  }

  step(dt) {
    dt = Math.min(.08, Math.max(0, dt));
    const { data, air, velocity, transient, bend } = this;
    transient.fill(0);
    if (this.reduced) air.fill(0);
    else this.breeze(dt);
    if (this.parcels.length) this.advect(dt);
    if (this.count) this.touch(dt);

    // Exact damped spring integration keeps the same lag and settling at
    // different refresh rates. Air speed saturates as the blades bend over.
    const decay = Math.exp(-11 * dt);
    const c = decay * Math.cos(15 * dt), s = decay * Math.sin(15 * dt) / 15;
    const a = c + 11 * s, b = c - 11 * s, spring = 346 * s;
    const follow = 1 - Math.exp(-5 * dt);
    for (let i = 0; i < data.length; i += 2) {
      // Remember the bend from a passing gust separately from the steady
      // breeze. As the load eases, each tuft swings back in its own time.
      const gx = transient[i], gy = transient[i+1];
      const mx = bend[i], my = bend[i+1];
      const load = mx*mx + my*my;
      const force = gx*gx + gy*gy;
      let release = 0;
      if (load > 1e-6 || force > 0) {
        if (force < load) release = .4 * (1 - Math.sqrt(force/load));
        bend[i] = mx + follow * (gx - mx);
        bend[i+1] = my + follow * (gy - my);
      } else if (load) {
        bend[i] = bend[i+1] = 0;
      }
      const u = air[i] + gx - release*mx, v = air[i+1] + gy - release*my;
      const scale = 1 / Math.sqrt(1 + .29 * (u*u + v*v));
      const x = u * scale, y = v * scale;
      const dx = data[i] - x, dy = data[i+1] - y;
      data[i] = x + a * dx + s * velocity[i];
      data[i+1] = y + a * dy + s * velocity[i+1];
      velocity[i] = b * velocity[i] - spring * dx;
      velocity[i+1] = b * velocity[i+1] - spring * dy;
    }
  }
}
