// The first drag takes many stationary coefficients from whole numbers
// to fractions at once. Initialize them as floating point so that switch
// doesn't cause the browser to recompile the entire particle loop.
function motionState(initial) {
  const state={};
  for(const key of Object.keys(initial)) {
    const value=initial[key];
    if(typeof value==='number') state[key]=-0; // Always a double, even at rest.
    state[key]=value;
  }
  return state;
}

// The wind follows the mouse in tree coordinates. A very short low-pass
// filter evens out the different event rates of trackpads and mice.
const pointer=motionState({x:0,y:0,tx:0,ty:0,inside:false,held:false,pressure:0});
const positions=new Float32Array(tree.capacity*3);
const coverage=new Float32Array(tree.capacity).fill(1);
const buoyancy=new Float32Array(tree.capacity-tree.bedStart);
const dx=new Float32Array(tree.capacity), dy=new Float32Array(tree.capacity);
const vx=new Float32Array(tree.capacity), vy=new Float32Array(tree.capacity);
const buffeted=new Uint8Array(tree.capacity);
let activeUntil=0;

// The hand moves a free-spinning shaft. The trunk follows on a damped
// spring, and the outer branches have their own softer torsion spring.
const turn=motionState({
  angle:0, target:0, previous:0, velocity:0, spin:0,
  tilt:0, tiltTarget:0, tiltSpeed:0, flex:0, flexSpeed:0,
  id:null, lastX:0, lastY:0, origin:0, travel:0, hand:0, quiet:0, samples:[]
});

// Exact solution of x'' + 2*damping*frequency*x' + frequency²*x = 0.
// Angular frequencies are measured in radians per second.
function springStep(x,v,frequency,damping,dt) {
  const decay=frequency*damping, k=frequency*frequency;
  const w=sqrt(k-decay*decay), e=exp(-decay*dt);
  const c=e*cos(w*dt), s=e*sin(w*dt)/w;
  return [x*c+(v+decay*x)*s, v*c-(k*x+decay*v)*s];
}
function turnStep(dt) {
  if(dt<=0) return;
  const held=turn.id!==null;
  if(held) {
    // Let a moving hand push a turn already in progress. A stationary
    // grip brakes it, including when the user holds after a drag.
    turn.quiet+=dt;
    if(turn.spin && turn.quiet>.18) {
      if(turn.travel<=5) turn.previous=turn.target=turn.angle;
      turn.spin=0;
    }
  }
  let coast=0;
  if(turn.spin!==0) {
    // Air drag plus a little dry friction. Integrate to the actual stop
    // time within this frame, so a slow wheel never reverses or creeps.
    const air=.312, friction=.46, bias=friction/air;
    const direction=Math.sign(turn.spin), speed=abs(turn.spin);
    const stop=Math.log1p(speed/bias)/air;
    const step=min(dt,stop);
    const next=step===stop ? 0 : (speed+bias)*exp(-air*step)-bias;
    coast=direction*((speed-next)/air-bias*step);
    turn.target+=coast;
    turn.spin=direction*next;
  }
  // Solve in the moving shaft's frame of reference. This keeps the
  // rotation continuous across a flick, a re-grab or a change of direction.
  const prior=turn.velocity, rate=31, damping=.76;
  // Spread large, batched mouse deltas across frames. The spring still
  // follows ordinary drags one-to-one, even on a high refresh display.
  const drive=coast/dt+clamp((turn.target-turn.previous-coast)/dt,-29,29);
  const lag=2*damping*drive/rate;
  const [offset,speed]=springStep(turn.angle-turn.previous+lag,prior-drive,rate,damping,dt);
  turn.previous+=drive*dt;
  turn.angle=turn.previous+offset-lag;
  turn.velocity=speed+drive;

  // Angular acceleration loads the branches in the opposite direction.
  // Split the impulse around the step so they can flex back after braking.
  const kick=.245*(prior-turn.velocity);
  const [twist,twistRate]=springStep(turn.flex,turn.flexSpeed+kick,12.8,.48,dt);
  turn.flex=twist;
  turn.flexSpeed=twistRate+kick;

  const [tilt,tiltSpeed]=springStep(turn.tilt-turn.tiltTarget,turn.tiltSpeed,
                                   held ? 30 : 8.2,held ? .82 : .51,dt);
  turn.tilt=turn.tiltTarget+tilt;
  turn.tiltSpeed=tiltSpeed;
}

