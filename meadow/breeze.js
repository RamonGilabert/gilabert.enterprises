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
    this.seed=31;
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
    const frozen={x:this.x,z:this.z,w:this.w,h:this.h,step:this.step,field:this.field.slice()};
    const height=this.elevation.bind(frozen);
    return (x,y)=>{
      const z0=2*y+.115;
      let front=1.75;
      for(let dz=1.75;dz>=-.5;dz-=.07){
        const dist=dz-1.73205*height(x,z0+dz);
        if(dist<=0)return z0+dz+.07*(-dist)/(front-dist);
        front=dist;
      }
      return z0;
    };
  }
  fit(view) {
    const {px,py,u,width,height}=view, k=this.step;
    const loX=Math.floor(-px/u)-1,hiX=Math.ceil((width-px)/u)+1;
    const loZ=Math.floor(-2*py/u)-1,hiZ=Math.ceil(2*(height-py)/u)+2;
    if(this.base && this.x<=loX && this.z<=loZ && this.x+this.w/k>=hiX && this.z+this.h/k>=hiZ &&
       this.w*this.h<4*k*k*(hiX-loX+4)*(hiZ-loZ+4)) return false;
    this.x=loX-1;this.z=loZ-1;
    const nx=this.w=(hiX-loX+2)*k, nz=this.h=(hiZ-loZ+2)*k;
    const a=this.base=new Float32Array(nx*nz*4);
    const {sin,cos,tanh}=Math;
    for(let j=0,p=0;j<nz;j++){
      const z=(j+.5)/k+this.z;
      const turn=sin(1.18*z+.8),rift=cos(2.79*z+.72),sag=sin(5.11*z-2.);
      const bow=sin(.67*z+.3);
      for(let i=0;i<nx;i++,p+=4){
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
        const hill=.12+.078*a2+.153*swell+.019*ripple;
        const small=.5+.5*sin(9.1*x+5.85*z+a1+2.42*sag);
        a[p]=hill;
        a[p+1]=.225+.043*swell+.021*ripple+.022*small+.019*tuft+.019*patch;
        a[p+2]=.49+.094*a1+.072*a2-.05*tanh(.23*(x+z))+.039*ripple+.052*patch;
        a[p+3]=.5+.14*a0+.085*a1+.15*patch+.10*tuft;
      }
    }
    // Broad, sloping ridges with soft shoulders. Pin them to the world
    // so the profile of each hill stays put when the camera moves.
    const ridges=[
      [-3.75,-2.9,3.4,2.2,-.26,.37],[-1.18,-3.45,2.3,1.55,.18,.28],
      [1.48,-2.31,2.28,1.53,-.43,.26],[4.05,-1.2,2.75,1.96,.37,.32],
      [-3.14,-.38,2.13,1.49,.22,.19],[-3.08,2.22,2.52,1.54,-.38,.31],
      [.2,3.47,2.46,1.74,.45,.33],[2.74,2,2.55,1.9,-.39,.34]
    ];
    for(const [cx,cz,rx,rz,tilt,lift] of ridges){
      const lo=Math.max(0,Math.floor((cx-rx-this.x)*k)),hi=Math.min(nx,(cx+rx-this.x)*k);
      for(let i=lo;i<hi;i++){
        const dx=(i+.5)/k+this.x-cx,mid=cz+dx*tilt-this.z,side=1-(dx/rx)**2;
        const front=Math.min(nz,(mid+rz)*k);
        for(let j=Math.max(0,Math.floor((mid-rz)*k));j<front;j++){
          const t=side-(((j+.5)/k-mid)/rz)**2;
          if(t>0)a[(j*nx+i)*4]+=lift*t*t*t;
        }
      }
    }
    this.field=new Float32Array(a.length);
    this.depth=new Float32Array(nx*nz);
    this.rough=new Float32Array(nx*nz);
    this.understory=new Float32Array(nx*nz);
    return true;
  }
  apply(view){
    const resized=this.fit(view);
    const patches=view.patches;
    if(!resized&&this.patches===patches&&view.hills===this.hills)return false;
    // A freehand stroke leaves the rest of the terrain intact. Only use its
    // bounds if the previous field belongs to this exact view.
    const area=!resized&&view.hills===this.hills&&this.patches===view.prior&&view.dirt;
    this.patches=patches;
    this.hills=view.hills;
    const key=area?null:String(view.hills)+patches.map(t=>t.id+','+t.x+','+t.y+','+Number(t.flip)+','+(t.weight||0)).join('/');
    if(!resized&&!area&&this.key===key)return false;
    this.key=key;
    this.revision++;
    const {base,field,depth,rough,understory,w,h,step}=this;
    let left=0,right=w-1,back=0,front=h-1;
    if(area){
      left=Math.max(0,Math.floor((area.x0-this.x)*step));
      right=Math.min(w-1,Math.ceil((area.x1-this.x)*step));
      back=Math.max(0,Math.floor((area.z0-this.z)*step));
      front=Math.min(h-1,Math.ceil((area.z1-this.z)*step));
      for(let j=back;j<=front;j++){
        const i=j*w+left,end=j*w+right+1;
        depth.fill(1,i,end);rough.fill(0,i,end);understory.fill(1,i,end);
      }
    }else{
      depth.fill(1);rough.fill(0);understory.fill(1);
    }
    // Trim blades in occupied areas, and let the surrounding vegetation
    // grow gradually back to full length. No diamond-shaped cutouts.
    for(const {id,x,y,flip,weight,links} of patches){
      const cx=(x-this.x)*step-.5,cy=(2*y-this.z)*step-.5;
      let r=1.04,calm=.20;
      if(id==='grass'){r=weight?.42:.82;}
      if(id==='wall'){r=.72;calm=.125;}
      if(id==='house'){r=.98;calm=.58;}
      if(id==='tree'){r=.61;}
      if(id==='pond'){r=1.35;calm=.53;}
      if(id==='path'||id==='trail'){r=.86;calm=id==='trail'?.165:.197;}
      if(id==='rock'){r=.64;calm=.26;}
      const span=Math.ceil((r+(links?.26:0))*step);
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
          const height=.33+.18*base[4*k+3];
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
          if(id==='wall')d=Math.hypot(Math.max(0,Math.abs(dx+(flip?-dz:dz))*.707-.33),Math.abs(dx+(flip?dz:-dz))*.707);
          if(id==='house')d=Math.abs(dx)+Math.abs(dz);
          const t=Math.min(1,Math.max(0,(d-calm)/(r-calm)));
          depth[k]=Math.min(depth[k],t*t*(3-2*t));
        }
      }
    }
    const roll=view.hills===false ? .08 : 1;
    for(let j=back;j<=front;j++)for(let k=j*w+left;k<=j*w+right;k++){
      const b=4*k,d=depth[k],g=rough[k];
      // Grade just the built footprints. Leave the undulating surface
      // uninterrupted under a tree, even where a grove meets a slope.
      field[b]=roll*(base[b]+.103*g)*d*(.84+.16*d);
      field[b+1]=understory[k]*(base[b+1]*(.54+.46*d)+.205*g*(.12+.88*d));
      field[b+3]=base[b+3]+.08*g;
    }
    // Surface normals need one extra row of neighbouring samples.
    left=Math.max(0,left-1);right=Math.min(w-1,right+1);
    back=Math.max(0,back-1);front=Math.min(h-1,front+1);
    this.box=area?{x:left,y:back,w:right-left+1,h:front-back+1}:null;
    for(let j=back;j<=front;j++)for(let i=left,k=(j*w+left)*4;i<=right;i++,k+=4){
      const a=(field[k+(i===w-1?0:4)]-field[k-(i===0?0:4)])*.5*step;
      const b=(field[k+(j===h-1?0:4*w)]-field[k-(j===0?0:4*w)])*.5*step;
      const normal=(.81*a+.59*b)/Math.sqrt(1+a*a+b*b);
      field[k+2]=Math.max(.09,Math.min(.94,base[k+2]+.40*normal+.064*rough[k>>2]-.066*(1-depth[k>>2])));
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
  vec3 moss=mix(vec3(.135,.184,.05),vec3(.568,.615,.178),light);
  color=vec4(moss*(1.-.77*texture(shade,st).a),1.);
}`;

// Each ribbon has a fixed root and arc length. The tip bends much farther
// than the base. Use exactly the same arc for sunlight and the camera.
const bladeBody=`
uniform highp sampler2D contacts;
uniform vec4 sow;
uniform float stride;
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
  int n=gl_InstanceID*int(stride), cols=int(sow.z);
  ivec2 cell=ivec2(n%cols,-(n/cols))+ivec2(sow.xy);
  uvec3 bits=hash3(uvec3(cell,39));
  vec3 abc=vec3(bits&65535u)/65536.;
  vec3 rnd=vec3(bits>>16u)/65536.;
  vec2 p=(vec2(cell)+1.22*abc.xy-.11)*sow.w;
  vec4 s=sampleGround(p);
  // Packed earth is bare at the centre. Only short, irregular stems
  // survive on the shoulder, with longer blades just outside the track.
  vec2 floorUV=screen(project(p,0.));
  vec3 cover=textureLod(contacts,clamp(floorUV,0.,1.),0.).rgb;
  float wear=cover.g;
  float fringe=smoothstep(.01,.94,wear);
  float under=textureLod(shade,floorUV,0.).a;
  s.g*=(1.-fringe)*(1.+.32*under*abc.z);
  s.r*=1.-smoothstep(0.,.62,wear);
  s.b-=.07*fringe;
  float side=float(gl_VertexID%2)*2.-1.;
