(() => {
'use strict';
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
    const cell = Math.max(16.5 * this.scale, Math.sqrt(width * height / 5600));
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

  // Every cell of this landscape carries grass. Contact is evaluated on
  // the wind grid independently of the camera's blade level of detail.
  fill() {
    this.clearance=.006;
    this.cover.fill(1);
    this.count=this.planted.length;
    for(let k=0;k<this.count;k++) this.planted[k]=k;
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

// World units are projected plot widths. The screen plane is x, z/2.
// Samples stay fixed to the ground as the camera pans and zooms.
class Sward {
  constructor(){
    this.step=24;
    this.regions=[];
    this.revision=0;
  }
  // Read the same four texels as the GPU, including half-texel offsets.
  elevation(x,z) {
    const {field,w,h,step}=this;
    const i=Math.max(0,Math.min(w-1.001,(x-this.x)*step-.5));
    const j=Math.max(0,Math.min(h-1.001,(z-this.z)*step-.5));
    const p=4*((j|0)*w+(i|0)),q=p+4*w,s=i%1,t=j%1;
    return (field[p]*(1-s)+field[p+4]*s)*(1-t)+(field[q]*(1-s)+field[q+4]*s)*t;
  }
  // Project onto the surface at pointer-down. Later dabs in a stroke
  // shouldn't slide downhill as earlier dabs raise the ground.
  brushSurface(){
    // Only height participates in picking. Reuse this array on the next
    // stroke instead of copying four channels for every pointer down.
    const {x,z,w,h,step,field}=this;
    const samples=this.snapshot??=new Float32Array(w*h);
    const {x0,x1,z0,z1}=this.bounds;
    for(let j=(z0-z)*step;j<(z1-z)*step;j++){
      for(let i=j*w+(x0-x)*step,end=j*w+(x1-x)*step;i<end;i++)samples[i]=field[i*4];
    }
    const height=(u,v)=>{
      const i=Math.max(0,Math.min(w-1.001,(u-x)*step-.5));
      const j=Math.max(0,Math.min(h-1.001,(v-z)*step-.5));
      const p=(j|0)*w+(i|0),q=p+w,s=i%1,t=j%1;
      return (samples[p]*(1-s)+samples[p+1]*s)*(1-t)+(samples[q]*(1-s)+samples[q+1]*s)*t;
    };
    return (x,y)=>{
      const z0=2*y+.115;
      let front=3.32;
      for(let dz=3.32;dz>=-.5;dz-=.07){
        const dist=dz-1.73205*height(x,z0+dz);
        if(dist<=0)return z0+dz+.07*(-dist)/(front-dist);
        front=dist;
      }
      return z0;
    };
  }
  // Reserve enough space for an ordinary zoom gesture. Only evaluate the
  // visible part now, then grow by strips. Panning off the reserved area
  // recentres the cache. Samples remain pinned to the same world lattice.
  fit(view){
    const {px,py,u,width,height,unit=u}=view,k=this.step;
    const x0=Math.floor(-px/u)-1,x1=Math.ceil((width-px)/u)+1;
    const z0=Math.floor(-2*py/u)-1,z1=Math.ceil(2*(height-py)/u)+3;
    let old=this.bounds;
    if(old&&old.x0<=x0&&old.x1>=x1&&old.z0<=z0&&old.z1>=z1)return [];
    const slotsX=Math.ceil(width/(.45*unit))+10;
    const slotsZ=Math.ceil(2*height/(.45*unit))+12;
    const inside=old&&x0>=this.x&&x1<=this.x+this.w/k&&z0>=this.z&&z1<=this.z+this.h/k;
    if(!inside){
      const w=Math.max(x1-x0+4,slotsX),h=Math.max(z1-z0+4,slotsZ);
      const x=Math.floor((x0+x1-w)*.5),z=Math.floor((z0+z1-h)*.5);
      if(old&&this.w===w*k&&this.h===h*k){
        // Slide the overlapping world samples in place. Ignore wrapped
        // row ends and grow only the new strips when crossing an edge.
        const delta=((z-this.z)*this.w+x-this.x)*k;
        const to=Math.max(0,-delta),from=Math.max(0,delta);
        old={x0:Math.max(old.x0,x),x1:Math.min(old.x1,x+w),
             z0:Math.max(old.z0,z),z1:Math.min(old.z1,z+h)};
        if(old.x0<old.x1&&old.z0<old.z1){
          this.base.copyWithin(to*4,from*4);
          this.field.copyWithin(to*4,from*4);
          this.coat.copyWithin(to*4,from*4);
          this.depth.copyWithin(to,from);
          this.rough.copyWithin(to,from);
        }else old=null;
      }else{
        old=null;
        const count=(this.w=w*k)*(this.h=h*k);
        this.base=new Float32Array(count*4);
        this.field=new Float32Array(count*4);
        this.coat=new Uint8Array(count*4);
        this.sculpt=new Float32Array(count);
        this.depth=new Float32Array(count);
        this.rough=new Float32Array(count);
        this.understory=new Float32Array(count);
        this.snapshot=null;this.bankDistance=null;
      }
      this.x=x;this.z=z;
      if(!old){
        this.bounds={x0:x0-1,x1:x1+1,z0:z0-1,z1:z1+1};
        return [this.bounds];
      }
    }
    const bounds=this.bounds={
      x0:x0<old.x0?Math.max(this.x,x0-1):old.x0,
      x1:x1>old.x1?Math.min(this.x+this.w/k,x1+1):old.x1,
      z0:z0<old.z0?Math.max(this.z,z0-1):old.z0,
      z1:z1>old.z1?Math.min(this.z+this.h/k,z1+1):old.z1
    };
    const bands=[];
    if(bounds.x0<old.x0)bands.push({...bounds,x1:old.x0});
    if(bounds.x1>old.x1)bands.push({...bounds,x0:old.x1});
    if(bounds.z0<old.z0)bands.push({...old,z0:bounds.z0,z1:old.z0});
    if(bounds.z1>old.z1)bands.push({...old,z0:old.z1,z1:bounds.z1});
    return bands;
  }
  grow({x0,x1,z0,z1}){
    const {step:k,w:nx,base:a}=this;
    const left=(x0-this.x)*k,right=(x1-this.x)*k;
    const first=(z0-this.z)*k,last=(z1-this.z)*k;
    const sin=waveSin,cos=x=>waveSin(x+Math.PI*.5),{tanh}=Math;
    for(let j=first;j<last;j++){
      const z=(j+.5)/k+this.z;
      const turn=sin(1.18*z+.8),rift=cos(2.79*z+.72),sag=sin(5.11*z-2.);
      const bow=sin(.67*z+.3);
      for(let i=left,p=(j*nx+left)*4;i<right;i++,p+=4){
        const x=(i+.5)/k+this.x;
        // Broad folds in the land, with independently oriented patches of
        // different growth and lean so every ridge isn't a copy of the next.
        const drift=sin(.83*x-.47*z+.76*bow);
        const a0=sin(1.63*x+2.21*z+.83*turn+.43*rift+.83*drift+1.2);
        const a1=cos(2.39*x-1.07*z+1.24*turn+.46*a0+.61*drift);
        const a2=sin(.78*x+1.39*z+.51*rift+1.43-.73*drift);
        const patch=sin(1.13*x-.61*z+1.12*turn+.54*a1);
        const tuft=sin(8.35*x-3.1*z+1.36*rift+.88*a0);
        const ripple=sin(4.5*x+5.31*z+.8*a1+1.2*sag+.8*bow+.55*patch);
        const swell=.44*a0+.28*a1+.28*a2;
        // Broad lee slopes catch cool skylight. Smaller tufts share
        // length, hue and prevailing lean, like the hay in Gespa.
        const hill=.095+.063*a2+.143*swell+.014*ripple;
        const curl=sin(4.55*x-6.34*z+1.2*turn+.83*patch);
        const lock=.47*sin(9.77*x+5.13*z+sin(12.15*z)+curl)
                 +.33*sin(13.5*z+cos(15.12*x)+.6)+.20*curl;
        a[p]=hill;
        a[p+1]=.485+.079*lock+.044*swell+.023*ripple+.026*patch;
        a[p+2]=.54+.065*a1+.053*a2-.073*tanh(.23*(x+z))+.028*ripple+.027*patch;
        a[p+3]=.50+.315*lock+.081*curl+.061*tuft+.053*patch;
      }
    }
    // Broad, sloping ridges with soft shoulders. Pin them to the world
    // so the profile of each hill stays put when the camera moves.
    const ridges=[
      [-3.75,-2.9,3.9,2.74,-.41,.43],[-1.18,-3.64,2.61,1.83,.18,.32],
      [1.48,-2.36,2.28,1.53,-.43,.245],[4.05,-1.2,2.95,2.08,.37,.35],
      [-3.5,-.38,2.13,1.49,.22,.185],[-3.32,2.8,2.72,1.83,-.48,.37],
      [.2,4.02,3.6,2.08,.41,.32],[3.5,2.48,2.65,2.1,-.39,.4]
    ];
    for(const [cx,cz,rx,rz,tilt,lift] of ridges){
      const lo=Math.max(left,Math.floor((cx-rx-this.x)*k)),hi=Math.min(right,(cx+rx-this.x)*k);
      for(let i=lo;i<hi;i++){
        const dx=(i+.5)/k+this.x-cx,mid=cz+dx*tilt-this.z,side=1-(dx/rx)**2;
        const front=Math.min(last,(mid+rz)*k);
        for(let j=Math.max(first,Math.floor((mid-rz)*k));j<front;j++){
          const t=side-(((j+.5)/k-mid)/rz)**2;
          if(t>0)a[(j*nx+i)*4]+=lift*t*t*t;
        }
      }
    }
  }
  apply(view){
    if(view===this.view)return false;
    this.view=view;
    const bands=this.fit(view);
    const same=this.hills===view.hills&&this.patches===view.patches;
    if(!bands.length&&same)return false;
    for(const band of bands)this.grow(band);
    let regions=bands;
    const verge=!!(view.patches.ink?.material||view.patches.ink?.walls.length);
    if(!same){
      const local=(!this.verge||verge)&&!bands.length&&this.hills===view.hills&&view.prior===this.patches&&view.dirt;
      regions=[local||this.bounds];
    }
    this.verge=verge;
    this.patches=view.patches;
    this.hills=view.hills;
    this.revision++;
    this.regions=[];
    for(const area of regions)this.grade(area);
    return true;
  }
  // Limit the slope at a cut into a high hill. The ground must descend
  // gradually to a pool or lane even where two dabs meet at a tight bend.
  banks(left,right,back,front){
    const {w,step:k,coat,bounds}=this;
    const dist=this.bankDistance??=new Uint8Array(this.w*this.h);
    const pad=Math.ceil(1.44*k);
    const x0=Math.max((bounds.x0-this.x)*k,left-pad),x1=Math.min((bounds.x1-this.x)*k-1,right+pad);
    const z0=Math.max((bounds.z0-this.z)*k,back-pad),z1=Math.min((bounds.z1-this.z)*k-1,front+pad);
    // Orthogonal and diagonal costs approximate Euclidean distance in
    // units of one sixth of a ground sample. Only the nearby band matters.
    for(let j=z0;j<=z1;j++)for(let i=x0,p=j*w+i;i<=x1;i++,p++){
      const b=p*4;
      let d=(coat[b]>111||coat[b+1]>111||coat[b+2]>111||coat[b+3]>126)?0:255;
      if(i>x0)d=Math.min(d,dist[p-1]+6);
      if(j>z0){
        d=Math.min(d,dist[p-w]+6);
        if(i>x0)d=Math.min(d,dist[p-w-1]+8);
        if(i<x1)d=Math.min(d,dist[p-w+1]+8);
      }
      dist[p]=d;
    }
    for(let j=z1;j>=z0;j--)for(let i=x1,p=j*w+i;i>=x0;i--,p--){
      let d=dist[p];
      if(i<x1)d=Math.min(d,dist[p+1]+6);
      if(j<z1){
        d=Math.min(d,dist[p+w]+6);
        if(i>x0)d=Math.min(d,dist[p+w-1]+8);
        if(i<x1)d=Math.min(d,dist[p+w+1]+8);
      }
      dist[p]=d;
    }
    return dist;
  }
  grade(area){
    const {base,field,depth,rough,understory,sculpt,coat,w,h,step,patches,bounds}=this;
    const ink=patches.ink;
    const verge=ink?.material||ink?.walls.length;
    // Foreground blades can otherwise project all the way across a track.
    // Include the strip they occupy whenever the track behind them changes.
    if(verge)area={x0:area.x0-1.33,x1:area.x1+1.33,z0:area.z0-1.33,z1:area.z1+1.9};
    let left=Math.max((bounds.x0-this.x)*step,Math.floor((area.x0-this.x)*step));
    let right=Math.min((bounds.x1-this.x)*step-1,Math.ceil((area.x1-this.x)*step)-1);
    let back=Math.max((bounds.z0-this.z)*step,Math.floor((area.z0-this.z)*step));
    let front=Math.min((bounds.z1-this.z)*step-1,Math.ceil((area.z1-this.z)*step)-1);
    if(left>right||back>front)return;
    for(let j=back;j<=front;j++){
      const i=j*w+left,end=j*w+right+1;
      depth.fill(1,i,end);rough.fill(0,i,end);understory.fill(1,i,end);
      sculpt.fill(0,i,end);coat.fill(0,i*4,end*4);
    }
    // Trim blades in occupied areas, and let the surrounding vegetation
    // grow gradually back to full length. No diamond-shaped cutouts.
    for(const {id,x,y,flip,weight,links,shore} of patches.within(area)){
      const cx=(x-this.x)*step-.5,cy=(2*y-this.z)*step-.5;
      let r=1.04,calm=.20;
      if(id==='grass'){r=weight?.42:.82;}
      if(id==='wall'){r=1.0;calm=.176;}
      if(id==='house'){r=1.14;calm=.625;}
      if(id==='tree'){r=.76;}
      if(id==='pond'){r=1.42;calm=.75;}
      if(id==='path'||id==='trail'){r=.86;calm=id==='trail'?.165:.197;}
      if(id==='rock'){r=.74;calm=.30;}
      const span=Math.ceil((r+(id==='wall'?.55:links?.36:0))*step);
      const x0=Math.max(left,Math.floor(cx-span)),x1=Math.min(right,Math.ceil(cx+span));
      const y0=Math.max(back,Math.floor(cy-span)),y1=Math.min(front,Math.ceil(cy+span));
      if(x0>x1||y0>y1)continue;
      for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
        const k=j*w+i,dx=(i-cx)/step,dz=(j-cy)/step;
        let d=Math.sqrt(dx*dx+dz*dz);
        if(id==='tree'){
          // Root competition leaves shorter, less uniform grass beside
          // a trunk without levelling the hillside it grows out of.
          const t=Math.max(0,Math.min(1,(d-.13)/(r-.13)));
          const height=.195+.118*base[4*k+3];
          understory[k]=Math.min(understory[k],height+(1-height)*t*t*(3-2*t));
        }else if(id==='grass'){
          const fall=Math.max(0,1-d*d/(r*r));
          rough[k]=weight?Math.min(1.78,rough[k]+weight*fall*fall):Math.max(rough[k],fall*fall);
        }else{
          // Grade the trail along its centreline through to the next
          // plot, including bends. A ridge can't rise between two dabs.
          if(links){
            const a=(dx+dz)*.707107,b=(dx-dz)*.707107;
            if(links&10)d=Math.min(d,Math.hypot(b,a-Math.max(links&8?-.354:0,Math.min(links&2?.354:0,a))));
            if(links&5)d=Math.min(d,Math.hypot(a,b-Math.max(links&4?-.354:0,Math.min(links&1?.354:0,b))));
          }
          if(id==='wall'){
            // Keep a small strip on the near side of the masonry grazed.
            const near=dz>0?.81:1;
            d=Math.hypot(Math.max(0,Math.abs(dx+(flip?-dz:dz))*.707-.35),Math.abs(dx+(flip?dz:-dz))*.707)*near;
          }
          if(id==='house')d=Math.abs(dx)+Math.abs(dz);
          if(shore){
            // A low fringe at the bank, with no submerged roots. Also
            // applies to a painted hill that passes under an existing pond.
            const edge=shore(flip?-dx:dx,dz);
            const f=Math.min(1,Math.max(0,(edge+.012)/.19));
            understory[k]=Math.min(understory[k],f*f*(3-2*f));
            d=Math.min(d,calm+Math.max(0,edge)*1.32);
          }
          const t=Math.min(1,Math.max(0,(d-calm)/(r-calm)));
          depth[k]=Math.min(depth[k],t*t*(3-2*t));
        }
      }
    }
    if(ink?.blocks.size)ink.fill(this,left,right,back,front);
    if(ink?.walls.length)ink.wallsAt(this,left,right,back,front);
    const banks=verge?this.banks(left,right,back,front):null;
    const roll=this.hills===false ? .08 : 1;
    for(let j=back;j<=front;j++)for(let k=j*w+left;k<=j*w+right;k++){
      const b=4*k,d=depth[k],g=rough[k],rise=sculpt[k];
      // Grade just the built footprints. Leave the undulating surface
      // uninterrupted under a tree, even where a grove meets a slope.
      field[b]=(roll*(base[b]+.103*g)+1.04*rise)*d*(.84+.16*d);
      if(banks&&banks[k]<step*8.34){
        const gap=banks[k]/(6*step),limit=.022+gap*(.738+.39*gap);
        field[b]=Math.min(field[b],limit);
      }
      field[b+1]=understory[k]*(base[b+1]*(.285+.715*d*d)+(.153*g+.13*rise)*(.11+.89*d));
      field[b+3]=base[b+3]+.08*g+.057*rise;
    }
    if(verge){
      for(let i=left;i<=right;i++){
        let path=-Infinity,wall=-Infinity;
        for(let j=Math.max((bounds.z0-this.z)*step,back-Math.ceil(step*1.85));j<=front;j++){
          const b=4*(j*w+i);
          if(coat[b]>142||coat[b+1]>117||coat[b+2]>117)path=j;
          if(coat[b+3]>121)wall=j;
          if(j<back)continue;
          const dist=Math.min((j-path)/step,(j-wall)/step+.50);
          // Golden grass grows right up to the water. Its roots stay on
          // the bank while individual tips lean out over the reflection.
          const wet=coat[b],fringe=wet>24&&wet<151?
            Math.min(1,(wet-24)/49,(151-wet)/33):0;
          if(fringe){
            field[b+1]+=fringe*(.075+.067*base[b+3]);
            field[b+3]+=.225*fringe;
          }
          if(dist>1.85)continue;
          const limit=.037+dist*(.51+.10*dist)+.113*fringe;
          const height=field[b]+field[b+1];
          if(height>limit){
            const f=limit/height;
            field[b]*=f;field[b+1]*=f;
          }
        }
      }
    }
    // Surface normals need one extra row of neighbouring samples.
    left=Math.max(0,left-1);right=Math.min(w-1,right+1);
    back=Math.max(0,back-1);front=Math.min(h-1,front+1);
    this.regions.push({x:left,y:back,w:right-left+1,h:front-back+1});
    for(let j=back;j<=front;j++)for(let i=left,k=(j*w+left)*4;i<=right;i++,k+=4){
      const a=(field[k+(i===w-1?0:4)]-field[k-(i===0?0:4)])*.5*step;
      const b=(field[k+(j===h-1?0:4*w)]-field[k-(j===0?0:4*w)])*.5*step;
      const normal=(.81*a+.59*b)/Math.sqrt(1+a*a+b*b);
      field[k+2]=Math.max(.09,Math.min(.94,base[k+2]+.52*normal+.038*rough[k>>2]-.069*(1-depth[k>>2])-.00245*coat[k+3]));
    }
    return true;
  }
}

const turfCommon=`#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D surface;
uniform highp sampler2D shade;
uniform highp sampler2D air;
uniform vec4 camera;     // projection of origin and screen span, in world units
uniform vec4 terrain;
uniform vec4 solar;
uniform vec4 roadBox;
uniform vec4 shadowBox;
float shadowAt(vec2 p){return textureLod(shade,(p-shadowBox.xy)/shadowBox.zw,0.).a;}
const float up=.8660254;
vec4 sampleGround(vec2 xz){return texture(surface,(xz-terrain.xy)/terrain.zw);}
vec2 project(vec2 p,float h){return vec2(p.x,p.y*.5-h*up);}
vec2 screen(vec2 q){return (q+camera.xy)/camera.zw;}
vec2 lightUV(vec2 p,float h){return (p+vec2(.76,.62)*h-solar.xy)/solar.zw;}
`;
const turfVertex=turfCommon+`
out vec2 st;
void main(){
  st=vec2(gl_VertexID%2,gl_VertexID/2);
  gl_Position=vec4(st*vec2(2.,-2.)+vec2(-1.,1.),.98,1.);
}`;
const turfPixel=turfCommon+`
in vec2 st;
out vec4 color;
void main(){
  vec2 q=st*camera.zw-camera.xy;
  vec2 xz=vec2(q.x,2.*q.y);
  vec4 s=sampleGround(xz);
  s=sampleGround(xz+vec2(0.,1.732*s.x));
  float light=clamp(s.b+.12*texture(air,st).x,0.,1.);
  vec3 moss=mix(vec3(.085,.134,.05),vec3(.39,.465,.128),light);
  color=vec4(moss*(1.-.77*shadowAt(q)),1.);
}`;

// Each ribbon has a fixed root and arc length. The tip bends much farther
// than the base. Use exactly the same arc for sunlight and the camera.
const bladeBody=`
uniform highp sampler2D contacts;
uniform vec4 sow;
uniform float stride;
uniform float density;
uniform float bladeScale;
uniform float segmentStep;
#ifdef FROM_SUN
out vec2 blocker;
#else
uniform highp sampler2D canopy;
out vec3 color;
out vec2 local;
flat out float ear;
flat out float grainShape;
#endif
uvec3 hash3(uvec3 v){
  v=v*1664525u+1013904223u;
  v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
  v^=v>>16u;
  v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
  return v;
}
void main(){
  // The meadow is divided into permanent 1/8-plot squares. The first
  // roots in every square survive at every distance. Changing detail
  // only changes the number (and width) of *additional* stems.
  int n=gl_InstanceID*int(stride), cols=int(sow.z);
  int count=int(ceil(density)), tile=n/count, root=n-tile*count;
  ivec2 cell=ivec2(tile%cols,-(tile/cols))+ivec2(sow.xy);
  uvec3 bits=hash3(uvec3(cell,root+39));
  vec3 abc=vec3(bits&65535u)/65536.;
  vec3 rnd=vec3(bits>>16u)/65536.;
  // A low discrepancy sequence within each square, with a random
  // rotation and jitter. No rows appear when only a few roots remain.
  vec2 rotation=fract(vec2(dot(vec2(cell),vec2(.353716,.618034)),
                           dot(vec2(cell),vec2(.754878,.414214))));
  vec2 posInCell=fract(rotation+float(root)*vec2(.754878,.569840)+.36*abc.xy);
  vec2 p=(vec2(cell)+posInCell)*sow.w;
  float sprout=clamp(density-float(root),0.,1.);
  vec4 s=sampleGround(p);
  // Packed earth is bare at the centre. Only short, irregular stems
  // survive on the shoulder, with longer blades just outside the track.
  vec2 soil=project(p,0.);
  float wear=textureLod(contacts,(soil-roadBox.xy)/roadBox.zw,0.).a;
  float fringe=smoothstep(.01,.94,wear);
  float under=shadowAt(soil);
  s.g*=(1.-fringe)*(1.+.32*under*abc.z);
  s.r*=1.-smoothstep(0.,.62,wear);
  s.b-=.07*fringe;
  float side=float(gl_VertexID%2)*2.-1.;
#ifdef FROM_SUN
  float t=float(gl_VertexID/2)*.5;
  float ear=float(abc.z<.00173 && s.g>.305);
#else
  float t=float(gl_VertexID/2)*segmentStep;
  ear=float(abc.z<.00173 && s.g>.305);
  grainShape=rnd.z;
  local=vec2(side,t);
#endif
  float r=rnd.x;
  float len=s.g*mix(.61+.55*rnd.y,1.31+.31*rnd.y,ear);
  if(len<.003){
    gl_Position=vec4(2.,2.,0.,1.);
    return;
  }
  vec2 center=project(p,s.r+.47*len);
#ifndef FROM_SUN
  vec2 base=project(p,s.r)+camera.xy;
  if(base.y+.5*len<-.02 || base.y-len>camera.w+.02 || base.x<-.02-len || base.x>camera.z+.02+len){
    gl_Position=vec4(2.,2.,0.,1.);
    return;
  }
#endif
  vec2 flow=texture(air,screen(center)).rg;
  float flex=1.22+.39*r+.585*(len-.37);
  float away=.231*sin(p.y*7.1-p.x*5.52+5.*(s.a-.5));
  vec2 curl=vec2(.12+.765*(s.a-.5),away)+
            (rnd.zy-.5)*vec2(.635,.74)+flow*flex;
  float force=max(.0001,length(curl));
  vec2 dir=curl/force;
  float bend=(1.-exp(-1.02*force))*(2.71-.77*ear);
  float start=min(.087*bend+.127*max(force-.7,0.),1.54-bend*.5);
  float halfArc=max(.0001,t*.5*bend);
  float a=start+halfArc;
  float chord=len*t*sin(halfArc)/halfArc;
  vec2 ground=p+dir*(chord*sin(a));
  float h=s.r+chord*cos(a);
  vec2 horizontal=dir*sin(a+halfArc);
  float vertical=cos(a+halfArc);
  // Fine and broad leaves grow side by side, including on the same tuft.
  float width=smoothstep(.003,.038,len)*bladeScale*(.57+.855*abc.z)*(1.49-.49*smoothstep(.145,.36,s.g))*sprout;
#ifdef FROM_SUN
  vec2 tangent=horizontal+vec2(.76,.62)*vertical;
  vec2 across=normalize(vec2(-tangent.y,tangent.x)+vec2(.00001));
  vec2 pos=lightUV(ground+across*(side*width*(1.-t*t)*1.41),h);
  gl_Position=vec4(pos*2.-1.,0.,1.);
  blocker=vec2(1.-.58*t*t,clamp((h+.32)*.54,0.,1.));
#else
  vec2 tangent=project(horizontal,vertical);
  vec2 normal=normalize(vec2(-tangent.y,tangent.x)+vec2(.00001));
  float twist=r*9.+t*(3.9+3.*rnd.z)+.35*bend;
  float fold=.72+.28*cos(twist);
  width*=fold*(1.-t*(.185+.815*t));
  if(ear>.5)width=sprout*(.035+r*.022);
  vec2 pos=screen(project(ground,h)+normal*(.5*side*width));
  float distanceToEye=((ground.y*.5+camera.y-camera.w*.5)*1.732+.5*h)/(camera.w+1.8);
  gl_Position=vec4(pos*vec2(2.,-2.)+vec2(-1.,1.),-distanceToEye,1.);
  vec2 mask=textureLod(canopy,lightUV(ground,h),2.14).rg;
  float sheltered=mask.r*smoothstep(.012,.219,mask.g/.54-.32-h);
  float sheen=max(0.,cos(twist-.62)*(.60-.4*horizontal.x));
  float hue=(s.a-.5)+.22*(rnd.z-.5);
  float sun=clamp(s.b*.83+.54*hue+(r-.5)*.157-.15*horizontal.x+
                  .126*flow.x+.118*sin(p.x*7.20+p.y*8.46+3.*hue+1.5)
                  +.181-.32*sheltered,0.,1.);
  float warm=smoothstep(.33,.94,sun);
  vec3 bottom=mix(vec3(.103,.144,.055),vec3(.325,.368,.105),sun);
  vec3 middle=mix(vec3(.195,.315,.075),vec3(.716,.796,.226),sun);
  vec3 top=mix(vec3(.36,.497,.149),vec3(.998,.958,.596),sun);
  color=mix(bottom,middle,smoothstep(.0,.67,t));
  color=mix(color,top,smoothstep(.51,1.03,t));
  color+=vec3(.146,.041,.024)*hue*(.65+t);
  color+=(r-.51)*vec3(.088,.063,.031);
  color*=.94+.105*warm+.084*side*cos(twist);
  color+=vec3(.009,.033,.060)*(1.-sun);
  color+=vec3(.117,.127,.115)*(t*sheen*sheen)*(.67+.54*sun);
  if(ear>.5){
    vec3 grain=mix(vec3(.546,.427,.168),vec3(1.,.930,.653),.18+.65*sun+r*.20);
    color=mix(color+vec3(.17,.12,.03),grain,smoothstep(.41,.79,t));
  }
  // The shadow atlas is drawn on the flat ground plane. Follow the
  // light from the bent tip back to this plane, even on steep banks.
  vec2 receiver=ground+vec2(.76,.62)*max(0.,h-s.r);
  float castShade=mix(under,shadowAt(project(receiver,0.)),t*.78);
  color*=1.-vec3(.78,.732,.66)*castShade*(1.-.19*t);
#endif
}`;
const lightFragment = `#version 300 es
precision highp float;
in vec2 blocker;
out vec4 pixel;
void main() { pixel = vec4(blocker, 0., 1.); }`;

const grassFragment = `#version 300 es
precision highp float;
in vec3 color;
in vec2 local;
flat in float ear;
flat in float grainShape;
out vec4 pixel;
void main() {
  vec3 c = color;
  float x = abs(local.x);
  if (ear > .5) {
    // A tapered stem, alternating spikelets and an awn on each grain.
    float reach = .089 - .046 * smoothstep(.74,1.,local.y);
    float w = smoothstep(.59,.70 + .08 * grainShape,local.y) * (1. - smoothstep(.86,1.,local.y));
    float slope = .052 + .025 * grainShape;
    float u = (local.y - slope * x) * (22. + 8. * grainShape) + step(0., local.x) * .5;
    float variation = .5 + .5 * sin(floor(u) * 13.2 + 37. * grainShape);
    float q = x / max(.001,w * (.73 + .26 * variation));
    float d = abs(fract(u) - .47);
    float grain = max(.049, .26 * sin(3.14159 * q));
    if (x > reach && (q > 1.22 || d > grain)) discard;
    c += vec3(.111,.087,.059) * (.83 * variation + .52 * min(q, 1.) - d);
    c = min(c, vec3(1.,.939,.723));
  } else {
    c *= 1.03 - .077 * x + .036 * (1. - smoothstep(.0,.21,x));
  }
  pixel = vec4(c, 1.);
}`;

class PastureGL {
  constructor(gl){
    this.gl=gl;
    this.sward=new Sward();
    // Queue the entire shader set before asking the driver for any
    // results. Linking can overlap downloads, decoding and terrain setup.
    const programs=[];
    const link=(vs,fs,uniforms=[])=>{
      const p=gl.createProgram(),shaders=[];
      for(const [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const shader=gl.createShader(kind);
        gl.shaderSource(shader,source);
        gl.compileShader(shader);
        gl.attachShader(p,shader);shaders.push(shader);
      }
      gl.linkProgram(p);
      const u={p};
      programs.push({p,u,shaders,uniforms});
      return u;
    };
    this.finishPrograms=()=>{
     for(const {p,u,shaders,uniforms} of programs){
      if(!gl.getProgramParameter(p,gl.LINK_STATUS)){
        const detail=shaders.map(s=>gl.getShaderInfoLog(s)).join(' ');
        throw Error(detail+' '+gl.getProgramInfoLog(p));
      }
      for(const shader of shaders)gl.deleteShader(shader);
      gl.useProgram(p);
      for(const [i,name] of ['surface','air','canopy','contacts','image','shade','profile','maple','mapleMask','paintMap'].entries()){
        const loc=gl.getUniformLocation(p,name);
        if(loc!==null)gl.uniform1i(loc,i);
      }
      for(const name of ['camera','terrain','solar','sow','stride','density','bladeScale','segmentStep','roadBox','shadowBox',...uniforms])u[name]=gl.getUniformLocation(p,name);
     }
     this.finishPrograms=null;
    };
    this.sun=link(turfCommon+'#define FROM_SUN\n'+bladeBody,lightFragment);
    this.plants=link(turfCommon+bladeBody,grassFragment);
    this.soil=link(turfVertex,turfPixel);
    this.village=new window.MeadowVillage(gl,link);
    gl.bindVertexArray(gl.createVertexArray());
    this.target=gl.createFramebuffer();
    for(const i of [0,1,2,9]){
      const t=gl.createTexture();
      gl.activeTexture(gl.TEXTURE0+i);
      gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,i===2?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      if(i===2)this.shadows=t;
    }
    gl.clearColor(0,0,0,0);
    this.lightTime=-1000;
  }

  ground(view){
    const {unit=view.u,width,height}=view;
    const w=width/(unit*.45)+12,h=2*height/(unit*.45)+14;
    // Only the viewport or fit scale can change the terrain sample rate.
    // Wheel, pinch and pan all use the same height samples.
    const detail=Math.max(1,Math.min(19,Math.floor(3940/Math.max(w,h)),Math.floor(Math.sqrt(456000/(w*h)))));
    if(this.sward.step!==detail){
      this.sward=new Sward();
      this.sward.step=detail;
    }
    this.sward.apply(view);
    return this.sward;
  }
  render(view,wind,now){
    const gl=this.gl;
    this.finishPrograms?.();
    this.village.prepare(view);
    const {u,width,height,px,py}=view;
    const m=this.ground(view);
    const update=this.uploaded!==m || this.revision!==m.revision;
    if(update){
      gl.activeTexture(gl.TEXTURE0);
      const fresh=this.allocated!==m.field;
      if(fresh){
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,m.w,m.h,0,gl.RGBA,gl.FLOAT,null);
        this.allocated=m.field;
      }
      // Layout can advance while the page is hidden. A partial upload is
      // valid only against the immediately preceding copy on this GPU.
      let regions=m.regions;
      if(fresh||this.uploaded!==m||this.revision+1!==m.revision||m.x!==this.originX||m.z!==this.originZ){
        const {x0,x1,z0,z1}=m.bounds,k=m.step;
        regions=[{x:(x0-m.x)*k,y:(z0-m.z)*k,w:(x1-x0)*k,h:(z1-z0)*k}];
      }
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH,m.w);
      for(const {x,y,w,h} of regions){
        gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,w,h,gl.RGBA,gl.FLOAT,m.field,4*(y*m.w+x));
      }
      gl.activeTexture(gl.TEXTURE0+9);
      if(fresh)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,m.w,m.h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      const painted=!!(view.ink.material||view.ink.walls.length);
      if(painted||this.painted){
        for(const {x,y,w,h} of regions){
          gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,m.coat,4*(y*m.w+x));
        }
      }
      this.painted=painted;
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0);
      this.uploaded=m;this.revision=m.revision;
      this.originX=m.x;this.originZ=m.z;
    }
    gl.activeTexture(gl.TEXTURE1);
    if(wind!==this.wind){
      this.wind=wind;
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RG16F,wind.cols,wind.rows,0,gl.RG,gl.FLOAT,wind.data);
    }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,wind.cols,wind.rows,gl.RG,gl.FLOAT,wind.data);

    const w=width/u,h=height/u,x=px/u,y=py/u;
    // Fade detail continuously with distance. Compute density using the
    // unrounded extent so crossing a grid boundary never shifts the field.
    const stride=.125, budget=width<900?119000:134000;
    const segments=u<62?2:u<205?3:4;
    const density=Math.min(46,Math.max(.16,budget*stride*stride/((w+1.84)*(2*h+3.64))));
    const left=Math.floor((-x-.92)/stride),back=Math.floor((-2*y-1.12)/stride);
    const front=Math.ceil((2*(h-y)+2.65)/stride);
    const cols=Math.ceil((w-x+.92)/stride)-left;
    const total=cols*(front-back+1)*Math.ceil(density);
    // A fixed, quantized shadow atlas avoids allocating and mipmapping a
    // new target for each wheel event. Its texels follow the land.
    const spanX=w+2.24,spanZ=h*2+4.14;
    const sw=width<700?768:1216,sh=width<700?1280:1408;
    const step=Math.min(135,sw/spanX,sh/spanZ);
    const a=Math.floor((-x-1.)*step/8)*8,b=Math.floor((-2*y-1.34)*step/8)*8;
    const use=(pg,skip)=>{
      gl.useProgram(pg.p);
      gl.uniform4f(pg.camera,x,y,w,h);
      gl.uniform4f(pg.terrain,m.x,m.z,m.w/m.step,m.h/m.step);
      gl.uniform4f(pg.roadBox,...view.roads.box);
      gl.uniform4f(pg.shadowBox,...view.shadows.box);
      if(!skip)return;
      gl.uniform4f(pg.solar,a/step,b/step,sw/step,sh/step);
      gl.uniform4f(pg.sow,left,front,cols,stride);
      gl.uniform1f(pg.stride,skip);
      gl.uniform1f(pg.density,density);
      gl.uniform1f(pg.bladeScale,Math.min(.065,.01275*Math.pow(14/density,.67)));
      if(skip===1)gl.uniform1f(pg.segmentStep,1/segments);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,skip===1?2*(segments+1):6,Math.ceil(total/skip));
    };
    gl.activeTexture(gl.TEXTURE2);
    if((update&&(!view.dirt||wind.reduced))||this.a!==a||this.b!==b||this.step!==step||now-this.lightTime>=75){
      this.a=a;this.b=b;this.step=step;this.lightTime=now;
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.target);
      if(sw!==this.sw||sh!==this.sh){
        this.sw=sw;this.sh=sh;
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,sw,sh,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.shadows,0);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Canopy buffer unavailable');
      }
      gl.viewport(0,0,sw,sh);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);gl.blendEquation(gl.MAX);
      gl.clear(gl.COLOR_BUFFER_BIT);
      use(this.sun,4);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.viewport(0,0,gl.canvas.width,gl.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    use(this.soil,0);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    gl.enable(gl.DEPTH_TEST);
    use(this.plants,1);
    this.village.draw(view,wind.clock,m);
  }
}