// Points close to the wood and points at the tips have different inertia.
// Integrate their angular springs in the moving frame of the trunk. Group
// equal response times so a dense cloud doesn't need one solver per point.
const response=Array.from({length:responseSteps},(_,i)=>{
  const q=i/(responseSteps-1);
  return motionState({delay:.014*q+.147*q*q,offset:0,speed:0,stretch:1,rate:0,prior:0,
          pitch:0,pitchSpeed:0,ct:1,st:0,A:null,B:null,C:null,wa:0,wb:1,wc:0});
});
// The spatial part of each flutter wave is fixed. Cache its two
// components so each frame only needs one sine and cosine per frequency.
const flutter=new Float32Array(10*tree.bedStart);
for(let i=0;i<tree.bedStart;i++) {
  const b=i*10;
  const q=tree.phase[i]-response[tree.lag[i]].delay*1.88+.004*tree.x[i];
  const r=.08*tree.x[i]-.05*tree.y[i];
  const f=tree.flex[i];
  flutter[b]=1.65*f*sin(q);           flutter[b+1]=1.65*f*cos(q);
  flutter[b+2]=.77*f*sin(2.31*q);   flutter[b+3]=.77*f*cos(2.31*q);
  flutter[b+4]=1.44*f*cos(1.41*q);  flutter[b+5]=-1.44*f*sin(1.41*q);
  flutter[b+6]=.11*sin(1.25*q);     flutter[b+7]=.11*cos(1.25*q);
  flutter[b+8]=.08*sin(r);          flutter[b+9]=.08*cos(r);
}
const air=motionState({vortex:0,angle:0,lift:0});
function followMotion(rate,pitchRate,dt) {
  if(dt<=0) return;
  response[0].prior=response[0].rate;
  response[0].speed=response[0].rate=rate;
  response[0].pitchSpeed=pitchRate;
  for(let i=1;i<responseSteps;i++) {
    const p=response[i], delay=p.delay;
    const [offset,velocity]=springStep(p.offset+delay*rate,p.speed-rate,1.58/delay,.79,dt);
    const [lean,speed]=springStep(p.pitch+delay*pitchRate,p.pitchSpeed-pitchRate,1.58/delay,.79,dt);
    const next=velocity+rate;
    p.prior=p.rate;
    p.rate=rate+(offset-delay*rate-p.offset)/dt;
    p.offset=offset-delay*rate;
    p.speed=next;
    p.pitch=lean-delay*pitchRate;
    p.pitchSpeed=speed+pitchRate;
    p.stretch=1+.076*smooth(0,1.65,abs(p.offset));
  }
  // Angular momentum dissipates into nearby air, then into the particles
  // at the base. The surrounding current keeps moving after a catch.
  air.vortex+=(rate/sqrt(1+(rate/18)**2)-air.vortex)*(1-exp(-dt*3.15));
  air.angle+=dt*.16*air.vortex;
  air.lift+=(smooth(.24,8,abs(rate))-air.lift)*(1-exp(-dt*2.3));
}

// The same long waves drive many thousands of particles. Tabulate one
// period, preserving the analytic spring phases and branch rotations.
const cycle=Float32Array.from({length:4096},(_,i)=>sin(TAU*i/4096));
const waveScale=4096/TAU;
function sine(phase) {
  const a=phase*waveScale, j=floor(a);
  const left=cycle[j&4095];
  return left+(cycle[(j+1)&4095]-left)*(a-j);
}
function cosine(phase) {
  return sine(phase+PI*.5);
}

