// Build one tree in three dimensions, in units of 1/1000 of its height.
// A fixed seed keeps the same branch structure at every window size.
const airLimit=28672;
const lightSteps=12;
const responseSteps=64;

function growFir() {
  let seed = 265;
  function rnd() {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
    return (seed >>> 0) / 4294967296;
  }
  const between = (a,b) => mix(a,b,rnd());
  const bell = () => rnd()+rnd()+rnd()-1.5;
  const points = [];
  const joints = [];
  function joint(x,y,z,flex,phase) {
    joints.push({x,y,z,flex,phase,yaw:-0,prior:-0,extra:-0,wx:0,wy:0,cosYaw:1,sinYaw:0});
  }
  // Sample points as they grow. This independent stream keeps the shape of
  // each bough unchanged if the density of the cloud is adjusted.
  let sample=323;
  function dot(x,y,z,light,flex,kind=0) {
    sample=(Math.imul(sample,1664525)+1013904223)>>>0;
    if(sample/4294967296>=(kind===4 ? .98 : kind===2 ? .80 : kind===1 ? .64 : .32)) return;
    points.push({x,y,z,light,flex,kind,j:joints.length-1});
  }
  const axis = y => 3.5*sin(y*.013) + 2.4*sin(y*.028)*y*.001;

  // The leader, a lightly fluted stem, and the flare at the base.
  for (let i=0; i<200; ++i) {
    const h=i*5, t=h*.001, r=31.8*(1-t)**1.65+1.32+19.2*exp(-h/33.5);
    joint(axis(h),h,0,t*.22,0);
    for (let k=0;k<9+19*(1-t);++k) {
      const a = TAU*rnd(), y=h+rnd()*5;
      const R = r*(.93+.08*sin(10*a+y*.008)+.16*bell());
      dot(axis(y)+R*cos(a),y,R*sin(a),between(.14,.50)*(.81-.30*cos(a)),.07,4);
    }
  }

  const stemEnd=points.length;
  // Irregular whorls. Each entry is [height, spread, number of primary limbs].
  const tiers = [
    [186,308,8], [248,329,10], [304,289,8], [360,278,9], [420,257,9],
    [481,239,8], [534,203,8], [582,191,9], [631,167,7], [676,151,7],
    [719,125,7], [758,111,7], [791,98,7], [825,75,6], [860,66,6],
    [890,52,5], [915,37,5], [944,25,5], [966,13,4]
  ];
  for (let layer=0; layer<tiers.length; layer++) {
    const [h, radius, count]=tiers[layer];
    const rotation=(.19+layer*2.39996)+rnd()*.34;
    for (let b=0; b<count; b++) {
      const angle=rotation+(b+bell()*.34)*TAU/count;
      const c=cos(angle), s=sin(angle);
      const start=h+between(-1,1)*(5+.036*radius);
      const length=radius*between(.89,1.095);
      const age=clamp((1000-h)/800);
      const sag=between(.21,.36)*age + .158;
      const lift=between(.11,.19)+.65*(1-age)**4;
      const bend=bell()*.22;
      const phase=between(-1.2,1.2);
      const strength=between(.70,1.16)*(.82+.26*s+.018*c);
      const offset=axis(start);
      const steps=Math.round(4+length/11.7);
      function site(u) {
        const a=length*u, side=a*(bend*u+.013*sin(u*8+angle));
        return {
          x:offset+a*c-side*s, z:a*s+side*c,
          y:start+length*(-sag*(u*.82+.18*u*u)+lift*u**3.7 + .017*sin(u*9+angle)*u)
        };
      }
      // A lateral twig fans out from the spine. Its smaller sprays hold the points.
      function twig(p,u,side,size,forward,up) {
        const lateral=side*sqrt(1-forward*forward);
        const dx=(c*forward-s*lateral)*size, dz=(s*forward+c*lateral)*size;
        const dy=size*up, hook=between(.13,.37)*size;
        const width=between(.65,1.3);
        const shoots=Math.ceil(2+size/7.9);
        const light=strength*(.24+.87*u**1.14)*between(.62,1.23);
        for (let n=0;n<shoots;++n) {
          const v=(n+rnd()*.78)/shoots, tip = n===shoots-1;
          const qx=p.x+dx*v, qz=p.z+dz*v;
          const qy=p.y+dy*v+hook*v*v;
          const sign=(n%2?1:-1)*side;
          const spread=(tip? .12:between(.35,1.16))*sign;
          const l=(.38+.65*rnd())*(5+sqrt(size)*2.38)*(1.1-v*.44);
          const lx=(dx-spread*dz)/size*l;
          const lz=(dz+spread*dx)/size*l;
          const ly=l*between(-1.43,.68)+hook*v*.18;
          const shade=light*(.52+.68*v+max(0,up)*.16);
          const dots=(3+l*.66)*width;
          for(let k=0;k<dots;++k) {
            const w=rnd();
            const fluff=(1.7+2.7*rnd())*(1.15-w*.39)*(1+4*(rnd()**9));
            dot(qx+lx*w+fluff*bell(), qy+ly*w+fluff*bell()+1.7*w*w,
                qz+lz*w+fluff*bell(), shade*(.63+.66*w),.23+.48*u+.28*v);
          }
        }
      }
      for(let i=0;i<=steps;++i) {
        const u=i/steps, p=site(u);
        joint(p.x,p.y,p.z,.18+.82*u,phase);
        // Speckled branch wood between the young shoots.
        for(let k=0;k<4;++k) {
          const w=site((i+rnd()*.87)/(steps+1));
          dot(w.x+bell()*2,w.y+bell()*2,w.z+bell()*2,.08+.18*u,.12+.23*u,1);
        }
        if (i===steps) {
          twig(p,1,1,between(.75,1.1)*(10+.046*length),.995,between(.16,.63));
          continue;
        }
        if(u<.13 && rnd()>.24) continue;
        const fan = (9+length*.183)*(1.15-.67*u)*(1-.25*u**4);
        const pitch = (-.12*age-.19)+.34*u*u+.61*(1-age)**3;
        for(let side=-1;side<=1;side+=2) {
          if (rnd() < .085) continue;
          const t=(i+.7*rnd())/steps;
          twig(site(t),t,side,fan*between(.59,1.34),between(.23,.77)+.13*u,
              pitch+between(-.42,.13));
        }
        if (rnd() < .55) {
          twig(p,u,1,fan*between(.39,.83),between(.83,.995),pitch+between(.08,.67));
        }
      }
    }
  }
  for (let i=0;i<75;++i) {
    const h=924+i;
    joint(axis(h),h,0,.8,0);
    for(let k=0;k<7;++k) {
      const a=rnd()*TAU, u=rnd(), r=(9-(i/75)*6)*u;
      dot(axis(h)+cos(a)*r,h+u*9,sin(a)*r,between(.34,1.1),.67);
    }
  }

  // Leave a little more space for the taper of the exposed trunk.
  const lift=26;
  for(let i=stemEnd;i<points.length;i++)
    points[i].y+=lift*(1-points[i].y*.001);
  for(let i=200;i<joints.length;i++)
    joints[i].y+=lift*(1-joints[i].y*.001);

  // Narrow, broken ridges of bark follow the stem into the root flare.
  // Use a second seed to leave the layout of the branches unchanged.
  const savedSeed=seed;
  seed=811;
  const ridges=55;
  for(let j=0;j<ridges;j++) {
    const a=TAU*(j+rnd()*.8)/ridges;
    const side=between(.74,1.11), height=between(93,325);
    const glint=between(.13,.46)*(.85-.26*cos(a));
    for(let n=0;n<78;n++) {
      const y=height*rnd()**1.21;
      const angle=a+.09*sin(y*.033+a)+.045*bell();
      const r=(33.1-.036*y+36.5*exp(-y/20))*side;
      points.push({x:axis(y)+r*cos(angle)+bell(),y,z:r*sin(angle),light:glint*(.64+.53*rnd()),
                   flex:.055,kind:4,j:floor(y/5)});
    }
  }
  seed=savedSeed;

  // The root flare opens into a deep, loose bed. Heights and focus grow
  // more varied as the points spread away from the foot of the tree.
  const bedStart=points.length;
  joint(0,0,0,0,0);
  for (let i=0;i<5100;++i) {
    const t=rnd(), r=11+630*t**1.48, a=rnd()*TAU;
    const x=r*cos(a), z=r*sin(a)*.72;
    const y=bell()*(2.7+.024*r)+rnd()**5*(8+.085*r);
    dot(x,y,z,(1-t*.67)*between(.14,.54),.12+.56*rnd(),2);
  }

  // Keep the tree's distribution independent of the surrounding haze.
  const core=points.length, shed=[];
  for(let i=0;i<core*.112;++i) {
    const origin=floor(rnd()*core), p=points[origin];
    if(p.kind===1 || p.kind===4) continue;
    shed.push({...p,origin,light:.54+p.light*.56,flex:between(.68,1),kind:3});
  }
  const barkSeed=seed;
  seed=11207;
  for(let i=0;i<4440;i++) {
    const spread=rnd(), a=TAU*rnd(), r=65+1110*spread**1.23;
    const x=cos(a)*r, z=sin(a)*r*.73;
    const h=bell()*(6+.024*r)+rnd()**3*(90+.12*r);
    const weight=(.8+.2*bell())*(1-.72*spread**2);
    points.push({x,y:h,z,light:weight*between(.05,.34),flex:.45+.55*rnd(),
                 kind:2,j:joints.length-1});
  }
  seed=barkSeed;
  const attached=points.length;
  const source=Uint32Array.from(shed,p=>p.origin);
  for(const p of shed) points.push(p);

  const N=points.length, capacity=N+airLimit;
  const array=()=>new Float32Array(capacity);
  const x=array(),y=array(),z=array(),flex=array(),group=new Uint16Array(N);
  const phase=array(),mobility=array(),spring=array(),drift=array(),life=array();
  const style=new Float32Array(2*capacity);
  // Fix focus per particle so flutter and rotation do not make it flicker.
  // Store the squared spread in CSS pixels for both rendering paths.
  const softness=array();
  const lag=new Uint8Array(N);
  const sink=array();
  for(let i=0;i<N;++i) {
    const p=points[i], loose=p.kind===3, wood=p.kind===1, stem=p.kind===4;
    x[i]=p.x; y[i]=p.y; z[i]=p.z;
    group[i]=p.j; flex[i]=p.flex;
    phase[i]=rnd()*TAU;
    const free=rnd();
    mobility[i]=p.flex*(.24+.85*free+.8*free**6);
    spring[i]=between(4.5,6.1)+2*(1-free)-1.1*p.flex;
    if(!stem && !wood && i<bedStart) {
      // Most needles follow closely. A lighter fraction can trail well
      // behind their twig, especially at the flexible end of a branch.
      const looseEnd=(.2+.8*flex[i])*(.04+.21*free+.75*free**3);
      lag[i]=min(responseSteps-1,floor((responseSteps-1)*looseEnd));
    }
    if (loose) {
      life[i]=between(.17,.39);
      drift[i]=between(29,119)+rnd()**2*252;
      // Some motes roll off the underside of lower limbs and reach
      // the ground. Lighter ones stay aloft with the larger air current.
      sink[i]=(1-smooth(185,410,y[i]))*smooth(.6,.91,free);
    }
    if(!wood && !stem) {
      const airborne=i>=bedStart;
      const from=airborne ? .76 : .88;
      if(free>from) {
        const u=(free-from)/(1-from);
        const spread=airborne ? .46+.75*u : .38+.46*u;
        softness[i]=spread*spread;
      }
    }
    const spark=rnd()**4;
    const size=between(.30,.59)+spark*.61+rnd()**14*.48;
    // Keep the extra needles resolvable even where the tips overlap.
    const exposure=stem ? 1.32 : wood ? 1.96 : loose ? .84 : p.kind===2 ? .85 : .965;
    style[2*i]=p.light*exposure*between(.48,1.24)*(.87+spark*.46);
    style[2*i+1]=size*(p.kind===0 ? .93 : 1);
    if(i>=bedStart && i<attached) {
      const depth=clamp(.5+p.z/1520);
      const blur=free>.994;
      if(blur) softness[i]=1.85*1.85;
      const range=sqrt(p.x*p.x+p.z*p.z);
      const exterior=smooth(12,360,range);
      const focus=blur ? 1.05+depth*.82 : .40+.37*depth**2+.37*spark;
      style[2*i+1]=mix(size,focus,.34+.66*exterior);
      const exposed=smooth(21,158,range);
      style[2*i]*=(blur ? .35 : .78+.29*exterior)*(.92+.27*depth);
      drift[i]=(.045+.955*exposed)*(.28+.72*free);
      mobility[i]=.025+exposed*(.19+.74*p.flex+.2*free);
      spring[i]=4.3+1.55*(1-free);
    }
  }

  // White motes at different focus distances surround the entire tree.
  // Their own seed keeps density and placement independent of the tree.
  seed=1799;
  for(let i=N;i<capacity;++i) {
    x[i]=rnd(); y[i]=rnd();
    const depth=z[i]=rnd();
    phase[i]=TAU*rnd();
    drift[i]=between(.5,1.42)*(.0035+.016*depth);
    life[i]=between(-.009,.004)*(.38+depth);
    mobility[i]=.26+depth*.82;
    spring[i]=between(3.7,5.2);
    const hot=rnd()**3;
    const blur=depth>.996;
    if(depth>.80) {
      const spread=blur ? 2.15 : .55+.76*smooth(.80,1,depth);
      softness[i]=spread*spread;
    }
    style[2*i]=blur ? between(.075,.19) : (.11+.52*hot)*(.55+.69*depth);
    style[2*i+1]=blur ? between(1.22,1.86) : .41+.39*depth**2+.34*hot;
  }

  // Cache the depth and sky-light exposure from around the tree. Blending
  // neighboring views keeps the lighting coherent through a full rotation.
  const side=192;
  const view=new Float32Array(side*side), sky=new Float32Array(side*side);
  const depth=new Float32Array(attached), altitude=new Float32Array(attached);
  const cameraCell=new Uint16Array(attached), sunCell=new Uint16Array(attached);
  function visible(map,cell,front,scale) {
    let sum=0;
    for(let j=-1;j<=1;j++) {
      const base=cell+j*side;
      for(let k=-1;k<=1;k++) sum+=1/(1+max(0,map[base+k]-front)*scale);
    }
    return sum/9;
  }
  function lighting(angle) {
    const values=new Float32Array(attached);
    view.fill(-1000); sky.fill(-1000);
    const c=cos(angle),s=sin(angle);
    for(let i=0;i<bedStart;++i) {
      const X=x[i]*c+z[i]*s, Z=z[i]*c-x[i]*s;
      const a=floor(96+X*.177)+side*floor(8+y[i]*.174);
      const b=floor(96+Z*.177)+side*floor(70+(.80*X+.60*y[i])*.171);
      cameraCell[i]=a; sunCell[i]=b;
      depth[i]=Z;
      altitude[i]=-.60*X+.80*y[i];
      view[a]=max(view[a],Z); sky[b]=max(sky[b],altitude[i]);
    }
    for(let i=0;i<bedStart;++i) {
      const kind=points[i].kind;
      const near=visible(view,cameraCell[i],depth[i],.018);
      const above=visible(sky,sunCell[i],altitude[i],.026);
      let shade=(.14+1.06*near*sqrt(near))*(.68+.51*above);
      if(kind===4) {
        const exposed=1-smooth(99,230,y[i]);
        const ridge=.74+.28*depth[i]/max(10,35.6-.027*y[i]+18.7*exp(-y[i]/20));
        shade=mix(.71*shade,ridge,exposed);
      }
      values[i]=shade;
    }
    return values;
  }
  const shades=Array.from({length:lightSteps},(_,i)=>lighting(i*TAU/lightSteps));
  return {N,capacity,bedStart,attached,source,lag,sink,x,y,z,flex,group,phase,mobility,spring,drift,life,joints,style,softness,shades};
}

const tree = growFir();