#ifdef FROM_SUN
  float t=float(gl_VertexID/2)*.5;
  float ear=0.;
#else
  float t=float(gl_VertexID/2)*segmentStep;
  ear=float(abc.z<.00036+.00145*s.a && s.g>.148);
  grainShape=rnd.z;
  local=vec2(side,t);
#endif
  float r=rnd.x;
  float len=s.g*mix(.60+.71*rnd.y,1.23+.43*rnd.y,ear);
  vec2 center=project(p,s.r+.47*len);
  vec2 flow=texture(air,screen(center)).rg;
  float flex=1.13+.43*r+.66*len;
  vec2 curl=vec2(.084+(s.a-.5)*.59,.27*(s.b-.5))+
            (rnd.zy-.5)*vec2(.58,.69)+flow*flex;
  float force=max(.0001,length(curl));
  vec2 dir=curl/force;
  float bend=(1.-exp(-1.02*force))*(2.67-.75*ear);
  float start=min(.087*bend+.127*max(force-.7,0.),1.49-bend*.5);
  float halfArc=max(.0001,t*.5*bend);
  float a=start+halfArc;
  float chord=len*t*sin(halfArc)/halfArc;
  vec2 ground=p+dir*(chord*sin(a));
  float h=s.r+chord*cos(a);
  vec2 horizontal=dir*sin(a+halfArc);
  float vertical=cos(a+halfArc);
  // Fine and broad leaves grow side by side, including on the same tuft.
  float width=smoothstep(.003,.038,len)*bladeScale*(.58+.59*abc.z+.24*rnd.y)*(.77+.23*smoothstep(.09,.23,s.g));