'use strict';

// Canvas-only renderer. Reuse Gespa's antialiased blade rasterizer with a
// world-space seed lattice so a newly exposed strip is already planted.
class Pasture2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', {alpha: false});
    this.pixelBudget = 640000;
    this.slowFrames = 0;
    // A fixed palette replaces thousands of Canvas gradient fills per frame.
    const mix = (a, b, t) => a + (b - a) * t;
    this.colors = new Uint32Array(64 * 64 + 3);
    this.colors.set([0xff57a5c1, 0xff83d6f3, 0xff60aacf], 4096); // Seed stem and grains, RGBA bytes.
    for (let i = 0; i < 64; ++i) {
      const sun = i / 63;
      for (let j = 0; j < 64; ++j) {
        const t = j / 63;
        const ramp = (root, leaf, tip) => Math.round(t < .6 ? mix(root, leaf, t / .6) : mix(leaf, tip, (t - .6) / .4));
        const r = ramp(mix(30, 93, sun), mix(54, 183, sun), mix(92, 255, sun));
        const g = ramp(mix(41, 105, sun), mix(85, 203, sun), mix(127, 244, sun));
        const b = ramp(mix(12, 29, sun), mix(19, 58, sun), mix(38, 152, sun));
        this.colors[i * 64 + j] = 0xff000000 | b << 16 | g << 8 | r;
      }
    }
  }

  // Blend only the two antialiased edge pixels. Interior runs are opaque.
  edge(i, color, coverage) {
    const dst = this.pixels32[i], a = (coverage * 255 + .5) | 0;
    const rb = (((color & 0xff00ff) * a + (dst & 0xff00ff) * (256 - a)) >>> 8) & 0xff00ff;
    const ga = ((((color >>> 8) & 0xff00ff) * a + ((dst >>> 8) & 0xff00ff) * (256 - a))) & 0xff00ff00;
    this.pixels32[i] = rb | ga;
  }

  // Draw a tapered projected ribbon in short spans along its dominant axis.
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

  ground(view) {
    // Share the hills, sunlight, occupied footprints and planted tufts
    // with the GPU renderer. Cap sampling density on distant views.
    const k=view.unit||view.u;
    const step=Math.min(16,Math.max(1,Math.floor(Math.sqrt(270000 / ((view.width/(k*.45)+12)*(2*view.height/(k*.45)+14))))));
    if (this.land?.step !== step) {
      this.land = new Sward();
      this.land.step = step;
    }
    this.land.apply(view);
    return this.land;
  }
  plant(view) {
    const {W, H} = this;
    const px = view.px * W / view.width, py = view.py * H / view.height;
    const U = view.u * W / view.width;
    const land=this.ground(view),step=land.step;
    const {field, w, h} = land;
    const sample = (x,z) => Math.max(0, Math.min(w-1, Math.floor((x-land.x)*step))) +
      w*Math.max(0, Math.min(h-1, Math.floor((z-land.z)*step)));

    // At distant zoom levels thin the lattice and widen each seed's
    // jitter to keep the remaining blades from falling into rows.
    const lod = Math.max(0, Math.ceil(2 * Math.log2(72 / U)));
    const stepX = 2 ** Math.floor(lod / 2), stepZ = 2 ** Math.ceil(lod / 2);
    const pitch = U / 17, pad = Math.max(44, U * 1.23);
    const left = Math.floor((-pad - px) / pitch / stepX) * stepX;
    const right = (W + pad - px) / pitch;
    const top = Math.floor(2 * (-pad - py) / pitch / stepZ) * stepZ;
    const bottom = 2 * (H + pad - py) / pitch;
    const count = Math.ceil((right-left)/stepX) * Math.ceil((bottom-top)/stepZ);
    if (!this.roots || this.roots.length < count * 8) this.roots = new Float32Array(count * 9);
    const roots = this.roots;
    let k = 0;
    const size = Math.max(64, U);
    for (let j = top; j < bottom; j += stepZ) {
      for (let i = left; i < right; i += stepX) {
        let seed = Math.imul(i, 0x51e376c5) ^ Math.imul(j, 0x6f3d91c7);
        seed = Math.imul(seed ^ seed >>> 16, 0x7feb352d);
        seed = Math.imul(seed ^ seed >>> 15, 0x846ca68b);
        const h = (seed ^ seed >>> 16) >>> 0;
        const x = (i + stepX * ((h & 255) / 166 - .27)) / 17;
        const z = (j + stepZ * (((h >>> 8) & 255) / 166 - .27)) / 17;
        const variation = (h >>> 16 & 255) / 255, scatter = (h >>> 24) / 255;
        const q = sample(x,z), m = q*4;
        const growth = field[m+1], light = field[m+2], hue = field[m+3] - .5;
        const ear = (h & 8191) < 32 && growth > .30;
        roots[k++] = px + x * U;
        roots[k++] = py + (.5*z - .866*field[m]) * U;
        roots[k++] = size * growth * (ear ? 1.48 : .61 + .55*variation);
        roots[k++] = ear ? -1 : Math.max(.88, .0108 * U) * (.7 + .6*scatter);
        roots[k++] = .58 * (scatter - .5) + .76 * hue + .12;
        roots[k++] = .62 * (((h >>> 4) & 255) / 255 - .5) + .23*waveSin(z*7.1-x*5.52+5*hue);
        roots[k++] = light*.86 + .1 + .25*(variation-.5) + .18*(scatter-.5) + .5*hue + .118*waveSin(x*7.2+z*8.46+3*hue+1.5);
        roots[k++] = (1.26 + variation*.39) * (.48 + .52*land.depth[q]);
      }
    }
    this.end = k;

    // Low grass beneath the moving leaves. Smooth lighting stays aligned
    // with each fold, including when the wind exposes the roots.
    const turf = this.turf, scanStart = Math.floor(px) % 8 - 8;
    for (let j = 0; j < H; ++j) {
      const z = 2*(j-py)/U;
      let previous;
      for (let i = scanStart; i < W + 8; i += 8) {
        const x = (i-px)/U;
        const level = field[4*sample(x,z)];
        const light = 9 + 46*field[4*sample(x,z+1.732*level)+2];
        for (let n = Math.max(0, i-8); n < Math.min(i,W); ++n) {
          const tone = Math.round(light + (previous-light)*(i-n)/8);
          turf[j*W+n] = this.colors[tone*64 + 21];
        }
        previous = light;
      }
    }
  }

  render(view, wind, now) {
    const {canvas, ctx} = this;
    if (!canvas.width || !canvas.height || !(view.u > 0)) return;
    // Bound software fill cost independently of the device pixel ratio.
    const scale = Math.min(1, Math.sqrt(this.pixelBudget / (canvas.width * canvas.height)));
    const W = Math.max(1, Math.round(canvas.width * scale));
    const H = Math.max(1, Math.round(canvas.height * scale));
    const resize = W!==this.W || H!==this.H;
    if (resize) {
      this.W = W;
      this.H = H;
      this.image = ctx.createImageData(W,H);
      this.pixels32 = new Uint32Array(this.image.data.buffer);
      this.turf = new Uint32Array(W*H);
      if (!this.buffer) this.buffer = document.createElement('canvas');
      this.buffer.width = W;
      this.buffer.height = H;
      this.bufferCtx = this.buffer.getContext('2d', {alpha: false});
    }
    if (resize || view !== this.planted) {
      this.plant(view);
      this.planted = view;
    } else if (now - this.last < 32) return;
    this.last = now;
    const started = Date.now();
    this.pixels32.set(this.turf);
    const {cols, rows, data: air} = wind, stride = 2*cols, r = this.roots;
    for (let i = 0; i < this.end; i += 8) {
      const x = r[i], y = r[i+1], len = r[i+2];
      if (x + len < 0 || x - len > W || y + .5*len < 0 || y - len > H) continue;
      // Sample at blade centres, interpolating the very same spring field
      // as the GPU surface, including pointer wakes and travelling gusts.
      const u = Math.max(0, Math.min(cols - 1.0001, x/W*cols - .5));
      const v = Math.max(0, Math.min(rows - 1.0001, (y - .37*len)/H*rows - .5));
      const n = Math.floor(v)*stride + 2*Math.floor(u), b = n + stride;
      const fx = u % 1, fy = v % 1;
      const wx = (air[n]*(1-fx)+air[n+2]*fx)*(1-fy) + (air[b]*(1-fx)+air[b+2]*fx)*fy;
      const wz = (air[n+1]*(1-fx)+air[n+3]*fx)*(1-fy) + (air[b+1]*(1-fx)+air[b+3]*fx)*fy;
      const dx = r[i+4] + wx*r[i+7], dz = r[i+5] + wz*r[i+7];
      const ear = r[i+3] < 0;
      // Approximate a circular arc with two tapered spans. The tip loses
      // height as it bends, without stretching the leaf in strong gusts.
      const force = Math.sqrt(dx*dx + dz*dz) || .0001;
      const half = (1 - Math.exp(-1.02 * force)) * (ear ? .98 : 1.36);
      const angle = Math.min(1.54, 1.2*half + .14*Math.max(0, force-.7));
      const chord = len * Math.sin(half) / half;
      const sin = Math.sin(angle), cos = Math.cos(angle);
      const tx = x + chord*sin*dx/force;
      const ty = y + chord*(.5*sin*dz/force - .866*cos);
      const offset = chord*.5*Math.tan(half*.5);
      const mx = .5*(x+tx) - offset*cos*dx/force;
      const my = .5*(y+ty) - offset*(.5*cos*dz/force + .866*sin);
      const sun = r[i+6] - .16*dx/force*sin + .23*wx;
      const tone = ear ? 4096 : 64*Math.max(0, Math.min(63, Math.floor(63*sun)));
      const size = ear ? .42 : r[i+3];
      const prior = this.segment(x,y,mx,my,size,.76*size,tone,0,ear ? 0 : 31);
      this.segment(mx,my,tx,ty,.76*size,ear ? .34 : 0,tone,ear ? 0 : 31,ear ? 0 : 63,prior);
      if (ear) {
        // Paired spikelets stagger up the stalk. Project the awns from
        // its actual tangent so the head follows even a strong gust.
        const ux=tx-mx,uy=ty-my,s=Math.max(1,Math.hypot(ux,uy));
        const grains=Math.min(16,Math.max(5,Math.round(s*.37)));
        for(let k=1;k<=grains;k++){
          const t=k/grains,d=.39*t,sign=(k%2?1:-1);
          const spread=sign*(.47+Math.min(2.75,s*.095)*Math.sin(t*2.91));
          const a=tx-d*ux,b=ty-d*uy;
          this.segment(a,b,a+ux*.077-uy/s*spread,b+uy*.077+ux/s*spread,
            .47,.09,k%3===0?4098:4097,0,0);
        }
      }
    }
    if (W === canvas.width && H === canvas.height) ctx.putImageData(this.image,0,0);
    else {
      this.bufferCtx.putImageData(this.image,0,0);
      ctx.drawImage(this.buffer,0,0,canvas.width,canvas.height);
    }
    // Ignore isolated stalls. Downsample only after sustained slow frames,
    // measuring the canopy separately from the initial terrain generation.
    this.slowFrames = Date.now() - started > 48 ? this.slowFrames + 1 : 0;
    if (this.slowFrames >= 6 && this.pixelBudget > 220000) {
      this.pixelBudget = Math.max(220000, Math.round(W*H*.58));
      this.slowFrames = 0;
    }
  }
}


