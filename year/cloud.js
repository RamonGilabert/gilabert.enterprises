// Scene units are relative to the height of the figures.
export const STRIDE = 10;
export const clamp = x => Math.max(0, Math.min(1, x));
export const smooth = x => { x = clamp(x); return x*x*(3-2*x) };

export function randomSource(seed) {
  let state=seed|0;
  return () => {
    state=(Math.imul(state,1664525)+1013904223)|0;
    return (state>>>0)/4294967296;
  };
}

// A single, tapered brush stroke for each digit. Each cubic is sampled by
// length, so the particle density doesn't jump at the control points.
// Columns are x, y, lateral radius and distance from the focal plane.
const strokes=[
  [
    [-.692,.215,.011,.014],
    [-.676,.538,.067,.045],[-.192,.601,.121,-.04],[-.192,.27,.112,.015],
    [-.192,.026,.097,.057],[-.517,-.129,.034,-.051],[-.699,-.444,.021,-.005],
    [-.498,-.356,.136,.08],[-.195,-.529,.092,-.026],[-.072,-.36,.013,.032]
  ],[
    [-.019,.351,.015,-.037],
    [.152,.533,.132,.05],[.345,.394,.096,-.046],[.655,.467,.026,.012],
    [.485,.232,.057,-.018],[.272,-.082,.139,.095],[.172,-.46,.049,.003]
  ]
];
// These paths pick up the brush at the shoulders and tips of the digits.
// The outside of each stroke opens toward the long axis of the screen.
// Its origin stays attached to the same part of the figure in both views.
const currents = [
  {
    count: 65100, light: .79, tint: -.27,
    wide: [
      [-.51,.435,.048,.01],[-.88,.27,.091,-.1],[-.785,-.19,.24,-.24],[-1.15,-.31,.234,-.15],
      [-1.65,-.48,.29,-.04],[-2.06,.02,.4,-.54],[-2.66,-.13,.37,-.3]
    ],
    tall: [
      [-.51,.435],[-.88,.27],[-.88,-.27],[-.77,-.57],
      [-.52,-1.34],[.19,-1.19],[.24,-2.65]
    ]
  },
  {
    count: 59700, light: .81, tint: .24,
    wide: [
      [.26,.432,.066,.004],[.66,.405,.088,-.07],[.77,.68,.246,-.19],[1.164,.51,.223,-.35],
      [1.68,.275,.26,-.14],[1.82,-.26,.39,.01],[2.67,.24,.25,-.23]
    ],
    tall: [
      [.26,.432],[.66,.405],[.7,.94],[.31,1.24],
      [.07,1.59],[-.37,1.71],[-.55,2.7]
    ]
  },
  {
    count: 33000, light: .44, tint: .2,
    wide: [
      [-.175,.235,.045,.02],[-.3,.65,.29,-.21],[-.83,.5,.23,-.27],[-1.16,.71,.26,-.19],
      [-1.73,1.16,.38,-.28],[-1.89,.7,.35,-.29],[-2.67,.94,.33,-.36]
    ],
    tall: [
      [-.175,.235],[-.22,.71],[-.82,.9],[-.7,1.43],
      [-.57,2.03],[.52,2.26],[.41,2.74]
    ]
  },
  {
    count: 34400, light: .54, tint: -.17,
    wide: [
      [.32,-.14,.05,.023],[.035,-.79,.15,-.28],[.79,-.67,.37,-.29],[1.3,-.55,.29,-.31],
      [1.82,-.42,.34,-.07],[1.97,-.68,.25,-.03],[2.68,-.65,.29,-.28]
    ],
    tall: [
      [.32,-.14],[.065,-.74],[.7,-.76],[.63,-1.41],
      [.57,-1.94],[-.09,-2.13],[-.45,-2.68]
    ]
  }
];