#ifdef FROM_SUN
  vec2 tangent=horizontal+vec2(.76,.62)*vertical;
  vec2 across=normalize(vec2(-tangent.y,tangent.x)+vec2(.00001));
  vec2 pos=lightUV(ground+across*(side*width*(1.-t*t)*1.37),h);
  gl_Position=vec4(pos*2.-1.,0.,1.);
  blocker=vec2(1.-.58*t*t,clamp((h+.32)*.73,0.,1.));
#else
  vec2 tangent=project(horizontal,vertical);
  vec2 normal=normalize(vec2(-tangent.y,tangent.x)+vec2(.00001));
  float twist=r*9.+t*(3.9+3.*rnd.z)+.35*bend;
  float fold=.72+.28*cos(twist);
  width*=fold*(1.-t*(.36+.64*t));
  if(ear>.5)width=t<.585?.0033:.019+r*.019;
  vec2 pos=screen(project(ground,h)+normal*(.5*side*width));
  float distanceToEye=((ground.y*.5+camera.y-camera.w*.5)*1.732+.5*h)/(camera.w+1.8);
  gl_Position=vec4(pos*vec2(2.,-2.)+vec2(-1.,1.),-distanceToEye,1.);
  vec2 mask=textureLod(canopy,lightUV(ground,h),1.75).rg;
  float sheltered=mask.r*smoothstep(.015,.134,mask.g/.73-.32-h);
  float sheen=max(0.,cos(twist-.62)*(.60-.4*horizontal.x));
  float hue=.43*(s.a-.5)+.25*(rnd.z-.5);
  float sun=clamp(s.b*.87+.49*hue+(r-.5)*.157-.14*horizontal.x+
                  .135*flow.x+.165-.30*sheltered,0.,1.);
  float warm=smoothstep(.33,.94,sun);
  vec3 bottom=mix(vec3(.116,.162,.049),vec3(.365,.410,.113),sun);
  vec3 middle=mix(vec3(.212,.335,.075),vec3(.716,.796,.226),sun);
  vec3 top=mix(vec3(.36,.497,.149),vec3(.998,.958,.596),sun);
  color=mix(bottom,middle,smoothstep(.0,.67,t));
  color=mix(color,top,smoothstep(.51,1.03,t));
  color+=vec3(.146,.041,.024)*hue*(.65+t);
  color+=(r-.51)*vec3(.088,.063,.031);
  color*=.945+.095*warm+.062*side*cos(twist);
  color+=vec3(.117,.127,.115)*(t*sheen*sheen)*(.67+.54*sun);
  if(ear>.5){
    vec3 grain=mix(vec3(.436,.401,.133),vec3(.994,.933,.648),.12+.63*sun+r*.21);
    color=mix(color+vec3(.08,.066,.02),grain,smoothstep(.43,.86,t));
  }
  // The shadow atlas is drawn on the flat ground plane. Follow the
  // light from the bent tip back to this plane, even on steep banks.
  vec2 receiver=ground+vec2(.76,.62)*max(0.,h-s.r);
  float castShade=mix(under,textureLod(shade,screen(project(receiver,0.)),0.).a,t*.78);
  color*=1.-vec3(.78,.732,.66)*castShade*(1.-.19*t);