// Keep the camera and the air independent. Changing a tool or planting
// another tree must not reset a gust already crossing the field.
window.MeadowBreeze = class MeadowBreeze {
  constructor(canvas) {
    this.canvas=canvas;
    this.motion=matchMedia('(prefers-reduced-motion: reduce)');
    this.paused=this.motion.matches;
    this.motion.addEventListener('change',e=>this.pause(e.matches));
    this.frame=time=>{
      this.raf=0;
      // An incoming edit will present the new view on this same frame.
      if(!this.editPending?.())this.draw(time);
    };
    document.addEventListener('visibilitychange',()=>{
      this.leave();
      this.last=0;
      if(document.hidden)this.stop();
      else this.draw(performance.now(),true);
    });
    try {
      const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:false});
      if(!gl)throw Error('WebGL unavailable');
      this.renderer=new PastureGL(gl);
      canvas.addEventListener('webglcontextlost',()=>{
        if(this.canvas!==canvas)return;
        this.software();
        if(this.onFallback)this.onFallback();
        else this.draw(performance.now(),true);
      });
    } catch (error) { if(error.message!=='WebGL unavailable')console.warn(error);this.software(); }
    this.budget=2190000;
  }
  software(){
    const next=this.canvas.cloneNode(false);
    this.canvas.replaceWith(next);
    this.canvas=next;
    this.renderer=new Pasture2D(next);
    document.documentElement.classList.remove("layered");
  }
  stop(){
    if(this.raf)cancelAnimationFrame(this.raf);
    this.raf=0;
  }
  pause(value){
    this.paused=value;
    this.leave();
    this.last=0;
    if(this.wind)this.wind.reduced=value;
    if(this.onPause)this.onPause(value);
    if(value)this.stop();
    else this.draw(performance.now());
  }
  air(x,y){if(!this.paused)this.wind?.move(x,y,performance.now(),true);}
  leave(){this.wind?.leave();}
  view(v){
    if(!v.width||!v.height)return;
    const old=this.scene;
    if(!old||old.width!==v.width||old.height!==v.height){
      const prior=this.wind;
      this.wind=new GespaWind(v.width,v.height,this.paused);
      this.wind.fill();
      if(prior){
        this.wind.clock=prior.clock;
        this.wind.delay=prior.delay;
        if(!this.paused){
          this.wind.breeze(0);
          this.wind.data.set(this.wind.air);
        }
      }
    }
    this.scene=v;
    this.size();
    this.draw(performance.now(),true);
  }
  size(){
    const {width,height,dpr}=this.scene;
    const scale=Math.min(2.25,Math.max(1.25,dpr),Math.sqrt(this.budget/(width*height)));
    const w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
    if(this.canvas.width!==w||this.canvas.height!==h){
      this.canvas.width=w;this.canvas.height=h;
    }
  }
  draw(now,edit=false){
    if(!this.scene||document.hidden)return;
    if(!edit && this.last && now-this.last<6){
      if(!this.raf&&!this.paused)this.raf=requestAnimationFrame(this.frame);
      return;
    }
    const dt=this.last?Math.max(0,now-this.last):0;
    this.last=now;
    if(dt&&!this.paused)this.wind.step(dt/1000);
    this.onFrame?.(this.wind,this.wind.clock,edit);
    if(this.renderer.gl){
      // Retain the same plant locations on slower GPUs. Reduce only the
      // backing resolution after a sustained run of expensive frames.
      // Count slow drawing frames as well as idle frames. Ignore pauses
      // between isolated edits, page loads and changes of visibility.
      this.slow=!this.paused&&dt>24&&dt<110?Math.min(20,(this.slow||0)+1.5):Math.max(0,(this.slow||0)-1);
      if(this.slow>=16 && this.budget>820000&&this.canvas.width*this.canvas.height>820000){
        this.budget=Math.max(820000,Math.floor(this.canvas.width*this.canvas.height*.7));
        this.slow=0;
        this.size();
      }
      try { this.renderer.render(this.scene,this.wind,now); }
      catch(error){ console.warn(error); this.software();this.onFallback?.();return; }
    }
    if(!this.renderer.gl)this.renderer.render(this.scene,this.wind,now);
    if(!this.raf&&!this.paused)this.raf=requestAnimationFrame(this.frame);
  }
};

})();
