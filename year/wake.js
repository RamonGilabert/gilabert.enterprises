import {clamp, smooth, randomSource, sample} from './cloud.js?v=982764ad4bd5';

const limit=(n,min,max)=>Math.max(min,Math.min(max,n));
export const travelLimit=.96;

// Position and velocity are stored separately. A cell follows a small
// group of particles, with its rest position expressed in digit heights.
// The shader varies the attachment of each strand within the group.
function makeGrid(view) {
  const [sx,sy]=view.scale;
  const w=limit(Math.ceil(84/sx),52,196), h=limit(Math.ceil(84/sy),52,196);
  const x0=-1/sx, y0=(-1-view.center)/sy;
  const n=w*h;
  return {w,h,x0,y0,stepX:2/(sx*w),stepY:2/(sy*h),
    velocity:new Float32Array(4*n),delta:new Float32Array(4*n),
    charge:new Float32Array(n),spin:new Float32Array(n),pixels:new Uint8Array(4*n)};
}

// A tap, resting fingertip or hovering mouse stirs a local patch.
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
      velocity[i]+=e*(dx-ry*spin);
      velocity[i+1]+=e*(dy+rx*spin);
      velocity[i+2]=Math.min(1.48,velocity[i+2]+spread*e);
      velocity[i+3]=limit(velocity[i+3]+spin*e,-1,1);
    }
  }
}

// Integral of the brush falloff along a segment. Even if Safari coalesces
// several events, all the grains between the two samples receive momentum.
function integral(x,a) {
  const xx=x*x;
  return x*(a*a+xx*(xx*.2-a*2/3));
}

function drag(g,hand,dx,dy,d,seconds) {
  const {w,h,x0,y0,stepX,stepY,velocity:v,delta:p,charge,spin}=g;
  const ux=dx/d,uy=dy/d;
  const speed=Math.min(12,d/seconds);
  const turn=hand.ux*uy-hand.uy*ux;
  hand.ux=ux;hand.uy=uy;
  hand.turn=limit(hand.turn+turn,-1.7,1.7);
  const drive=hand.drive=1-(1-hand.drive)*Math.exp(-d*.72);
  const radius=.32+.073*drive;
  const reach=radius*radius;
  const pull=speed/(1+speed*.17)*(1.13+.52*drive);
  const twist=hand.turn*speed/(speed+.7);
  const x=x0+stepX*.5-hand.x, y=y0+stepY*.5-hand.y;
  for(let row=0,i=0;row<h;row++) {
    for(let col=0;col<w;col++,i+=4) {
      // Catch a strand where it is now, even when it has been pulled a
      // long way from its resting point on a previous pass.
      const ax=x+col*stepX+.65*p[i], ay=y+row*stepY+.65*p[i+1];
      const side=ay*ux-ax*uy;
      if(side*side>=reach) continue;
      const along=ax*ux+ay*uy;
      if(along < -radius || along > d+radius) continue;
      const a=1-side*side/reach, edge=Math.sqrt(a);
      const lo=Math.max(-edge,-along/radius);
      const hi=Math.min(edge,(d-along)/radius);
      if(hi<=lo) continue;
      const length=radius*(integral(hi,a)-integral(lo,a));
      const k=i>>2;
      const heat=charge[k]=1-(1-charge[k])*Math.exp(-length*(1.04+.18*speed));
      const stretch=p[i]*p[i]+p[i+1]*p[i+1];
      const grip=1-Math.exp(-length*(5.6+3.1*heat)/(1+1.6*stretch));
      // A turning hand entrains a patch of air. The inside of a turn
      // travels more slowly, and the outer strands peel away.
      const slide=side/radius*.52-twist*.23;
      const target=pull*(.96+.18*heat)*(1-.47*twist*side/radius);
      v[i]+=grip*((ux-uy*slide)*target-v[i]);
      v[i+1]+=grip*((uy+ux*slide)*target-v[i+1]);
      spin[k]+=grip*(twist*2.85-spin[k]);
      v[i+2]=Math.min(1.48,v[i+2]+length*(2.9+.36*speed));
      v[i+3]=limit(v[i+3]+length*(hand.turn+side/radius*1.6),-1,1);
    }
  }
}