// Every point keeps an angular velocity and a spring in each of the radial
// and vertical directions. The reference point stays on its original twig.
// All velocities are in world units/s, except spin, which is in radians/s.
const flow=(()=>{
  const field=()=>new Float32Array(tree.bedStart);
  const radius=field(),azimuth=field(),area=field(),compliance=field();
  const spring=field(),damping=field(),turbulence=field(),buoyancy=field(),flexion=field();
  let seed=39353;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  for(let i=0;i<tree.bedStart;i++) {
    const X=tree.x[i],Y=tree.y[i],Z=tree.z[i],f=tree.flex[i];
    const r=radius[i]=sqrt(X*X+Z*Z);
    azimuth[i]=Math.atan2(X,Z);
    const b=tree.joints[tree.group[i]];
    const eddy=sin(.013*X+.015*Y-.012*Z+b.phase);
    const curl=sin(.015*Z+.028*Y-.019*X);
    const drift=random(),fluff=drift**3.6*(.22+.78*f);
    // Small variations in the exposed area and the stiffness of each
    // attachment give a continuum from soft dust to the sheltered wood.
    const shelter=.68*(1-f)*(1-f);
    const hold=max(.8,7.34+shelter-1.70*clamp(r/315)-1.03*f+.65*eddy+2.41*(random()-.5)-6.2*fluff);
    compliance[i]=1/(hold*hold);
    area[i]=(268+.36*r+54*f)*(.87+.24*random()+.15*curl+.23*fluff);
    const k=spring[i]=(35+11*random()+6*(1-f))*(1-.81*fluff);
    damping[i]=(1.32+.49*random())*sqrt(k);
    turbulence[i]=.21*curl+.19*eddy+.42*(random()-.5);
    buoyancy[i]=156/(1+(Y/242)**2)-126/(1+((1000-Y)/245)**2)+125*(random()-.5)+27*curl+31*eddy;
    flexion[i]=r*(.009+.024*f+.17*fluff);
  }
  // Neighboring needles on a twig share the same parcel of moving air.
  // Keep every point's own rest pose, flutter, spring response and lighting.
  const parcel=new Uint32Array(tree.bedStart);
  const leads=[];
  for(let i=0;i<tree.bedStart;) {
    const start=i, end=min(i+6,tree.bedStart);
    leads.push(start);
    while(i<end && tree.group[i]===tree.group[start]) parcel[i++]=start;
  }
  return {parcel,leads:Uint32Array.from(leads),
     radius,azimuth,area,compliance,spring,damping,turbulence,buoyancy,flexion,
     grip:field().fill(1),distance:field(),outward:field(),height:field(),rise:field(),slip:field(),omega:field(),depth:field(),
     spin:-0,angle:-0,pressure:-0,wind:-0};
})();

function stir(dt,rate) {
  // A change of hand direction must first brake the moving air. Pressure
  // grows with its speed squared. There is no switching speed or end pose.
  const target=.306*rate/Math.cbrt(1+(rate/24)**2);
  const prev=flow.spin;
  const gain=3.24+1.67*Math.tanh((abs(target)-abs(prev))*.98);
  flow.spin+=(target-prev)*(1-exp(-dt*gain));
  flow.angle+=.5*dt*(prev+flow.spin);
  flow.pressure=flow.spin*flow.spin;
  flow.wind=flow.pressure/(flow.pressure+29);
}

// Blend light at the angle each point has actually reached. This keeps a
// trailing needle lit until it too rounds the far side of the trunk.
function orientPoints(yaw) {
  for(const p of response) {
    p.ct=cos(turn.tilt+p.pitch);
    p.st=sin(turn.tilt+p.pitch);
    const turns=(yaw+p.offset)/TAU;
    const a=(turns-floor(turns))*lightSteps, slot=floor(a+.5), u=a-slot;
    p.A=tree.shades[(slot+lightSteps-1)%lightSteps];
    p.B=tree.shades[slot%lightSteps];
    p.C=tree.shades[(slot+1)%lightSteps];
    p.wa=.5*(.5-u)**2;
    p.wc=.5*(.5+u)**2;
    p.wb=1-p.wa-p.wc;
  }
}

// A mote starts at the precise, wind-displaced location of its source.
// In flight it keeps some of that momentum, then leaves the orbit entirely.
const flights=Array.from({length:tree.N-tree.attached},()=>
  ({cycle:-1,x:0,y:0,z:0,vx:0,vy:0,vz:0,carry:0,drag:0}));
