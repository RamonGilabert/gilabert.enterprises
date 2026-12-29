import {clamp, smooth, randomSource, sample} from './cloud.js';

const limit=(n,min,max)=>Math.max(min,Math.min(max,n));

// A shallow field in screen space. A brush leaves a little momentum and
// loosens the grains it passes through. The individual paths are evaluated
// on the original particles, so they can slide back into the moving strands.
function makeGrid(view) {
  const [sx,sy]=view.scale;
  const w=limit(Math.ceil(84/sx),52,196), h=limit(Math.ceil(84/sy),52,196);
  const x0=-1/sx, y0=(-1-view.center)/sy;
  const n=w*h*4;
  return {w,h,x0,y0,stepX:2/(sx*w),stepY:2/(sy*h),
    velocity:new Float32Array(n),next:new Float32Array(n),
    pixels:new Uint8Array(n),delta:new Float32Array(n)};
}

// Follow a fluid parcel upstream to find its previous motion. Travel is
// slower than the fingertip so a swipe leaves a soft wake along its path.
function advect(g,dt) {
  const {velocity:src,next:dst,w,h,stepX,stepY}=g;
  const loss=Math.exp(-2.64*dt), relax=Math.exp(-2.09*dt);
  for(let y=0,i=0;y<h;y++) {
    for(let x=0;x<w;x++,i+=4) {
      const px=limit(x-src[i]*dt*.38/stepX,0,w-1.001);
      const py=limit(y-src[i+1]*dt*.38/stepY,0,h-1.001);
      const a=px|0, b=py|0, u=px-a, v=py-b;
      const lo=(b*w+a)*4, hi=lo+w*4;
      for(let j=0;j<4;j++) {
        const lower=src[lo+j]+(src[lo+4+j]-src[lo+j])*u;
        const upper=src[hi+j]+(src[hi+4+j]-src[hi+j])*u;
        dst[i+j]=(lower+(upper-lower)*v)*(j<2 ? loss : relax);
      }
    }
  }
  g.velocity=dst;
  g.next=src;
}

function brush(g,x,y,radius,dx,dy,spin,spread) {
  const {w,h,x0,y0,stepX,stepY,velocity}=g;
  const left=Math.max(0,Math.floor((x-radius-x0)/stepX));
  const right=Math.min(w-1,Math.floor((x+radius-x0)/stepX));
  const bottom=Math.max(0,Math.floor((y-radius-y0)/stepY));
  const top=Math.min(h-1,Math.floor((y+radius-y0)/stepY));
  for(let row=bottom;row<=top;row++) {
    const ry=(y0+(row+.5)*stepY-y)/radius;
    for(let col=left;col<=right;col++) {
      const rx=(x0+(col+.5)*stepX-x)/radius;
      const falloff=1-rx*rx-ry*ry;
      if(falloff<=0) continue;
      const e=falloff*falloff, i=(col+row*w)*4;
      const ux=velocity[i]+e*(dx-ry*spin);
      const uy=velocity[i+1]+e*(dy+rx*spin);
      const cap=Math.min(1,1.35/Math.sqrt(ux*ux+uy*uy+1e-8));
      velocity[i]=ux*cap;
      velocity[i+1]=uy*cap;
      velocity[i+2]=Math.min(1.48,velocity[i+2]+spread*e);
      velocity[i+3]=limit(velocity[i+3]+spin*e,-1,1);
    }
  }
}

// Signed square-root encoding gives subpixel precision near a still surface.
const encode=x=>128+Math.round(127*Math.sign(x)*Math.sqrt(Math.abs(x)/.36));
function settle(g,dt) {
  const {pixels,delta,velocity}=g;
  // Motion follows the pointer promptly. Separation builds a little later,
  // then turns gently as the particles find their way back.
  const follow=1-Math.exp(-23*dt), open=1-Math.exp(-13*dt), turn=1-Math.exp(-5*dt);
  for(let i=0;i<delta.length;i+=4) {
    const x=delta[i]+=follow*(velocity[i]*.235-delta[i]);
    const y=delta[i+1]+=follow*(velocity[i+1]*.235-delta[i+1]);
    const e=delta[i+2]+=open*(clamp(velocity[i+2])-delta[i+2]);
    const twist=delta[i+3]+=turn*(velocity[i+3]-delta[i+3]);
    pixels[i]=encode(x);pixels[i+1]=encode(y);
    pixels[i+2]=Math.round(e*255);pixels[i+3]=128+Math.round(twist*127);
  }
}

// Positions use the height of the number as a unit. The same gesture has
// the same reach on dense displays and low-resolution screens.
export function wake({field},seed=Date.now()) {
  const rand=randomSource(seed);
  const hands=new Map();
  let grid, remaining=0, previous=null;

  function resize(view) {
    grid=makeGrid(view);
    remaining=0;
    hands.clear();
    previous=null;
  }

  function start(id,x,y) {
    const spin=rand()>.5 ? 1 : -1;
    const seed=rand()*220;
    hands.set(id,{x,y,spin,age:0,seed});
    brush(grid,x,y,.43,.21*sample(field,seed,88),.12,.62*spin,1.45);
    remaining=3.2;
    previous=null;
  }

  function move(id,x,y) {
    const hand=hands.get(id);
    if(!hand) return;
    const dx=x-hand.x, dy=y-hand.y, d=Math.hypot(dx,dy);
    if(d<.00025) return;
    // Cover even a fast swipe that arrives in one pointer event.
    const n=Math.min(80,Math.ceil(d/.05));
    const step=Math.min(d/n,.09);
    for(let j=0;j<n;j++) {
      const f=(j+.5)/n;
      brush(grid,hand.x+dx*f,hand.y+dy*f,.39,
        dx/d*step*3.35,dy/d*step*3.35,hand.spin*step*1.38,step*3.68);
    }
    hand.x=x; hand.y=y;
    remaining=3.2;
  }

  function end(id) {
    // Lift simply stops feeding the current. No extra impulse on release.
    if(hands.delete(id)) remaining=3.2;
  }

  function hover(x,y,ms) {
    if(previous && ms-previous.ms<150) {
      const dx=x-previous.x,dy=y-previous.y;
      const d=Math.min(.18,Math.hypot(dx,dy));
      if(d>.0003) {
        brush(grid,x,y,.32,limit(dx,-.18,.18),limit(dy,-.18,.18),Math.sign(dx+dy)*d*.78,d*.66);
        remaining=Math.max(remaining,2);
      }
    }
    previous={x,y,ms};
  }

  function frame(dt) {
    if(!remaining && hands.size===0) return null;
    remaining=Math.max(0,remaining-dt);
    if(!remaining && hands.size===0) {
      grid.velocity.fill(0);
      grid.delta.fill(0);
      return null;
    }
    if(dt>0) advect(grid,dt);
    for(const hand of hands.values()) {
      hand.age+=dt;
      const dwell=smooth(hand.age/.5);
      const t=hand.seed+hand.age*6;
      const dx=sample(field,t,129), dy=sample(field,57,t);
      brush(grid,hand.x+.09*dwell*dx,hand.y+.09*dwell*dy,.42,
        dt*dx*.94,dt*(.24+.83*dy),hand.spin*dt*(1.08+1.12*dwell),dt*2.35);
    }
    settle(grid,dt);
    return grid;
  }
  return {resize,start,move,end,hover,frame,get active(){return remaining>0||hands.size>0;}};
}