function resample(path) {
  const arc=[{len:0,p:path[0]}];
  for(let i=0;i<path.length-1;i+=3) {
    for(let s=1;s<=150;s++) {
      const t=s/150,u=1-t;
      const p=path[i].map((x,j)=>u*u*u*x+3*u*u*t*path[i+1][j]+3*u*t*t*path[i+2][j]+t*t*t*path[i+3][j]);
      const prev=arc[arc.length-1];
      arc.push({len:prev.len+Math.hypot(p[0]-prev.p[0],p[1]-prev.p[1]),p});
    }
  }
  const len=arc[arc.length-1].len;
  let index=1;
  const samples=Array.from({length:4097},(_,i)=>{
    const at=i*len/4096;
    while(index+1<arc.length && arc[index].len<at) index++;
    const a=arc[index-1],b=arc[index],t=(at-a.len)/(b.len-a.len);
    return a.p.map((x,j)=>x+(b.p[j]-x)*t);
  });
  for(let i=0;i<samples.length;i++){
    const a=samples[Math.max(0,i-24)],b=samples[Math.min(4096,i+24)];
    const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
    samples[i].push(-dy/l,dx/l);
  }
  return samples;
}

// A displacement field with independent, overlapping scales of detail.
// A small tile is sampled at different speeds and angles for each layer.
export function makeField(seed=531) {
  const rand=randomSource(seed);
  const grid=new Float32Array(256*256);
  for (const [period,gain] of [[16,.77],[8,.38],[4,.17],[2,.065],[1,.018]]) {
    const n=256/period,mask=n-1;
    const values=Float32Array.from({length:n*n},()=>2*rand()-1);
    for(let j=0;j<256;j++) {
      const v=j/period,y=Math.floor(v),a=smooth(v-y);
      for(let i=0;i<256;i++){
        const u=i/period,x=Math.floor(u),b=smooth(u-x);
        const first=values[y*n+x]*(1-b)+values[y*n+((x+1)&mask)]*b;
        const second=values[((y+1)&mask)*n+x]*(1-b)+values[((y+1)&mask)*n+((x+1)&mask)]*b;
        grid[j*256+i] += gain*(first*(1-a)+second*a);
      }
    }
  }
  return grid;
}
export function sample(grid,x,y) {
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  const s=i&255,t=(i+1)&255,r=(j&255)<<8,b=((j+1)&255)<<8;
  return (grid[r+s]*(1-u)+grid[r+t]*u)*(1-v)+(grid[b+s]*(1-u)+grid[b+t]*u)*v;
}