function emit(i,p,cycle) {
  const j=tree.source[i-tree.attached], ground=j>=tree.bedStart;
  const trail=response[tree.lag[j]];
  p.cycle=cycle;
  if(ground) {
    const r2=tree.x[j]**2+tree.z[j]**2;
    const theta=air.angle*(.3+.7*tree.drift[j])/(1+r2/145000);
    p.z=tree.z[j]*cos(theta)-tree.x[j]*sin(theta);
  } else p.z=flow.depth[j];
  const unproject=1-p.z/4000;
  p.x=positions[3*j]*unproject;
  p.y=650+(positions[3*j+1]-650)*unproject;
  const leader=flow.parcel[j];
  const v=ground ? .12*air.vortex : flowing ? flow.omega[leader] : 0;
  const r2=p.x*p.x+p.z*p.z, phase=tree.phase[i];
  const spin=ground ? 0 : smooth(.52,3.5,abs(v));
  const gain=mix(1/sqrt(1+v*v*r2/(1350*1350)),1,spin);
  const tangent=v*gain*mix(.46+.24*sin(phase*13),.93,spin);
  const out=abs(v)*gain*.18*(1-spin);
  p.vx=p.z*tangent+p.x*out+.38*vx[j];
  p.vz=-p.x*tangent+p.z*out;
  p.vy=.38*vy[j]+(ground ? 105+78*sin(phase) : -.46*p.z*trail.pitchSpeed);
  if(!ground && flowing) {
    const radial=flow.outward[leader]/sqrt(36+r2);
    p.vx+=p.x*radial; p.vz+=p.z*radial; p.vy+=flow.rise[leader];
  }
  p.carry=.3+.115*cos(phase*7)+.96*spin;
  p.drag=.0033*spin*sqrt(p.vx*p.vx+p.vy*p.vy+p.vz*p.vz);
  buffeted[i]=dx[i]=dy[i]=vx[i]=vy[i]=0;
}

// Advance the material independently of the camera. Resizing or
// redrawing a paused frame must never impart an extra impulse.
function advanceFlow(t,dt) {
  const {y,lag,joints,group}=tree;
  const a=flow, pressure=a.pressure;
  const middle=a.angle-.5*dt*a.spin;
  const phaseA=1.26*middle-.25*t, phaseB=1.56*middle+.31*t;
  const handed=a.spin/sqrt(4+pressure);
  const tilt=.13*a.angle-.22*t;
  const tiltDrag=4.2*a.wind;
  for(let n=0;n<a.leads.length;++n) {
    const i=a.leads[n];
    const trail=response[lag[i]],b=joints[group[i]];
    const r0=a.radius[i], phi=a.azimuth[i]+b.yaw+trail.offset;
    const base=r0*trail.stretch;
    const prev=a.distance[i], r=base+prev;
    const h=a.height[i],delta=a.slip[i];
    const k=a.spring[i],damp=a.damping[i],drift=a.turbulence[i];
    // Neighboring points feel the same eddies as they pass through the
    // rotating air. The eddies travel around the axis at different rates.
    // Evaluate the wind halfway through this step at the particle's
    // own angle. The twig can be well ahead of it by the end of a turn.
    const rate=trail.rate+b.extra;
    const q=phi+delta+dt*(.5*a.omega[i]-rate);
    const altitude=y[i]+h;
    const helix=.008*r*handed;
    const bank=cosine(q-tilt-.4*helix+.004*altitude);
    const curl=sine(3*q-phaseB-.012*altitude+helix);
    const roll=sine(2*q-phaseA+.0164*altitude+helix+1.19*bank+.81*curl);
    const load=pressure*a.compliance[i];
    const give=load*load/(1+load*load);
    const drive=pressure*give;
    const omega2=a.omega[i]*a.omega[i];
    // Tension from each point's own turn is felt straight away, even
    // while the air around the tree is still gathering momentum.
    const tension=a.flexion[i]*omega2/(1+.0028*omega2);
    const push=drive*a.area[i]+tension;
    // Resolve spring tension and drag together. More exposed points move
    // farther, slowing their rotation as their moment of inertia grows.
    const kr=k+.235*pressure+.000074*prev*prev;
    const drag=1+dt*(damp+dt*kr);
    const radial=(a.outward[i]+dt*(push*(1+.27*roll+.24*curl)-kr*prev))/drag;
    const distance=prev+dt*radial;
    const radius=base+distance;
    // A rising column bends into the crosswind. Neighboring points share
    // updrafts and downdrafts, regardless of which branch they came from.
    const lift=drive*(a.buoyancy[i]+213*roll-130*curl+r*(.27*bank+.37*cosine(q)))
                +tension*(.23*roll-.13*curl+.18*drift);
    const ky=.90*k+.75*drive;
    let rise=(a.rise[i]+dt*(lift-ky*h))/(1+dt*(.88*damp+tiltDrag+dt*ky));
    let height=h+dt*rise;
    // Restitution against the ground is small for a fleck of dust.
    if(y[i]+height<0 && rise<0) {
      height=-y[i]-.16*(y[i]+height);
      rise*=-.16;
    }
    // Transfer torque continuously between twig and passing air. Work in
    // the twig's frame, so even a catch in mid-flight preserves momentum.
    const arm=distance/(48+.12*r0);
    const grip=1/(1+arm*arm);
    const lock=grip*grip;
    const moment=radius*radius+4900;
    const change=(r-radius)*(r+radius);
    const speed=a.omega[i]+lock*(rate-trail.prior-b.prior);
    const carried=speed*(1+change/(moment+abs(change)*.92));
    const current=a.spin*(1.038+.15*drift+.071*roll-.107*curl)/(1+.00000242*radius*radius);
    const dragAir=5.85*(1-grip),coupling=15.5*lock;
    const torque=dragAir*current+coupling*rate-96*lock*sine(delta);
    const omega=(carried+dt*torque)/(1+dt*(dragAir+coupling));
    const advance=delta+dt*(omega-rate);
    const slip=advance-TAU*floor(advance/TAU+.5);
    a.distance[i]=distance; a.outward[i]=radial;
    a.height[i]=height; a.rise[i]=rise;
    a.omega[i]=omega; a.slip[i]=slip; a.grip[i]=grip;
  }
}

