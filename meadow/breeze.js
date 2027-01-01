/* A thin living canopy above the still, sunlit meadow. All lengths are in
   projected tile widths, so the same stems stay rooted as the camera moves. */
window.MeadowBreeze = class MeadowBreeze {
  constructor(canvas, fieldImage, {w, x, a}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.tufts = [];
    this.batches = [];
    this.sow(fieldImage, w, x, a);
    this.tick = time => {
      this.frame = 0;
      this.draw(time);
    };
    this.wake = () => {
      this.stop();
      this.last = 0;
      if (this.motion?.matches) {
        for (const t of this.tufts) t.bend = t.speed = 0;
        this.leave();
      }
      this.schedule();
    };
    this.motion?.addEventListener?.('change', this.wake);
    document.addEventListener('visibilitychange', this.wake);
  }

  sow(image, w, ax, ay) {
    // Read the underlying light just once. The blade palette follows the
    // field's hills, even at the bright, nearly translucent western rim.
    const sample = document.createElement('canvas');
    const W = sample.width = 360;
    const H = sample.height = Math.round(W * image.naturalHeight / image.naturalWidth);
    const light = sample.getContext('2d');
    let rgba;
    try {
      light.drawImage(image, 0, 0, W, H);
      rgba = light.getImageData(0, 0, W, H).data;
    } catch { /* An opaque image source can still use the midtone palette. */ }
    const paint = new Map();
    const lerp = (x, y, t) => x + (y - x) * t;
    let seed = 137;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let n = 0; n < 7; n++) {
      const l = n / 6;
      const colors = [
        [lerp(55, 138, l), lerp(68, 142, l), lerp(12, 43, l), .32],
        [lerp(133, 236, l), lerp(148, 227, l), lerp(40, 120, l), .40],
        [lerp(183, 255, l), lerp(182, 249, l), lerp(72, 187, l), .48]
      ];
      for (const [j, [r,g,b,opacity]] of colors.entries()) {
        paint.set(n * 3 + j, {
          color: 'rgba(' + [Math.round(r), Math.round(g), Math.round(b), opacity].join(',') + ')',
          blades: []
        });
      }
    }
    for (let n = 0; n < 1040; n++) {
      // The denser hem softens the rim, especially against the open sky.
      const hem = n >= 720;
      let i = 8.94 * random() - .47, j = 8.94 * random() - .47;
      if (hem) {
        const v = n % 4 < 2 ? -.47 + .29 * random() : 8.47 - .21 * random();
        if (n % 2) i = v; else j = v;
      }
      const x = .5 * (i - j), y = .25 * (i + j - 8);
      const sx = Math.floor(W * (ax + x / w)), sy = Math.floor(H * ay + W * y / w);
      const p = 4 * (sx + W * sy);
      if (rgba && rgba[p+3] < 130) continue;
      const sun = rgba ? Math.max(0, Math.min(1, (rgba[p+1] - 74) / 138)) : .5;
      const tint = Math.round(6 * sun);
      const t = {
        x, y, key: Math.round(i) + 9 * Math.round(j),
        bend: 0, speed: 0, phase: 6.283 * random(), thin: random(),
        visible: false
      };
      this.tufts.push(t);
      const growth = .82 + .23 * Math.sin(5*x + 7*y) + .25 * random();
      const length = (hem ? .162 : .098) * growth * (.84 + .43 * sun);
      const direction = .55 * random() - .34;
      const plume = (hem ? .023 : .038) > random();
      for (let n = 0; n < 6; n++) {
        const oat = n === 0 && plume;
        const z = random();
        const batch = paint.get(tint * 3 + (oat || z > .83 ? 2 : z > .40 ? 1 : 0));
        const angle = direction + .95 * (random() - .5);
        const root = -.14 + .61 * random();
        const end = Math.min(1.43, root + .45 + .66 * random());
        const h = oat ? .288 + .089 * random() : length * (.65 + .62 * random());
        // Precompute the rest tangents of two equal sections. At each frame
        // rotate them independently to bend the stem without stretching it.
        const initial = (.75*root + .25*end);
        const final = (.25*root + .75*end);
        batch.blades.push({
          tuft:t, dx:(random() - .5) * .054, dy:(random() - .5) * .021,
          h:h * .5, thick:oat ? .0047 : .004 + .007 * random(), oat,
          u:Math.cos(angle), v:.5 * Math.sin(angle),
          x0:Math.sin(initial), z0:Math.cos(initial),
          x1:Math.sin(final), z1:Math.cos(final)
        });
      }
    }
    this.batches = [...paint.values()];
  }

  view({width, height, dpr, px, py, u, cells}) {
    const scale = Math.min(dpr || 1, 2, Math.sqrt(1800000 / Math.max(1, width * height)));
    const w = Math.max(1, Math.round(width*scale)), h = Math.max(1, Math.round(height*scale));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const moved = px !== this.px || py !== this.py || u !== this.u ||
      width !== this.width || height !== this.height || scale !== this.scale;
    if (moved) this.leave();
    Object.assign(this, {width, height, scale, px, py, u});
    let count = 0;
    for (const t of this.tufts) {
      const c = cells[t.key], left = px + u*t.x, base = py + u*t.y;
      t.visible = !c?.id && !c?.path &&
        left > -.4*u && left < width+.17*u && base > -.05*u && base < height+.39*u &&
        t.thin < Math.min(1, .37 + u/210);
      if (t.visible) count++;
    }
    this.visible = count;
    if (!count) {
      this.stop();
      this.ctx.clearRect(0,0,w,h);
    } else if (moved && this.last) {
      // Match this exact frame during a drag or pinch.
      this.stop();
      this.draw(performance.now());
    } else {
      this.schedule();
    }
  }

  air(x,y) {
    if (this.motion?.matches || !this.visible) return;
    const a = (x - this.px)/this.u, b = (y - this.py)/this.u;
    const last = this.cursor;
    this.cursor = {a,b};
    if (!last) return;
    const dx = a - last.a, dy = b - last.b;
    const distance2 = dx*dx + dy*dy;
    if (distance2 < 1e-9 || distance2 > 4) return;
    const radius = Math.max(.36, Math.min(.85, 60 / this.u));
    const force = 12 * (dx + .32*dy);
    let touched = false;
    for (const t of this.tufts) {
      if (!t.visible) continue;
      const x = t.x - last.a, y = t.y - last.b;
      const k = Math.max(0, Math.min(1, (x*dx + y*dy) / distance2));
      const d = 1 - ((x - k*dx)**2 + 2*(y - k*dy)**2)/(radius*radius);
      if (d <= 0) continue;
      t.speed = Math.max(-6, Math.min(6, t.speed + force*d*d));
      touched = true;
    }
    if (touched) {
      this.activeUntil = performance.now() + 850;
      this.schedule();
    }
  }

  leave() { this.cursor = null; }
  stop() {
    clearTimeout(this.delay);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
  schedule() {
    clearTimeout(this.delay);
    if (this.visible && !this.frame && !document.hidden)
      this.frame = requestAnimationFrame(this.tick);
  }
  destroy() {
    this.stop();
    this.motion?.removeEventListener?.('change', this.wake);
    document.removeEventListener('visibilitychange', this.wake);
  }

  draw(now) {
    if (document.hidden || !this.visible) return;
    const {canvas, ctx, scale, u, px, py} = this;
    const dt = this.last ? Math.max(0, Math.min(.06, (now - this.last)*.001)) : 0;
    this.last = now;
    if (!this.motion?.matches) this.time += dt;
    const time = this.time;
    // Exact damped spring return, stable across low frame rates.
    const decay = Math.exp(-6*dt), co = decay*Math.cos(8*dt), si = decay*Math.sin(8*dt)/8;
    for (const t of this.tufts) {
      if (!t.visible) { t.speed = t.bend = 0; continue; }
      const {x,y,bend,speed} = t;
      t.bend = (co+6*si)*bend + si*speed;
      t.speed = (co-6*si)*speed - 100*si*bend;
      const wave = Math.sin(2.7*x + 1.7*y - 1.55*time);
      const ripple = Math.sin(5.8*x - 4.1*y - 2.23*time + .19*t.phase);
      const gust = .062 * Math.sin(.79*x - .94*time + y);
      const theta = .13*wave + .078*ripple + gust + t.bend;
      t.c0 = Math.cos(.31*theta); t.s0 = Math.sin(.31*theta);
      t.c1 = Math.cos(theta); t.s1 = Math.sin(theta);
    }
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.setTransform(scale*u,0,0,scale*u,scale*px,scale*py);
    const up = .8660254;
    ctx.globalAlpha = Math.max(.62, Math.min(1, 1.27 - u*.0016));
    for (const {color, blades} of this.batches) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (const blade of blades) {
        const t = blade.tuft;
        if (!t.visible) continue;
        const {dx,dy,h,u,v,x0,z0,x1,z1,thick,oat} = blade;
        const x = t.x + dx, y = t.y + dy;
        const a = h*(x0*t.c0 + z0*t.s0), b = h*(x1*t.c1 + z1*t.s1);
        const c = h*(z0*t.c0 - x0*t.s0), d = h*(z1*t.c1 - x1*t.s1);
        // Orthographic projection at 30 degrees elevation. Both depth and
        // vertical rise contribute to the apparent bend of a seed head.
        const mx = x + 1.5*a*u - .5*b*u, my = y + (1.5*a-.5*b)*v - (1.5*c-.5*d)*up;
        const ex = x + (a+b)*u, ey = y + (a+b)*v - (c+d)*up;
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(mx-thick*.7,my,ex,ey);
        ctx.quadraticCurveTo(mx+thick*.7,my,x,y);
        if (oat) {
          const vx = ex-mx, vy = ey-my;
          for (let k=0; k<7; k++) {
            const f = k*.056, s = k%2 ? -.072 : .072;
            const x0 = ex-vx*f, y0 = ey-vy*f;
            ctx.moveTo(x0,y0);
            ctx.quadraticCurveTo(x0+.026*vx-s*vy,y0+.026*vy+s*vx,
              x0+.106*vx-.84*s*vy,y0+.106*vy+.84*s*vx);
            ctx.lineTo(x0+.057*vx,y0+.057*vy);
          }
        }
      }
      ctx.fill();
    }
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha = 1;
    if (!this.motion?.matches && !this.frame) {
      if (now < this.activeUntil) this.schedule();
      else this.delay = setTimeout(() => this.schedule(), 32);
    }
  }
};