// Signed square-root encoding gives subpixel precision near a still surface.
const encode=x=>128+Math.round(127*Math.sign(x)*Math.sqrt(Math.abs(x)/travelLimit));
function integrate(g,dt) {
  const {pixels,delta:p,velocity:v,charge,spin}=g;
  const steps=Math.ceil(dt*120), h=dt/Math.max(1,steps);
  const cool=Math.exp(-1.04*dt), relax=Math.exp(-2.09*dt);
  const open=1-Math.exp(-13*dt), turn=1-Math.exp(-5*dt);
  for(let i=0,k=0;i<p.length;i+=4,k++) {
    let x=p[i],y=p[i+1],vx=v[i],vy=v[i+1];
    // Repeated passes loosen the spring and reduce drag. A stronger
    // restoring force at large extensions keeps a fling local.
    const heat=charge[k]*=cool;
    const omega=spin[k]*=relax;
    const spring=15.4-9.2*heat, damping=6.1-3*heat;
    for(let j=0;j<steps;j++) {
      const tension=spring+8*(x*x+y*y);
      // The perpendicular acceleration keeps curving a loose strand
      // after a circular stroke, without adding energy on release.
      const ax=-tension*x-damping*vx-omega*vy;
      const ay=-tension*y-damping*vy+omega*vx;
      vx+=h*ax;
      vy+=h*ay;
      x+=h*vx;y+=h*vy;
    }
    const r2=x*x+y*y;
    if(r2>travelLimit*travelLimit) {
      const scale=travelLimit/Math.sqrt(r2);
      x*=scale;y*=scale;
      const out=Math.max(0,(x*vx+y*vy)/(travelLimit*travelLimit));
      vx-=x*out;vy-=y*out;
    }
    p[i]=x;p[i+1]=y;v[i]=vx;v[i+1]=vy;
    v[i+2]*=relax;v[i+3]*=relax;
    const spread=p[i+2]+=open*(clamp(v[i+2])-p[i+2]);
    const twist=p[i+3]+=turn*(v[i+3]-p[i+3]);
    pixels[i]=encode(x);pixels[i+1]=encode(y);
    pixels[i+2]=Math.round(spread*255);pixels[i+3]=128+Math.round(twist*127);
  }
}

export function wake({field},seed=Date.now()) {
  const rand=randomSource(seed);
  const hands=new Map();
  let grid, remaining=0, previous=null, time=0;

  function resize(view) {
    grid=makeGrid(view);
    remaining=0;
    hands.clear();
    previous=null;
  }

  function start(id,x,y,stamp=time) {
    const spin=rand()>.5 ? 1 : -1;
    const seed=rand()*220;
    hands.set(id,{x,y,spin,age:0,seed,stamp,ux:0,uy:0,turn:0,drive:0});
    brush(grid,x,y,.43,.21*sample(field,seed,88),.12,.62*spin,1.45);
    remaining=Math.max(remaining,3.2);
    previous=null;
  }

  function move(id,x,y,stamp=time) {
    const hand=hands.get(id);
    if(!hand) return;
    const dx=x-hand.x, dy=y-hand.y, d=Math.hypot(dx,dy);
    if(d<.00025) return;
    const seconds=limit((stamp-hand.stamp)/1000,.001,.12);
    drag(grid,hand,dx,dy,d,seconds);
    hand.x=x; hand.y=y; hand.stamp=stamp;
    remaining=3.85;
  }

  function end(id) {
    // Let the existing velocity carry the grains after lift.
    if(hands.delete(id)) remaining=Math.max(remaining,3.2);
  }

  function hover(x,y,ms) {
    if(previous && ms-previous.ms<150) {
      const dx=x-previous.x,dy=y-previous.y;
      const d=Math.min(.18,Math.hypot(dx,dy));
      if(d>.0003) {
        brush(grid,x,y,.32,limit(dx,-.18,.18),limit(dy,-.18,.18),Math.sign(dx+dy)*d*.78,d*.66);
        remaining=Math.max(remaining,2.4);
      }
    }
    previous={x,y,ms};
  }

  function frame(dt) {
    time+=dt*1000;
    if(!remaining && hands.size===0) return null;
    remaining=Math.max(0,remaining-dt);
    if(!remaining && hands.size===0) {
      grid.velocity.fill(0);
      grid.delta.fill(0);
      grid.charge.fill(0);
      grid.spin.fill(0);
      return null;
    }
    for(const hand of hands.values()) {
      hand.age+=dt;
      hand.turn*=Math.exp(-3.2*dt);
      hand.drive*=Math.exp(-.55*dt);
      const dwell=smooth(hand.age/.5);
      const t=hand.seed+hand.age*6;
      const dx=sample(field,t,129), dy=sample(field,57,t);
      brush(grid,hand.x+.09*dwell*dx,hand.y+.09*dwell*dy,.42,
        dt*dx*.94,dt*(.24+.83*dy),hand.spin*dt*(1.08+1.12*dwell),dt*2.35);
    }
    integrate(grid,dt);
    return grid;
  }
  return {resize,start,move,end,hover,frame,get active(){return remaining>0||hands.size>0;}};
}