let flowing=false, settleAt=0;
function animate(t,dt) {
  const previousAngle=turn.angle,previousTilt=turn.tilt;
  turnStep(dt);
  if(dt>0) {
    const rate=(turn.angle-previousAngle)/dt;
    stir(dt,rate);
    followMotion(rate,(turn.tilt-previousTilt)/dt,dt);
  }
  const {bedStart,lag,y,group,joints}=tree;
  const t1=t*1.88;
  const c1=cos(t1),s1=sin(t1),c2=cos(2.31*t1),s2=sin(2.31*t1);
  const c3=cos(1.41*t1),s3=sin(1.41*t1),c4=cos(1.25*t1),s4=sin(1.25*t1);
  const c5=cos(.7*t),s5=sin(.7*t);
  const breeze=sin(.79*t+.45)+.34*sin(1.61*t-1.2);
  const yaw=turn.angle+.069*sin(.33*t)+.026*sin(.62*t);
  const deflection=.34*Math.tanh(turn.flex/.34);
  orientPoints(yaw+.52*deflection);
  const rising=.5+.5*sin(.73*t-1);
  const crown=15*breeze+3*sin(1.2*t-4);
  // The breeze travels across the tree. Limbs flex together, from base to
  // tip, before individual needles flutter on a smaller scale.
  for (let j=0;j<joints.length;++j) {
    const b=joints[j], h=b.y*.001;
    const localYaw=yaw+deflection*b.flex*b.flex;
    if(dt>0) {
      b.prior=b.extra;
      b.extra=(localYaw-b.yaw-(turn.angle-previousAngle))/dt;
    }
    b.yaw=localYaw;
    b.cosYaw=cos(localYaw); b.sinYaw=sin(localYaw);
    const cross=b.x*b.cosYaw+b.z*b.sinYaw;
    const wave=sin(2.02*t-.011*cross+.004*b.y+b.phase);
    const ripple=sin(3.7*t-.023*cross-.016*b.z+.012*b.y+b.phase);
    const gust=sin(t*1.18+.016*b.y-.008*cross);
    b.wx=h*h*crown+b.flex*((3.8+rising*3.5)*wave+1.62*ripple+4.2*gust);
    b.wy=b.flex*((3.85+rising*1.65)*wave+1.6*ripple-.015*cross*breeze);
  }

  const m=pointer, px=m.x, py=m.y;
  const follow=1-exp(-dt*32);
  m.x+=(m.tx-m.x)*follow; m.y+=(m.ty-m.y)*follow;
  m.pressure+=((m.held?1:0)-m.pressure)*(1-exp(-9*dt));
  if(m.inside && dt>0) activeUntil=t+4.5;
  const dynamic=t<activeUntil;
  // The radial solver is needed for turns, not for the ordinary breeze.
  // Allow the slowest springs to settle before returning to the rest pose.
  if(abs(turn.velocity)>.015 || flow.pressure>.001) settleAt=t+5;
  const a=flow;
  if(t<settleAt) {
    flowing=true;
    if(dt>0) advanceFlow(t,dt);
  } else if(flowing) {
    flowing=false;
    for(const f of [a.distance,a.height,a.slip,a.omega,a.outward,a.rise]) f.fill(0);
    a.grip.fill(1);
  }
  if(!flowing && abs(turn.tilt)<.00001 && abs(turn.tiltSpeed)<.00001) {
    const {x,z}=tree, shade=response[0];
    const {A,B,C,wa,wb,wc}=shade;
    for(let i=0;i<bedStart;++i) {
      const b=joints[group[i]],j=3*i,u=10*i;
      const Z=z[i]*b.cosYaw-x[i]*b.sinYaw;
      const fx=flutter[u]*c1+flutter[u+1]*s1+flutter[u+2]*c2+flutter[u+3]*s2;
      const fy=flutter[u+4]*c3+flutter[u+5]*s3;
      const proj=4000/(4000-Z);
      a.depth[i]=Z;
      positions[j]=(x[i]*b.cosYaw+z[i]*b.sinYaw+b.wx+fx)*proj;
      positions[j+1]=650+(y[i]+b.wy+fy-650)*proj;
      positions[j+2]=(A[i]*wa+B[i]*wb+C[i]*wc)*
        (.96+flutter[u+6]*c4+flutter[u+7]*s4+flutter[u+8]*c5+flutter[u+9]*s5);
    }
  } else {
    for(let i=0;i<bedStart;++i) {
      const trail=response[lag[i]],b=joints[group[i]],j=3*i;
      const lead=a.parcel[i];
      const radius=a.radius[i]*trail.stretch+a.distance[lead], height=a.height[lead];
      const phi=a.azimuth[i]+b.yaw+trail.offset, slip=a.slip[lead];
      const grip=a.grip[lead],drift=a.turbulence[i];
      const tick=(phi+slip)*waveScale, n=floor(tick), t0=tick-n;
      const c=mix(cycle[(n+1024)&4095],cycle[(n+1025)&4095],t0);
      const s=mix(cycle[n&4095],cycle[(n+1)&4095],t0);
      const z1=radius*c;
      const Z=z1*trail.ct+(y[i]+height)*trail.st;
      const u=i*10;
      const fx=flutter[u]*c1+flutter[u+1]*s1+flutter[u+2]*c2+flutter[u+3]*s2;
      const fy=flutter[u+4]*c3+flutter[u+5]*s3;
      const X=radius*s+b.wx+fx;
      const Y=(y[i]+height)*trail.ct-z1*trail.st+b.wy+fy;
      const proj=4000/(4000-Z);
      const sx=X*proj,sy=650+(Y-650)*proj;
      const lit=trail.A[i]*trail.wa+trail.B[i]*trail.wb+trail.C[i]*trail.wc;
      const flicker=.96+flutter[u+6]*c4+flutter[u+7]*s4+flutter[u+8]*c5+flutter[u+9]*s5;
      const glint=(.69+.14*drift+.00036*Z)*flicker;
      a.depth[i]=Z;
      positions[j]=sx; positions[j+1]=sy;
      positions[j+2]=mix(glint,lit*flicker,grip);
    }
  }
  // Gusts at a launch point also act on the motes leaving it.
  if(dynamic) applyWind(t,dt,px,py,0,bedStart);
  atmosphere(t);
  if(dynamic) applyWind(t,dt,px,py,bedStart,view.count);
}