export function cloud(small=false, software=false, seed=72819) {
  const density=software ? .3 : small ? .68 : 1;
  const fiberDensity=software ? Math.sqrt(density) : density;
  const rand=randomSource(seed),jitter=()=>rand()+rand()+rand()-1.5;
  const field=makeField(seed+712);
  const noise=(x,y)=>sample(field,x,y);
  // Less dense devices get larger motes, preserving the light in each wisp.
  const airDensity=software ? .19 : small ? .51 : 1;
  const airCount=Math.round(177000*airDensity);
  const data=new Float32Array((Math.ceil(440000*density)+airCount)*STRIDE);
  let length=0;
  // xyz, grain size, luminance, colour temperature, freedom to drift,
  // detail mask and a two-dimensional offset for tall screens.
  function pushGrain(x,y,z,size,value,tone,loose,dx=0,dy=0) {
    data[length]=x;data[length+1]=y;data[length+2]=z;
    data[length+3]=size;data[length+4]=value;data[length+5]=tone;
    data[length+6]=loose;
    data[length+7]=length%(STRIDE*3)===0 ? 1 : 0;
    data[length+8]=dx;data[length+9]=dy;
    length+=STRIDE;
  }
  const paths=strokes.map(resample);
  for(const [index,path] of paths.entries()) {
    let remaining=Math.round((index?54500:68400)*density);
    while(remaining>0) {
      // Neighbouring grains follow the same strand, with intermittent
      // breaks and a second population free to diffuse off its edges.
      const vapor=rand()<.435;
      const span=.027+.63*rand()**1.8;
      const origin=rand()*(1+span)-span;
      const n=Math.max(2,Math.ceil(span*(vapor ? 285 : 790)*fiberDensity));
      const bundle=rand()*2-1;
      const radius=.45+1.1*rand();
      const f=rand()*240;
      const tone=jitter()*1.34;
      const base=rand()**2;
      const spread=vapor ? .024+.096*rand()**2 : .0007+.009*rand()**3;
      const strandLight=(.53+1.1*base)*(vapor ? .79 : 1);
      const loose=vapor ? .42+rand() : rand()*.32;
      for(let j=0;j<n && remaining>0;j++) {
        const s=(j+rand())/n,u=origin+s*span;
        if(u<0||u>1)continue;
        const [px,py,width,z0,nx,ny]=path[Math.round(4096*u)];
        const layer=radius*.59*noise(48*u,f)+.97*bundle;
        const side=width*(layer+.48*noise(u*52,133+layer*13+index*81)
          +.18*noise(u*93,layer*4+f));
        const z=z0+width*(.89*noise(f+52,66*u)+.52*layer)+jitter()*spread;
        const end=1-smooth(Math.min(u,1-u)*7.5);
        const slip=.027*end*layer;
        const x=px+nx*side+jitter()*spread-ny*slip;
        const y=py+ny*side+jitter()*spread+nx*slip;
        const fade=.16+.84*smooth(Math.min(s,1-s)*4.5);
        const edge=.25+.75*smooth(Math.min(u,1-u)*18);
        const size=1.13+.91*rand()+2.13*rand()**10;
        const value=.68*strandLight*fade*edge*(.47+rand())*(1.02+.46*noise(92*u,f+10));
        pushGrain(x,y,z,size,value,tone,loose+rand()*.012);
        remaining--;
      }
    }
  }
  // The wisps turn away from the contour in thin, folded sheets. Points
  // near a fold fall close together in projection, creating a rim of light.
  for(const path of paths) {
    for(let k=0;k<12;k++) {
      const row=rand()*250;
      const side=rand()<.5?1:-1;
      const depth=jitter()*.18;
      const width=.12+rand()*.23;
      const start=rand()*.76;
      const span=.16+rand()*.45;
      const tone=jitter()*1.69;
      const light=.33+.22*rand();
      for(let j=0;j<Math.round(3833*density);j++){
        const s=rand(),v=rand();
        const u=start+(s-.14)*span;
        if(u>=1||u<0)continue;
        const [px,py,w,z0,nx,ny]=path[Math.round(4096*u)];
        const a=noise(24*s,row+10*v);
        const b=noise(42*s+8*a,row+15*v);
        const c=noise(56*s+12*b,row+33*v);
        const ripple=width*(.32*a+.13*b+.052*c);
        const radius=side*(w*.61+width*(.59*v+.16*v*v)+ripple);
        const slide=v*width*(.23+.46*a+.22*b);
        const z=z0+depth*v+.1*a+.2*w*v;
        const x=px+nx*radius-ny*slide+.0019*jitter();
        const y=py+ny*radius+nx*slide+.0019*jitter();
        const fade=smooth(4*Math.min(s,1-s))*smooth((1-v)*1.3);
        const brightness=light*(.34+rand())*fade*(.77+.72*c);
        pushGrain(x,y,z,1.16+1.6*rand()**4,brightness,tone,.25+v*.78);
      }
    }
  }
  // Frayed edges join the dense strokes to the wider currents.
  for(const path of paths) {
    for(let i=0;i<Math.round(61*density);i++) {
      const along=rand(),polarity=rand()<.5?1:-1;
      const span=.29+.58*rand();
      const depth=.25*jitter(), origin=rand()*230;
      const tone=jitter()*1.55;
      const size=.71+rand()*.63;
      const width=.002+.036*rand()**2;
      for(let j=0;j<207;j++){
        const s=(j+rand())/207;
        const u=clamp(along+s*polarity*span*.42);
        const [px,py,,z0,nx,ny]=path[Math.round(4096*u)];
        const dx=noise(origin,s*36+depth*18);
        const dy=noise(origin+12,s*25)*.37;
        const push=s*(.38+span)*(.41+.37*dx);
        const x=px+nx*push+.11*s*dx+jitter()*width;
        const y=py+ny*push+s*dy+jitter()*width;
        const z=z0+depth+s*.08*dx;
        const fade=smooth(1-s)*(.45+.55*rand());
        pushGrain(x,y,z,size*(.82+.58*rand()),fade*.49,tone,.42+s*.63+rand()*.012);
      }
    }
  }
  const objectCount=length/STRIDE;
  // Sample the currents in short overlapping filaments. Shared folds
  // concentrate light in fine lines, while loose fibres soften the edges.
  for(const current of currents) {
    const wide=resample(current.wide), tall=resample(current.tall);
    let remaining=Math.round(current.count*density);
    while(remaining>0) {
      const along=rand()**1.6*.95-.15;
      const span=.18+rand()**1.5*.49;
      const row=rand()*217, band=jitter()*.87;
      const diffusion=rand()**2.21;
      const width=.003+.06*diffusion;
      const n=Math.ceil((span*929+38)*fiberDensity);
      const tint=current.tint+jitter()*.98;
      const light=current.light*(.23+.72*rand()**2);
      const loose=.25+.65*diffusion+.09*rand();
      for(let j=0;j<n && remaining>0;j++) {
        const s=(j+rand())/n,u=along+s*span;
        if(u<0) continue;
        if(u>=1) break;
        const idx=Math.round(u*4096);
        const [px,py,w,z0,nx,ny]=wide[idx];
        const [tx,ty,tnx,tny]=tall[idx];
        const layer=band+.24*noise(63*u,row);
        const m=noise(63*u+4*layer,94+layer*13);
        const q=noise(121*u+13*m,124+layer*9);
        const fold=w*(.83*layer+.62*m+.18*q)+width*jitter();
        const slip=.038*q+width*jitter();
        const x=px+nx*fold-ny*slip, y=py+ny*fold+nx*slip;
        const z=z0+w*(.41*layer+.51*noise(54*u,row+23))+.3*width*jitter();
        const fade=smooth(Math.min(s,1-s)*4.2)*smooth(u*11)*smooth(5*(1-u));
        const value=light*fade*(.39+rand())*(.87+.34*q+.29*m);
        const size=1.27+.99*rand()+1.62*rand()**9;
        pushGrain(x,y,z,size,value,tint,loose+.11*u,
          tx+tnx*fold-tny*slip-x,ty+tny*fold+tnx*slip-y);
        remaining--;
      }
    }
  }
  // The finest dust extends beyond the viewport in every direction.
  // Its positions are stored relative to the frame, so the same number
  // of grains remains in view on a tall phone and on a wide display.
  const airStart=length/STRIDE;
  const grain=Math.sqrt(density/airDensity);
  let remaining=airCount;
  while(remaining>0) {
    const row=rand()*240;
    const px=rand()*2.68-1.34, py=rand()*2.68-1.34;
    const layer=rand()-.54;
    const z=layer*.99-.21;
    const lengthScale=.035+.69*rand()**1.8;
    const fog=rand()<.52;
    const width=fog ? .083+.21*rand() : .002+.085*rand()**2;
    const tint=jitter()*1.14;
    const opacity=(.21+.53*rand()**1.74)*(fog ? .83 : 1);
    const count=Math.ceil((fog ? 48 : 335)*lengthScale*airDensity);
    for(let i=0;i<count && remaining>0;i++,remaining--) {
      const along=(i+rand())/count;
      const x=px+lengthScale*(along-.5);
      const y=py+.23*(x-px)+.18*noise(x*21,row)+.07*noise(x*46,row+74);
      const a=noise(17*x+12*layer,13*y);
      const b=noise(21*y+7*a,11*x+17*layer+73);
      const r=rand();
      const depth=z+width*jitter()+.13*b;
      const size=(1.03+.87*rand()+2.1*r**9)*grain;
      const value=opacity*(.34+rand())*(.87+.34*a+.37*b)*(.45+.55*smooth(Math.min(along,1-along)*5));
      pushGrain(x+.29*b+width*jitter(),y+.21*a+width*jitter(),depth,size,value,tint,.37+.6*rand());
      data[length-STRIDE+7]+=2;
    }
  }
  return {data:data.subarray(0,length),objectCount,airStart,density,field};
}
