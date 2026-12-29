import {clamp, smooth, randomSource, sample} from './cloud.js?v=982764ad4bd5';

const limit=(n,min,max)=>Math.max(min,Math.min(max,n));
export const travelLimit=3.0;

function clearTexture(pixels) {
  const plane=pixels.length/2;
  pixels.fill(0);
  for(let i=0;i<plane;i+=4) {
    pixels[i]=pixels[i+1]=pixels[plane+i+3]=128;
  }
}

// Position and velocity are stored separately. A cell follows a small
// group of particles, with its rest position expressed in digit heights.
// The shader varies the attachment of each strand within the group.
function makeGrid(view,field) {
  const [sx,sy]=view.scale;
  const w=limit(Math.ceil(84/sx),52,196), h=limit(Math.ceil(84/sy),52,196);
  const x0=-1/sx, y0=(-1-view.center)/sy;
  const stepX=2/(sx*w), stepY=2/(sy*h);
  const n=w*h,pixels=new Uint8Array(8*n);
  const current=new Float32Array(n);
  for(let row=0,k=0;row<h;row++) {
    const y=y0+(row+.5)*stepY;
    for(let col=0;col<w;col++,k++) {
      const x=x0+(col+.5)*stepX;
      current[k]=sample(field,43+x*24,123+y*24);
    }
  }
  clearTexture(pixels);
  return {w,h,x0,y0,stepX,stepY,
    velocity:new Float32Array(4*n),delta:new Float32Array(4*n),
    charge:new Float32Array(n),spin:new Float32Array(n),drift:new Float32Array(n),
    roll:new Float32Array(n),age:new Float32Array(n),current,pixels};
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
      g.pixels[i+velocity.length]=255;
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

function contact(along,side,d,radius) {
  if(side*side>=radius*radius || along < -radius || along > d+radius) return 0;
  const a=1-side*side/(radius*radius), edge=Math.sqrt(a);
  const lo=Math.max(-edge,-along/radius);
  const hi=Math.min(edge,(d-along)/radius);
  return hi>lo ? radius*(integral(hi,a)-integral(lo,a)) : 0;
}

function drag(g,hand,dx,dy,d,seconds) {
  const {w,h,x0,y0,stepX,stepY,velocity:v,delta:p,charge,spin,drift}=g;
  const ux=dx/d,uy=dy/d;
  // Use the entire segment for picking, but steer with a short history
  // so a small wobble or a slow last sample can't brake a fast stroke.
  const rate=Math.min(16,d/seconds);
  const reversing=hand.ux*ux+hand.uy*uy<-.6;
  const follow=hand.vx||hand.vy ? 1-Math.exp(-(seconds/.028+d*12)*(reversing?3:1)) : 1;
  // Keep the filtered vector unnormalised between events. Many tiny
  // samples in the opposite direction must be able to cancel it.
  hand.vx+=follow*(ux*rate-hand.vx);
  hand.vy+=follow*(uy*rate-hand.vy);
  const speed=Math.hypot(hand.vx,hand.vy);
  const fx=speed ? hand.vx/speed : ux, fy=speed ? hand.vy/speed : uy;
  const turn=hand.ux*fy-hand.uy*fx;
  hand.ux=fx;hand.uy=fy;
  hand.turn=limit(hand.turn+turn,-1.7,1.7);
  const drive=hand.drive=1-(1-hand.drive)*Math.exp(-d*.72);
  const radius=.32+.073*drive;
  const twist=hand.turn*speed/(speed+.7);
  const straight=1/(1+twist*twist*1.6);
  const pull=speed/(1+speed*(.17-.09*straight))*(1.09+.35*drive);
  const sustain=clamp(hand.age*2.8)*(.12+.19/(1+.24*speed*speed));
  const coast=straight*(.09+.36*speed/(speed+2)+.18*drive+sustain);
  const x=x0+stepX*.5-hand.x, y=y0+stepY*.5-hand.y;
  for(let row=0,i=0;row<h;row++) {
    for(let col=0;col<w;col++,i+=4) {
      // Sample both the moving body and the heavier trailing grains
      // of a stretched strand. A second pass can catch either part.
      const rx=x+col*stepX, ry=y+row*stepY;
      const ax=rx+.65*p[i], ay=ry+.65*p[i+1];
      let side=ay*ux-ax*uy;
      let length=contact(ax*ux+ay*uy,side,d,radius);
      const stretch=p[i]*p[i]+p[i+1]*p[i+1];
      if(stretch>.02) {
        const tx=rx+.16*p[i],ty=ry+.16*p[i+1];
        const flank=ty*ux-tx*uy;
        const tail=contact(tx*ux+ty*uy,flank,d,radius)*.72*straight*smooth((stretch-.02)*5);
        if(tail>length) {length=tail;side=flank;}
      }
      if(!length) continue;
      g.pixels[i+p.length]=255;
      const k=i>>2;
      const heat=charge[k]=1-(1-charge[k])*Math.exp(-length*(1.04+.18*speed));
      const grip=1-Math.exp(-length*(6.1+3.1*heat)/(1+.39*stretch));
      // A turning hand entrains a patch of air. The inside of a turn
      // travels more slowly, and the outer strands peel away.
      const slide=side/radius*(.52-.31*straight)-twist*.23;
      const target=pull*(.96+.18*heat)*(1-.47*twist*side/radius);
      // Friction transfers momentum to grains lagging behind the hand.
      // Faster grains slip past it. Reversing still redirects them.
      const forward=v[i]*fx+v[i+1]*fy;
      const slip=Math.max(0,forward-target)*.91*straight;
      v[i]+=grip*((fx-fy*slide)*target+fx*slip-v[i]);
      v[i+1]+=grip*((fy+fx*slide)*target+fy*slip-v[i+1]);
      const carry=.21*straight*smooth(stretch*.68);
      drift[k]+=grip*(coast+carry-drift[k]);
      spin[k]+=grip*(twist*2.85-spin[k]);
      // The shear on either side of a moving finger leaves opposite
      // circulations. The ambient current bends their dividing line.
      const shear=side/radius*2.5+.44*hand.spin+.54*g.current[k];
      const curl=straight*shear/Math.sqrt(.31+shear*shear);
      g.roll[k]+=grip*(curl-g.roll[k]);
      // A glancing touch catches only a fraction of a spinning strand.
      g.age[k]*=Math.exp(-length*144);
      v[i+2]=Math.min(1.48,v[i+2]+length*(2.9+.36*speed));
      v[i+3]=limit(v[i+3]+length*(hand.turn+side/radius*1.6),-1,1);
    }
  }
}

// The first half of the texture holds two 16-bit offsets per cell.
// The second holds coverage, low twist byte, spread and high twist byte.
const encode=x=>32768+Math.round(x*(32767/travelLimit));
function integrate(g,dt) {
  if(!dt) return;
  const {pixels,delta:p,velocity:v,charge,spin,drift}=g;
  const steps=Math.ceil(dt*120), h=dt/steps;
  const cool=Math.exp(-1.04*dt), relax=Math.exp(-2.09*dt);
  const open=1-Math.exp(-13*dt), turn=1-Math.exp(-5*dt);
  for(let i=0,k=0;i<p.length;i+=4,k++) {
    const mask=i+p.length;
    if(!pixels[mask]) continue;
    let x=p[i],y=p[i+1],vx=v[i],vy=v[i+1];
    const heat=charge[k]*=cool;
    const omega=spin[k]*=relax;
    // Let each swept patch coast independently. Bring the restoring
    // force in gradually, with extra resistance on very long throws.
    const coast=drift[k]-dt*.5;
    const glide=smooth(coast/.21);
    // Delay the roll until this patch is free of the finger. A wider
    // orbit turns more slowly, so fast throws keep their initial heading.
    const age=g.age[k]+dt*.5;
    const rolling=smooth((age-.17)/.31)*smooth(1-coast/.59);
    const angle=dt*rolling*5.9*g.roll[k]/(1+.48*(x*x+y*y));
    g.age[k]=Math.min(.5,age+dt*.5);
    g.roll[k]*=Math.exp(-dt*1.35*rolling);
    drift[k]=Math.max(0,drift[k]-dt);
    const spring=(15.4-7.5*heat)*(1-.99*glide);
    const drag=(6.1-1.6*heat)*(1-.77*glide);
    for(let j=0;j<steps;j++) {
      const r2=x*x+y*y;
      const tension=spring+(1.45-1.14*glide)*r2;
      const damping=drag+.3*r2+Math.max(0,r2-1.6)*1.25;
      // The perpendicular acceleration keeps curving a loose strand
      // after a circular stroke, without adding energy on release.
      const ax=-tension*x-damping*vx-omega*vy;
      const ay=-tension*y-damping*vy+omega*vx;
      vx+=h*ax;
      vy+=h*ay;
      x+=h*vx;y+=h*vy;
    }
    if(angle) {
      // Advect the offset and its velocity together. This preserves
      // their lengths as the patch turns through the top of its arc.
      const c=Math.cos(angle),s=Math.sin(angle);
      const x0=x, v0=vx;
      x=c*x-s*y;
      y=s*x0+c*y;
      vx=c*vx-s*vy;
      vy=s*v0+c*vy;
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
    const twist=p[i+3]+=turn*(limit(v[i+3]+rolling*g.roll[k],-1,1)-p[i+3]);
    const u=encode(x),w=encode(y);
    pixels[i]=u>>8;pixels[i+1]=w>>8;
    pixels[i+2]=u&255;pixels[i+3]=w&255;
    const spinBytes=32768+Math.round(twist*32767);
    pixels[mask+1]=spinBytes&255;pixels[mask+2]=Math.round(spread*255);pixels[mask+3]=spinBytes>>8;
  }
}

export function wake({field},seed=Date.now()) {
  const rand=randomSource(seed);
  const hands=new Map();
  let grid, remaining=0, previous=null, time=0;

  function resize(view) {
    grid=makeGrid(view,field);
    remaining=0;
    hands.clear();
    previous=null;
  }

  function start(id,x,y,stamp=time) {
    const spin=rand()>.5 ? 1 : -1;
    const seed=rand()*220;
    hands.set(id,{x,y,spin,age:0,seed,stamp,ux:0,uy:0,vx:0,vy:0,turn:0,drive:0});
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
      grid.drift.fill(0);
      grid.roll.fill(0);
      grid.age.fill(0);
      clearTexture(grid.pixels);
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