function atmosphere(t) {
  const {N,bedStart,attached,x,y,z,phase,life,drift}=tree;
  const current=.5+.5*sin(.63*t);
  const skyUnit=view.skyUnit ?? view.unit;
  const spanX=view.width/skyUnit,spanY=view.height/skyUnit;
  const skyRatio=skyUnit/view.unit;
  for(let i=bedStart;i<view.count;i++) {
    let X,Y,light,opacity=1,airWeight=1;
    if(i<attached) {
      const p=phase[i], f=drift[i];
      airWeight=f*(.85+.15*cosine(p));
      const r2=x[i]*x[i]+z[i]*z[i];
      const shelter=1/(1+r2/145000);
      const theta=air.angle*shelter*(.3+.7*f);
      const c=cos(theta), s=sin(theta);
      const blow=flow.wind*flow.wind*1.69*shelter;
      const dustAngle=phase[i]+flow.angle*.8;
      const xx=x[i]*c+z[i]*s+blow*137*sine(dustAngle);
      const zz=z[i]*c-x[i]*s+blow*137*cosine(dustAngle);
      const wave=.83*t-.008*xx-.004*zz;
      const dust=sine(.48*t+p);
      const eddy=(16+29*f)*sine(wave)+23*dust;
      const high=1+air.lift*shelter*(2.2+1.6*dust);
      const up=f*(8+7*cosine(wave+.009*zz)+9*cosine(p+t*.7))*high;
      const proj=4000/(4000-zz);
      X=(xx+f*eddy)*proj;
      Y=650+(y[i]+up+blow*(67+65*sine(6*p+t*1.8))-650)*proj;
      light=(.83+.11*dust+.1*cosine(wave+p))*(1+.38*air.lift*shelter);
    } else if(i<N) {
      const p=phase[i], v=t*life[i]+p/TAU, cycle=floor(v), u=v-cycle;
      const a=flights[i-attached];
      if(a.cycle!==cycle) emit(i,a,cycle);
      const age=u/life[i];
      airWeight=smooth(0,.65,age);
      const free=a.carry*(1-exp(-age/a.carry));
      const carry=a.drag>0 ? Math.log1p(a.drag*free)/a.drag : free;
      const cross=sine(.019*a.y+.006*a.x-t*1.18+u*3.6);
      const length=drift[i]*u;
      const land=tree.sink[i]*smooth(.035,.74,u);
      const xx=a.x+a.vx*carry+length*(.38+.63*current+.53*sine(p*11)+.21*cross);
      const zz=a.z+a.vz*carry+length*.23*sine(p+u*3.7);
      const h=a.y+a.vy*carry+length*(.045+.21*cosine(p*31)+.33*cross);
      const yy=mix(h,4+6*sine(t*.76+p),land);
      const proj=4000/(4000-zz);
      X=xx*proj;
      Y=650+(yy-650)*proj;
      light=.92+.14*sine(p*1.25+t*2.35);
      opacity=smooth(.016,.11,u)*(1-smooth(.51,.984,u));
    } else {
      // The distant field keeps its original distribution and drift.
      const p=phase[i], d=z[i];
      const h=x[i]+t*drift[i], v=y[i]+t*life[i];
      const ripple=.51*t+p;
      const q=h-floor(h),r=v-floor(v);
      X=(q-.5)*(spanX+370)+view.midX+(12+30*d)*sine(ripple)+18*sine(v*13+t*.41);
      Y=(r-.5)*(spanY+370)+view.midY+(10+24*d)*cosine(ripple*.78)+19*sine(q*12-t*.53);
      light=.82+.15*sine(.77*t+p)+.09*cosine(1.31*t+2*p);
      opacity=smooth(0,108,min(min(q,1-q)*(spanX+370),min(r,1-r)*(spanY+370)));
    }
    // One traveling current goes through airborne flecks, the root
    // cloud and nearby background points. It fades into the distance.
    const envelope=1/(1+(X*X+.33*Y*Y)/188000);
    const depth=i>=N ? z[i] : .5;
    const wake=envelope*(.4+depth)*airWeight;
    const wave=.68*t-.008*X+.011*Y;
    X+=wake*(16*sine(wave)+9*cosine(wave*.61+phase[i])+13*air.vortex*(depth-.28));
    Y+=wake*((7+air.lift*15)*cosine(wave*.73)+air.lift*22);
    if(i>=N && skyRatio!==1) {
      X=view.midX+(X-view.midX)*skyRatio;
      Y=view.midY+(Y-view.midY)*skyRatio;
    }
    buoyancy[i-bedStart]=airWeight;
    positions[3*i]=X;
    positions[3*i+1]=Y;
    positions[3*i+2]=light*opacity;
    coverage[i]=opacity;
  }
}