#endif
}`;
// Each surface is tested against the individual ribbons already drawn
// by the meadow. A taller tip can cross a stone while its root stays
// behind the same stone. No extra halo or painted tufts are required.
const villagePixel=turfCommon+`
in vec2 st;
uniform highp sampler2D village;
uniform highp sampler2D contacts;
out vec4 pixel;
void main(){
 vec4 ink=texture(village,st);
 if(ink.a<.002)discard;
 vec3 edge=texture(contacts,st).rgb;
 float h=edge.r*.82;
 float z=(st.y-.5)*camera.w;
 float depth=(z*1.732+2.*h)/(camera.w+1.8);
 gl_FragDepth=edge.r>.992?.001:clamp(.5-.5*depth,.001,.999);
 float touch=edge.b;
 float margin=(1.-smoothstep(.42,.96,edge.g))*step(.005,edge.g);
 // Soft diffuse skylight keeps ceramic, bark and masonry in the same
 // light as the field. Work in premultiplied color at fine leaf edges.
 float tone=dot(ink.rgb,vec3(.299,.587,.114));
 ink.rgb=mix(ink.rgb,vec3(tone),.119)*.94+vec3(.026,.03,.019)*ink.a;
 ink.rgb*=1.-.35*touch-.19*margin;
 ink.rgb=mix(ink.rgb,vec3(.267,.313,.069)*ink.a,.235*touch+.225*margin);
 pixel=ink;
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
  if (ear > .5 && local.y > .50) {
    // A tapered stem, alternating spikelets and an awn on each grain.
    float reach = (.081 - .041 * smoothstep(.74,1.,local.y)) /
                  min(1., .072 + max(0., local.y - .5) * 7.43);
    float w = smoothstep(.60,.71 + .08 * grainShape,local.y) * (1. - smoothstep(.86,1.,local.y));
    float slope = .052 + .025 * grainShape;
    float u = (local.y - slope * x) * (22. + 8. * grainShape) + step(0., local.x) * .5;
    float variation = .5 + .5 * sin(floor(u) * 13.2 + 37. * grainShape);
    float q = x / max(.001,w * (.73 + .26 * variation));
    float d = abs(fract(u) - .47);
    float grain = max(.036, .245 * sin(3.14159 * q));
    if (x > reach && (q > 1.12 || d > grain)) discard;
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
    const link=(vs,fs)=>{
      const p=gl.createProgram();
      for(const [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
        const shader=gl.createShader(kind);
        gl.shaderSource(shader,source);
        gl.compileShader(shader);
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(p,shader);gl.deleteShader(shader);
      }
      gl.linkProgram(p);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      gl.useProgram(p);
      for(const [i,name] of ['surface','air','canopy','contacts','village','shade'].entries()){
        const loc=gl.getUniformLocation(p,name);
        if(loc!==null)gl.uniform1i(loc,i);
      }
      const u={p};
      for(const name of ['camera','terrain','solar','sow','stride','bladeScale','segmentStep'])u[name]=gl.getUniformLocation(p,name);
      return u;
    };
    this.sun=link(turfCommon+'#define FROM_SUN\n'+bladeBody,lightFragment);
    this.plants=link(turfCommon+bladeBody,grassFragment);
    this.soil=link(turfVertex,turfPixel);
    this.village=link(turfVertex,villagePixel);
    gl.bindVertexArray(gl.createVertexArray());
    this.target=gl.createFramebuffer();
    for(let i=0;i<3;i++){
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

  prepareVillage(view,changed){
    const gl=this.gl;
    if(!this.mapTextures){
      this.mapTextures=[3,4,5].map(i=>{
        const t=gl.createTexture();
        gl.activeTexture(gl.TEXTURE0+i);
        gl.bindTexture(gl.TEXTURE_2D,t);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        return t;
      });
      if(!view.shade){
        gl.activeTexture(gl.TEXTURE0+5);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
      }
      if(!view.contacts){
        gl.activeTexture(gl.TEXTURE0+3);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,0,0,255]));
      }
    }
    if(!view.contacts)return;
    const repaint=view!==this.coverage&&(!view.layer||view.layer!==this.coverage?.layer);
    if(!repaint&&!changed)return;
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    if(repaint){
      gl.activeTexture(gl.TEXTURE0+3);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,view.contacts);
      if(view.shade){
        gl.activeTexture(gl.TEXTURE0+5);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,view.shade);
      }
    }
    if(repaint||changed){
      gl.activeTexture(gl.TEXTURE0+4);
      if(!repaint&&Array.isArray(changed)){
        for(const {x,y,canvas} of changed){
          gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
        }
      }else if(this.vw===view.village.width&&this.vh===view.village.height){
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,view.village);
      }else{
        this.vw=view.village.width;this.vh=view.village.height;
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,view.village);
      }
    }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    this.coverage=view;
  }

  ground(view){
    const {u,width,height}=view;
    const span=Math.max(width/u+6,2*height/u+7);
    const limit=Math.min(3940/span,Math.sqrt(440000/((width/u+6)*(2*height/u+7))));
    // Keep a stable lattice through a pinch instead of regenerating it
    // with every change of a single sample per plot.
    const detail=limit>=20?20:limit>=15?15:limit>=10?10:Math.max(1,Math.floor(limit));
    if(this.sward.step!==detail){
      this.sward=new Sward();
      this.sward.step=detail;
    }
    this.sward.apply(view);
    return this.sward;
  }
  render(view,wind,now,changed){
    const gl=this.gl;
    this.prepareVillage(view,changed);
    const {u,width,height,px,py}=view;
    const m=this.ground(view);
    const update=this.uploaded!==m || this.revision!==m.revision;
    if(update){
      gl.activeTexture(gl.TEXTURE0);
      if(m.box&&m===this.uploaded&&m.revision===this.revision+1){
        const {x,y,w,h}=m.box,need=4*w*h;
        if(!this.cut||this.cut.length<need)this.cut=new Float32Array(Math.max(need,32768));
        for(let row=0;row<h;row++){
          const offset=4*((y+row)*m.w+x);
          this.cut.set(m.field.subarray(offset,offset+4*w),4*row*w);
        }
        gl.texSubImage2D(gl.TEXTURE_2D,0,x,y,w,h,gl.RGBA,gl.FLOAT,this.cut.subarray(0,need));
      }else{
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,m.w,m.h,0,gl.RGBA,gl.FLOAT,m.field);
      }
      this.uploaded=m;this.revision=m.revision;
    }
    gl.activeTexture(gl.TEXTURE1);
    if(wind!==this.wind){
      this.wind=wind;
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RG16F,wind.cols,wind.rows,0,gl.RG,gl.FLOAT,wind.data);
    }else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,wind.cols,wind.rows,gl.RG,gl.FLOAT,wind.data);

    const w=width/u,h=height/u,x=px/u,y=py/u;
    // A regular but jittered planting lattice in the ground plane. Thin
    // evenly at the far zoom levels and keep its seed fixed while panning.
    const budget=width<900?175000:192000;
    const levels=Math.max(-1,Math.ceil(Math.log2((w+1.22)*(2*h+2.7)/(.023*.023*budget))));
    const stride=.023*2**(levels*.5);
    // At a distance, two or three arcs already resolve the whole blade.
    // Keep the higher tessellation for close inspection.
    const segments=u<45?2:u<156?3:4;
    const left=Math.floor((-x-.61)/stride),back=Math.floor((-2*y-1.02)/stride);
    const front=Math.ceil((2*(h-y)+1.68)/stride);
    let cols=Math.ceil((w-x+.61)/stride)-left;
    if(cols%3===0)cols++;
    const total=cols*(front-back+1);
    const spanX=w+2,spanZ=h*2+3.4;
    const step=Math.min(126,1450/Math.max(spanX,spanZ));
    const a=Math.floor((-x-.92)*step/8)*8,b=Math.floor((-2*y-1.22)*step/8)*8;
    const sw=Math.ceil(spanX*step/8)*8,sh=Math.ceil(spanZ*step/8)*8;
    const use=(pg,skip)=>{
      gl.useProgram(pg.p);
      gl.uniform4f(pg.camera,x,y,w,h);
      gl.uniform4f(pg.terrain,m.x,m.z,m.w/m.step,m.h/m.step);
      if(!skip)return;
      gl.uniform4f(pg.solar,a/step,b/step,sw/step,sh/step);
      gl.uniform4f(pg.sow,left,front,cols,stride);
      gl.uniform1f(pg.stride,skip);
      gl.uniform1f(pg.bladeScale,Math.min(.042,.0106*Math.pow(stride/.023,1.12)));
      if(skip===1)gl.uniform1f(pg.segmentStep,1/segments);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,skip===1?2*(segments+1):6,Math.ceil(total/skip));
    };
    gl.activeTexture(gl.TEXTURE2);
    const camera=x+' '+y+' '+w+' '+h;
    if((update&&!m.box)||camera!==this.camera||now-this.lightTime>=76){
      this.camera=camera;this.lightTime=now;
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
      use(this.sun,3);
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
    if(view.village){
      gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      use(this.village,0);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      gl.disable(gl.BLEND);
    }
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
    const step = Math.min(24, Math.max(1, Math.floor(Math.sqrt(240000 / ((view.width/view.u+6)*(2*view.height/view.u+6))))));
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
    const pitch = U / 15, pad = Math.max(44, U * 1.12);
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
        const x = (i + stepX * ((h & 255) / 166 - .27)) / 15;
        const z = (j + stepZ * (((h >>> 8) & 255) / 166 - .27)) / 15;
        const variation = (h >>> 16 & 255) / 255, scatter = (h >>> 24) / 255;
        const q = sample(x,z), m = q*4;
        const growth = field[m+1], light = field[m+2], hue = field[m+3] - .5;
        const ear = (h & 8191) < 43 && growth > .16;
        roots[k++] = px + x * U;
        roots[k++] = py + (.5*z - .866*field[m]) * U;
        roots[k++] = size * growth * (ear ? 1.48 : .68 + .58*variation);
        roots[k++] = ear ? -1 : Math.max(.94, .013 * U) * (.7 + .6*scatter);
        roots[k++] = .54 * (scatter - .5) + .48 * hue + .09;
        roots[k++] = .54 * (((h >>> 4) & 255) / 255 - .5);
        roots[k++] = light*.88 + .1 + .35*(variation-.5) + .21*(scatter-.5) + .22*hue;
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
    const key = [W,H,canvas.width,canvas.height,view.px,view.py,view.u,view.width,view.height,view.hills,JSON.stringify(view.patches)].join('/');
    if (W !== this.W || H !== this.H) {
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
    if (key !== this.key) {
      this.plant(view);
      this.key = key;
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
      if (ear) this.segment(tx,ty,tx+(mx-tx)*.36,ty+(my-ty)*.36,.35,Math.max(.85,len*.035),4097,0,0);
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
      else this.draw(performance.now());
    });
    try {
      const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:false});
      if(!gl)throw Error('WebGL unavailable');
      this.renderer=new PastureGL(gl);
      canvas.addEventListener('webglcontextlost',()=>{
        if(this.canvas!==canvas)return;
        this.software();
        this.draw(performance.now(),true);
      });
    } catch { this.software(); }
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
    const changed=this.onFrame?.(this.wind,this.wind.clock,edit&&!this.scene.dirt);
    if(this.renderer.gl){
      // Retain the same plant locations on slower GPUs. Reduce only the
      // backing resolution after a sustained run of expensive frames.
      this.slow=!edit&&!this.lastEdit&&dt>24&&dt<180?Math.min(14,(this.slow||0)+1):Math.max(0,(this.slow||0)-1);
      this.lastEdit=edit;
      if(this.slow>=12 && this.budget>820000){
        this.budget=Math.max(820000,Math.floor(this.canvas.width*this.canvas.height*.7));
        this.slow=0;
        this.size();
      }
      try { this.renderer.render(this.scene,this.wind,now,changed); }
      catch(error){ console.warn(error);this.software();this.onFrame?.(this.wind,this.wind.clock,true); }
    }
    if(!this.renderer.gl)this.renderer.render(this.scene,this.wind,now);
    if(!this.raf&&!this.paused)this.raf=requestAnimationFrame(this.frame);
  }
};

})();