function applyWind(t,dt,px,py,from,to) {
  const {bedStart,phase,spring,mobility}=tree;
  const m=pointer;
  const mx=m.x-px, my=m.y-py;
  const distSq=mx*mx+my*my;
  const inverse=1/max(.000001,distSq);
  // The gust tightens during the turn, keeping the boughs visible.
  const turning=smooth(.18,1.86,abs(turn.velocity)+4*abs(turn.tiltSpeed));
  const radius=153+52*m.pressure*(1-turning);
  const invRad=1/(radius*radius);
  const velocity=1/sqrt(dt*dt+distSq/(1950*1950)+1e-9);
  const vX=mx*velocity, vY=my*velocity;
  const xMin=min(px,m.x)-radius, xMax=max(px,m.x)+radius;
  const yMin=min(py,m.y)-radius, yMax=max(py,m.y)+radius;
  const blowing=m.inside && dt>0;
  for(let i=from;i<to;i++) {
    const X=positions[3*i],Y=positions[3*i+1];
    // Most points lie outside the stroke and have no spring to settle.
    if(!buffeted[i] && (!blowing || X<=xMin || X>=xMax || Y<=yMin || Y>=yMax)) continue;
    let ax=0,ay=0,tug=0;
    // Use the nearest point of the entire swept segment, so a quick
    // stroke still catches everything between two animation frames.
    const sx=X+dx[i],sy=Y+dy[i];
    if(blowing && sx>xMin && sx<xMax && sy>yMin && sy<yMax) {
      const rx=sx-px, ry=sy-py;
      const k=clamp((rx*mx+ry*my)*inverse);
      const ex=rx-mx*k, ey=ry-my*k;
      const w=1-(ex*ex+ey*ey)*invRad;
      if(w>0) {
        const gust=sine(phase[i]+1.6*t);
        // As points move away from their bough, less wind catches them.
        // This soft limit prevents particles sticking to a fast pointer.
        const reach=150+56*gust;
        const pull=1+(dx[i]*dx[i]+dy[i]*dy[i])/(reach*reach);
        const wind=w*w*mobility[i]*(1+1.18*m.pressure)*(1-.54*turning)/pull;
        const curl=.82*sine(.026*X+.028*Y+2.7*t)+.55*sine(.039*Y-.017*X-1.8*t)+.3*gust;
        tug=wind*(9+4*gust);
        ax=wind*(670+16*ex-11*ey+595*curl)+tug*(1.48*vX-.40*vY*curl);
        ay=wind*(230+16*ey+11*ex+630*curl)+tug*(1.48*vY+.40*vX*curl);
        // A skim across the roots lofts the lightest particles. The
        // rising air fades gradually through the low background haze.
        if(i>=bedStart) {
          const loft=(1-smooth(4,165,abs(Y)))*buoyancy[i-bedStart];
          ay+=loft*tug*abs(vX)*(.31+.23*gust);
        }
      }
    }
    // Each particle has its own damped spring, anchored to the moving
    // bough. Integrating the drag implicitly also keeps long frames stable.
    if(tug || buffeted[i]) {
      buffeted[i]=1;
      const omega=spring[i], drag=1/(1+dt*(1.56*omega+.71*tug));
      vx[i]=(vx[i]+(ax-omega*omega*dx[i])*dt)*drag;
      vy[i]=(vy[i]+(ay-omega*omega*dy[i])*dt)*drag;
      dx[i]+=vx[i]*dt; dy[i]+=vy[i]*dt;
      if(dt>0 && !tug && abs(dx[i])+abs(dy[i])+.2*(abs(vx[i])+abs(vy[i]))<.002)
        buffeted[i]=dx[i]=dy[i]=vx[i]=vy[i]=0;
      positions[i*3]+=dx[i];
      positions[i*3+1]+=dy[i];
      positions[i*3+2]+=coverage[i]*min(.65,(abs(dx[i])+abs(dy[i]))*.006)*(1-.39*turning);
    }
  }
}
