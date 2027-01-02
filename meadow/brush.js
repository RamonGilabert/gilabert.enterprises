// The meadow's editable ground. Coordinates are in plots, before projection.
// Ponds, paving, earth and height share a sparse lattice. A gesture owns
// only the blocks it actually touches, so undo can share everything else.
(() => {
'use strict';
const step=24, side=16, pixels=side*side;
const address=(x,z)=>((z>>4)+256)*512+(x>>4)+256;
const offset=(x,z)=>4*((z&15)*side+(x&15));
const packed=new WeakMap(),extents=new WeakMap();
const clamp=v=>Math.max(0,Math.min(1,v));
const smooth=v=>{v=clamp(v);return v*v*(3-2*v);};

// Run-length encode each plane separately. An empty channel costs a bit,
// solid interiors compress to a few bytes, and edges retain full precision.
function encode(block){
 if(packed.has(block))return packed.get(block);
 const out=[0];
 for(let c=0;c<4;c++){
  let i=c;
  while(i<block.length&&!block[i])i+=4;
  if(i===block.length)continue;
  out[0]|=1<<c;
  for(i=c;i<block.length;){
   let n=1;
   while(n<128&&block[i+4*n]===block[i])n++;
   if(n>=3){out.push(127+n,block[i]);i+=4*n;continue;}
   const start=i;
   do{i+=4;}while(i<block.length&&i-start<512&&
       (block[i]!==block[i+4]||block[i]!==block[i+8]));
   out.push((i-start)/4-1);
   for(let k=start;k<i;k+=4)out.push(block[k]);
  }
 }
 const data=out[0]?btoa(String.fromCharCode(...out)):'';
 packed.set(block,data);
 return data;
}
function decode(data){
 if(typeof data!=='string'||!data.length||data.length>3000)throw Error('Invalid ground');
 const src=atob(data),block=new Uint8Array(pixels*4);
 let at=1;
 for(let c=0;c<4;c++)if(src.charCodeAt(0)&(1<<c)){
  for(let i=0;i<pixels;){
   const run=src.charCodeAt(at++),n=(run&127)+1;
   if(i+n>pixels||at>=src.length)throw Error('Truncated ground');
   for(let j=0;j<n;j++)block[4*(i++)+c]=src.charCodeAt(run>=128?at:at++);
   if(run>=128)at++;
  }
 }
 if(at!==src.length)throw Error('Invalid ground length');
 packed.set(block,data);
 return block;
}
function bounds(area,x,z,r){
 if(!area)return {x0:x-r,x1:x+r,z0:z-r,z1:z+r};
 area.x0=Math.min(area.x0,x-r);area.x1=Math.max(area.x1,x+r);
 area.z0=Math.min(area.z0,z-r);area.z1=Math.max(area.z1,z+r);
 return area;
}

class Drawing {
 constructor(from){
  this.blocks=new Map(from?.blocks);
  this.walls=from?.walls||[];
  this.owned=new Set();
  this.material=!!from?.material;
  this.area=null;
 }
 static intersects(line,left,back,right,front){
  let box=extents.get(line);
  if(!box){
   let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
   for(let i=0;i<line.length;i+=2){
    x0=Math.min(x0,line[i]);x1=Math.max(x1,line[i]);
    z0=Math.min(z0,line[i+1]);z1=Math.max(z1,line[i+1]);
   }
   box={x0,x1,z0,z1};extents.set(line,box);
  }
  return box.x0<=right&&box.x1>=left&&box.z0<=front&&box.z1>=back;
 }
 static load(data){
  const ink=new Drawing();
  if(!data)return ink;
  if(!Array.isArray(data.blocks)||data.blocks.length>10000||!Array.isArray(data.walls))throw Error('Invalid drawing');
  for(const [key,value] of data.blocks){
   if(!Number.isInteger(key)||key<0||key>=512*512)throw Error('Invalid address');
   const block=decode(value);
   ink.blocks.set(key,block);
   if(!ink.material&&block.some((v,i)=>v&&i%4!==3))ink.material=true;
  }
  let total=0;
  for(const line of data.walls){
   if(!Array.isArray(line)||line.length<4||line.length%2||(total+=line.length)>500000||
      !line.every(v=>Number.isFinite(v)&&Math.abs(v)<=40))throw Error('Invalid wall');
   ink.walls.push(line);
  }
  return ink;
 }
 save(){
  const blocks=[];
  for(const [key,block] of this.blocks){
   const text=encode(block);
   if(text)blocks.push([key,text]);
  }
  return {blocks,walls:this.walls.map(line=>line.map(v=>Math.round(v*4096)/4096))};
 }
 touch(x,z,r){
  this.area=bounds(this.area,x,z,r);
 }
 // Signed distance to the bank. Negative space is just as important as
 // the submerged part, since the grass falls away before the water line.
 read(x,z,c){
  const i=Math.floor(x*step),j=Math.floor(z*step);
  return this.blocks.get(address(i,j))?.[offset(i,j)+c]||0;
 }
 // Estimate the nearest bank only when a tap or a sustained hold needs
 // it. The signed edge gives sub-cell precision for small adjustments.
 bankDistance(x,z,limit){
  if(this.read(x,z,0)<128)return 0;
  let nearest=limit;
  for(let i=0;i<16;i++){
   const a=i*Math.PI/8,dx=Math.cos(a),dz=Math.sin(a);
   for(let r=.18;r<nearest+.18;r+=.18){
    const u=(Math.floor((x+r*dx)*step)+.5)/step;
    const v=(Math.floor((z+r*dz)*step)+.5)/step;
    const value=this.read(u,v,0);
    if(value>199)continue;
    nearest=Math.min(nearest,Math.hypot(u-x,v-z)+(value-128)/310);
    break;
   }
  }
  return Math.max(0,nearest);
 }
 // Exactly cover a line segment, including both round ends. Sampling only
 // at pointer events leaves gaps in fast swipes, especially at low zoom.
 stroke(c,x,z,r,ax=x,az=z,strength=1){
  const hill=c===3,remove=c<0,reach=r+(hill?0:.42);
  const x0=Math.floor((Math.min(ax,x)-reach)*step),x1=Math.ceil((Math.max(ax,x)+reach)*step);
  const z0=Math.floor((Math.min(az,z)-reach)*step),z1=Math.ceil((Math.max(az,z)+reach)*step);
  const dx=x-ax,dz=z-az,inv=1/(dx*dx+dz*dz||1),rr=r*r;
  let changed=false;
  for(let bz=z0>>4;bz<=z1>>4;bz++)for(let bx=x0>>4;bx<=x1>>4;bx++){
   const key=address(bx*side,bz*side);
   let block=this.blocks.get(key),own=this.owned.has(key);
   if(remove&&!block)continue;
   const left=Math.max(x0,bx*side),right=Math.min(x1,bx*side+side-1);
   const back=Math.max(z0,bz*side),front=Math.min(z1,bz*side+side-1);
   for(let j=back;j<=front;j++){
    const v=(j+.5)/step-az;
    for(let i=left,k=offset(left,j);i<=right;i++,k+=4){
     const u=(i+.5)/step-ax,t=clamp((u*dx+v*dz)*inv);
     const d2=(u-t*dx)**2+(v-t*dz)**2;
     if(d2>=reach*reach)continue;
     const old=remove?0:block?.[k+c]||0;
     let value,limit;
     if(hill){
      const bell=(1-d2/rr)**2;
      value=Math.round(255-(255-old)*Math.exp(-strength*bell));
      if(value<=old)continue;
     }else if(!remove){
      value=Math.min(255,Math.round(128+310*(r-Math.sqrt(d2))));
      if(value<=old)continue;
     }else{
      const d=Math.sqrt(d2);
      value=c===-2?255:Math.max(0,Math.round(128+310*(d-r)));
      limit=Math.round(255*smooth((d-r-.09)/.33));
      if(block[k]<=value&&block[k+1]<=value&&block[k+2]<=value&&block[k+3]<=limit)continue;
     }
     if(!own){
      block=block?block.slice():new Uint8Array(pixels*4);
      this.blocks.set(key,block);this.owned.add(key);own=true;
     }
     changed=true;
     if(remove){
      for(let ch=0;ch<3;ch++)block[k+ch]=Math.min(block[k+ch],value);
      block[k+3]=Math.min(block[k+3],limit);
     }else block[k+c]=value;
    }
   }
  }
  if(changed){
   if(!hill&&!remove)this.material=true;
   if(c===-1&&this.material){
    this.cutout=bounds(this.cutout,ax,az,reach);
    this.cutout=bounds(this.cutout,x,z,reach);
   }
   this.touch(ax,az,reach+.1);this.touch(x,z,reach+.1);
  }
  return changed;
 }
 // Reconstruct the soft edge from the surviving interior after subtraction.
 // Without this pass two sub-pixel edges can leave a ring of short grass
 // even when the eraser has removed the very last pixel of water.
 settle(){
  const area=this.cutout;
  if(!area)return;
  this.cutout=null;
  const x0=Math.floor(area.x0*step)-12,z0=Math.floor(area.z0*step)-12;
  const w=Math.ceil(area.x1*step)-x0+13,h=Math.ceil(area.z1*step)-z0+13;
  const halo=new Uint8Array(w*h);
  for(let c=0;c<3;c++){
   let affected=false;
   for(let j=0,p=0;j<h;j++)for(let i=0;i<w;i++,p++){
    const x=x0+i,z=z0+j;
    const old=this.blocks.get(address(x,z))?.[offset(x,z)+c]||0;
    halo[p]=old>=128?Math.min(148,old+5):0;
    if(old&&old<128)affected=true;
   }
   if(!affected)continue;
   // Chamfer distances are in the same units as stroke() above.
   for(let pass=0;pass<2;pass++){
    const s=pass?-1:1;
    for(let j=1;j<h-1;j++){
     let p=pass?(h-j)*w-2:j*w+1;
     for(let i=1;i<w-1;i++,p+=s){
      const q=p-s*w;
      halo[p]=Math.max(halo[p],halo[p-s]-13,halo[q]-13,halo[q-1]-18,halo[q+1]-18);
     }
    }
   }
   for(let j=12;j<h-12;j++)for(let i=12;i<w-12;i++){
    const x=x0+i,z=z0+j,key=address(x,z),block=this.blocks.get(key);
    if(!block)continue;
    const k=offset(x,z)+c,value=halo[j*w+i];
    if(block[k]===0||block[k]>=128||value>=block[k])continue;
    if(!this.owned.has(key)){this.blocks.set(key,block.slice());this.owned.add(key);}
    this.blocks.get(key)[k]=value;
    this.touch(x/step,z/step,.105);
   }
  }
  for(const key of this.owned){
   const block=this.blocks.get(key);
   if(block&&!block.some(Boolean)){this.blocks.delete(key);this.owned.delete(key);}
  }
  if(!this.blocks.size)this.material=false;
 }
 // Resample on the renderer's lattice. It moves in whole plots, so this
 // interpolation never shifts when the camera pans, pinches or zooms.
 fill(ground,left,right,back,front){
  const {w,step:k,coat,sculpt,depth,understory}=ground;
  const blocks=this.blocks,empty=Drawing.empty;
  for(let j=back;j<=front;j++){
   const z=(j+ground.z*k+.5)*step/k-.5,b=Math.floor(z),v=z-b;
   let last=-1,tl,tr,bl,br;
   for(let i=left,p=j*w+left;i<=right;i++,p++){
    const x=(i+ground.x*k+.5)*step/k-.5,a=Math.floor(x),u=x-a;
    const key=address(a,b);
    if(last!==key){
     last=key;
     tl=blocks.get(key)||empty;tr=blocks.get(key+1)||empty;
     bl=blocks.get(key+512)||empty;br=blocks.get(key+513)||empty;
    }
    const l=offset(a,b),r=offset(a+1,b),s=offset(a,b+1),t=offset(a+1,b+1);
    const A=tl,B=r<l?tr:tl,C=s<l?bl:tl,D=s<l?(r<l?br:bl):B;
    const q=4*p;
    if(A===empty&&B===empty&&C===empty&&D===empty)continue;
    for(let c=0;c<4;c++){
     const f=((1-u)*A[l+c]+u*B[r+c])*(1-v)+((1-u)*C[s+c]+u*D[t+c])*v;
     if(c===3)sculpt[p]=f/255;
     else coat[q+c]=Math.round(f);
    }
    const edge=Math.max(coat[q],coat[q+1],coat[q+2]);
    if(edge){
     depth[p]=Math.min(depth[p],smooth(1-edge/115));
     understory[p]=Math.min(understory[p],smooth((141-edge)/58));
    }
   }
  }
 }
 // Look for open ends first. The projected face of a wall is selectable
 // too, so dragging from its coping has the same effect as from its foot.
 nearest(x,z,range=.27,join=false){
  let best=Infinity,found,source;
  const height=join?.85:.78;
  const consider=(a,b,end,leg)=>{
   const dx=x-a,dz=z-b;
   const dy=dz+Math.max(0,Math.min(height,-dz));
   const d=dx*dx+dy*dy*(join?.25:1);
   const limit=join&&!end?Math.max(.065,.48*range):range;
   if(d>limit*limit)return;
   const score=join?d+.004*dz*dz-(end?.74*range*range:0):d+.035*dz*dz-(end?.042:0);
   if(score<best){
    best=score;
    found={x:a,z:b,end,line:source,leg};
   }
  };
  const depth=range*(join?2:1);
  for(const line of this.walls){
   if(!Drawing.intersects(line,x-range,z-depth,x+range,z+depth+height))continue;
   source=line;
   const last=line.length-2;
   const open=line[0]!==line[last]||line[1]!==line[last+1];
   consider(line[0],line[1],open,2);
   consider(line[last],line[last+1],open,last);
   for(let j=2;j<line.length;j+=2){
    const a=line[j-2],b=line[j-1],dx=line[j]-a,dz=line[j+1]-b;
    if(x<Math.min(a,line[j])-range||x>Math.max(a,line[j])+range||
       z<Math.min(b,line[j+1])-depth-height||z>Math.max(b,line[j+1])+depth)continue;
    if(join&&Math.abs(dx)>.0001){
     const t=clamp((x-a)/dx);
     if(b+t*dz>=z&&b+t*dz<=z+height)consider(a+t*dx,b+t*dz,false,j);
    }
    for(const lift of [0,.39,height]){
     const t=clamp(((x-a)*dx+(z+lift-b)*dz)/(dx*dx+dz*dz||1));
     consider(a+t*dx,b+t*dz,false,j);
    }
   }
  }
  return found;
 }
 // Trim a straight run back to the exposed ends of any stones it
 // retraces. A gesture entirely on existing masonry is a no-op.
 static run(a,b){
  let dx=b.x-a.x,dz=b.z-a.z;
  const length=Math.hypot(dx,dz);
  if(length<.085)return null;
  dx/=length;dz/=length;
  const trim=(point,sign)=>{
   const {line,leg}=point;
   if(!line)return point;
   for(let i=leg-2;i<=leg;i+=2){
    const x=line[i]-point.x,z=line[i+1]-point.z;
    const advance=sign*(dx*x+dz*z);
    if(advance>.001&&Math.abs(dx*z-dz*x)<Math.min(.045,.03*advance))
     return {x:line[i],z:line[i+1]};
   }
   return point;
  };
  const start=trim(a,1),end=trim(b,-1);
  if((end.x-start.x)*dx+(end.z-start.z)*dz<.085)return null;
  return [start.x,start.z,end.x,end.z];
 }
 // Fuse matching endpoints into a single strip with a shared offset on
 // both sides of the bend. Reversing a stroke leaves its shape unchanged.
 static join(walls,line){
  const rest=walls.slice();
  for(let pass=0;pass<2;pass++){
   const i=line.length-2;
   if(line[0]===line[i]&&line[1]===line[i+1])break;
   for(let j=0;j<rest.length;j++){
    let other=rest[j];
    const k=other.length-2;
    if(other[0]===other[k]&&other[1]===other[k+1])continue;
    if(line[i]===other[k]&&line[i+1]===other[k+1])other=reverse(other);
    if(line[i]!==other[0]||line[i+1]!==other[1])continue;
    const ax=line[i]-line[i-2],az=line[i+1]-line[i-1];
    const bx=other[2]-other[0],bz=other[3]-other[1];
    const straight=ax*bx+az*bz>0&&Math.abs(ax*bz-az*bx)<.000001;
    line=(straight?line.slice(0,i):line).concat(other.slice(2));
    rest.splice(j,1);break;
   }
   line=reverse(line);
  }
  rest.push(line);
  return rest;
 }
 // Cut at the two intersections with a round eraser. A long straight
 // stroke can be cut in its middle, without deleting either intact end.
 cut(x,z,r,source=this){
  const at=source.nearest(x,z,r*.8);
  if(!at)return false;
  const walls=[];
  let changed=false;
  for(const line of this.walls){
   if(!Drawing.intersects(line,at.x-r,at.z-r,at.x+r,at.z+r)){walls.push(line);continue;}
   const first=walls.length;
   let part=[line[0],line[1]],hit=false;
   for(let j=2;j<line.length;j+=2){
    const a=line[j-2],b=line[j-1],dx=line[j]-a,dz=line[j+1]-b;
    const u=at.x-a,v=at.z-b,d=dx*dx+dz*dz||1;
    const t=(u*dx+v*dz)/d,h=(r*r-(u*dz-v*dx)**2/d)/d;
    if(h>0&&t+Math.sqrt(h)>0&&t-Math.sqrt(h)<1){
     const start=t-Math.sqrt(h),end=t+Math.sqrt(h);
     if(start>0)part.push(a+start*dx,b+start*dz);
     if(length(part)>.1)walls.push(part);
     part=end<1?[a+end*dx,b+end*dz]:[];
     hit=changed=true;
    }
    if(part.length)part.push(line[j],line[j+1]);
    else if((line[j]-at.x)**2+(line[j+1]-at.z)**2>=r*r)part.push(line[j],line[j+1]);
   }
   if(!hit)walls.push(line);
   else if(length(part)>.1){
    // If the loop was cut away from its original seam, that seam
    // remains an interior joint, not two coincident open ends.
    if(walls.length>first&&walls[first][0]===part.at(-2)&&walls[first][1]===part.at(-1)){
     walls[first]=part.concat(walls[first].slice(2));
    }else walls.push(part);
   }
  }
  if(changed){this.walls=walls;this.touch(at.x,at.z,r+1.1);}
  // During this gesture the wall protects the ground beneath it.
  return true;
 }
 wallsAt(ground,left,right,back,front){
  const {step:k,w,depth,coat}=ground;
  // A narrow grazed verge, with a feathered shadow to the south-east.
  for(const line of this.walls){
   if(!Drawing.intersects(line,ground.x+left/k-.67,ground.z+back/k-.67,
      ground.x+right/k+.67,ground.z+front/k+.67))continue;
   for(let n=2;n<line.length;n+=2){
   const a=line[n-2]-ground.x,b=line[n-1]-ground.z;
   const dx=line[n]-line[n-2],dz=line[n+1]-line[n-1],inv=1/(dx*dx+dz*dz||1);
   const x0=Math.max(left,Math.floor((a+Math.min(0,dx)-.62)*k));
   const x1=Math.min(right,Math.ceil((a+Math.max(0,dx)+.64)*k));
   const z0=Math.max(back,Math.floor((b+Math.min(0,dz)-.62)*k));
   const z1=Math.min(front,Math.ceil((b+Math.max(0,dz)+.64)*k));
   if(x0>x1||z0>z1)continue;
   for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const x=(i+ground.x*k+.5)/k-line[n-2],z=(j+ground.z*k+.5)/k-line[n-1],p=j*w+i;
    const t=clamp((x*dx+z*dz)*inv);
    const u=x-t*dx,v=z-t*dz,d=Math.sqrt(u*u+v*v);
    if(d>.62)continue;
    depth[p]=Math.min(depth[p],smooth((d-.13)/.47));
    let shade=.56*(1-smooth((d-.06)/.21));
    for(let s=1;s<=3;s++){
     const X=x-.112*s,Z=z-.092*s,f=clamp((X*dx+Z*dz)*inv);
     const dist=(X-f*dx)**2+(Z-f*dz)**2;
     shade=Math.max(shade,(.48-.04*s)*(1-smooth((dist-.005)/(.025+.009*s))));
    }
    coat[4*p+3]=Math.max(coat[4*p+3],Math.round(255*shade+1e-7));
   }
   }
  }
 }
}
// In screen space the meadow's two main directions rise one pixel
// for every two across. Ease into those guides so the tip never jumps
// when changing direction. Follow a joined wall's own axes first.
Drawing.guide=function(start,tip,scale,touch){
 const x=tip.x-start.x,y=(tip.z-start.z)*.5,len=Math.hypot(x,y);
 if(len<.10)return tip;
 let best=1,point=tip;
 const guide=(dx,dz,attached=false)=>{
  const inv=1/Math.hypot(dx,dz*.5);
  if(!Number.isFinite(inv))return;
  const a=dx*inv,b=dz*.5*inv;
  const gap=x*b-y*a;
  const radius=Math.min(len*(attached?.17:.133),Math.max(.055,Math.min(.20,(touch?21:16)/scale)));
  const distance=Math.abs(gap)/radius;
  if(distance>=best)return;
  best=distance;
  const correction=gap*(1-smooth((distance-.56)/.44));
  point={x:tip.x-b*correction,z:tip.z+2*a*correction};
 };
 if(start.line){
  const {line,leg}=start,dx=line[leg]-line[leg-2],dz=line[leg+1]-line[leg-1];
  guide(dx,dz,true);guide(-dz,dx,true);
  if(best<.65)return point;
 }
 guide(1,1);guide(1,-1);guide(1,0);guide(0,1);
 return point;
};
function reverse(line){
 const out=[];
 for(let i=line.length-2;i>=0;i-=2)out.push(line[i],line[i+1]);
 return out;
}
function length(line){
 let value=0;
 for(let j=2;j<line.length;j+=2)value+=Math.hypot(line[j]-line[j-2],line[j+1]-line[j-1]);
 return value;
}
// Sample the centreline by distance, then fair out hand jitter. Preserve
// deliberate corners and the very last pointer position at every speed.
Drawing.line=function(points,end,straight){
 const first=points[0],line=[first.x,first.z];
 if(!straight){
  let prev=first;
  for(let i=1;i<points.length;i++){
   const p=points[i],a=points[i-1],b=points[i+1]||end;
   const dx=p.x-a.x,dz=p.z-a.z,u=b.x-p.x,v=b.z-p.z;
   const turn=(dx*u+dz*v)/Math.max(.00001,Math.sqrt((dx*dx+dz*dz)*(u*u+v*v)));
   const w=turn<.48?.055:.29;
   const x=p.x+(u-dx)*w,z=p.z+(v-dz)*w;
   if((x-prev.x)**2+(z-prev.z)**2<.005||(end.x-x)**2+(end.z-z)**2<.003)continue;
   line.push(x,z);prev={x,z};
  }
 }
 line.push(end.x,end.z);
 // Merge straight stretches, keeping corners and intentional curves.
 // A quick swipe and a dozen samples on the same line then save equally.
 let at=2;
 for(let i=2;i<line.length;i+=2){
  const x=line[i],z=line[i+1];
  if(at>=4){
   const ax=line[at-2]-line[at-4],az=line[at-1]-line[at-3];
   const bx=x-line[at-2],bz=z-line[at-1];
   if(ax*bx+az*bz>0&&Math.abs(ax*bz-az*bx)<.000001)at-=2;
  }
  line[at++]=x;line[at++]=z;
 }
 line.length=at;
 return line;
};

// Three continuous ribbons share the same cross section at every vertex.
// Clamp the mitre at a hairpin and wrap normals on a closed enclosure.
Drawing.mesh=function(walls){
 // Reserve the exact ribbon and end-face budget. A typed buffer avoids
 // building an intermediate array of boxed numbers for every stroke.
 let size=0,cursor=0;
 for(const line of walls){
  size+=4;
  for(let i=2;i<line.length;i+=2)size+=5*Math.max(1,Math.round(Math.hypot(line[i]-line[i-2],line[i+1]-line[i-1])/.135));
 }
 let data=new Float32Array(size*36);
 const corners=[];
 const point=(x,z,h,u,v,light)=>[x,z,h,u,v,light];
 function put(p){for(let i=0;i<6;i++)data[cursor++]=p[i];}
 function quad(a,b,c,d){put(a);put(b);put(c);put(a);put(c);put(d);}
 for(const line of walls){
  const nodes=[];
  for(let i=0;i<line.length;i+=2){
   const x=line[i],z=line[i+1],last=nodes.at(-1);
   if(!last){nodes.push({x,z,d:0});continue;}
   const dx=x-last.x,dz=z-last.z,len=Math.hypot(dx,dz);
   if(len<.0002)continue;
   const n=Math.max(1,Math.round(Math.hypot(line[i]-line[i-2],line[i+1]-line[i-1])/.135));
   for(let j=1;j<=n;j++)nodes.push({x:last.x+dx*j/n,z:last.z+dz*j/n,d:last.d+len*j/n});
  }
  if(nodes.length<2)continue;
  const last=nodes.length-1;
  const ring=last>2&&Math.hypot(nodes[0].x-nodes[last].x,nodes[0].z-nodes[last].z)<.003;
  const normal=(a,b)=>{
   const dx=b.x-a.x,dz=b.z-a.z,inv=1/(Math.hypot(dx,dz)||1);
   return {x:-dz*inv,z:dx*inv};
  };
  let prev;
  const run=[0,0];
  for(let i=0;i<nodes.length;i++){
   const p=nodes[i],{x,z,d}=p;
   const a=i?nodes[i-1]:ring?nodes[last-1]:null;
   const b=i<last?nodes[i+1]:ring?nodes[1]:null;
   const n=a?normal(a,p):normal(p,b),m=b?normal(p,b):n;
   let nx=n.x+m.x,nz=n.z+m.z;
   const scale=1/Math.max(.001,Math.hypot(nx,nz));
   nx*=scale;nz*=scale;
   if(nx*nx+nz*nz<.001){nx=n.x;nz=n.z;}
   const r=(.085+.0023*Math.cos(28*x-6*z))/Math.max(.51,nx*n.x+nz*n.z);
   const height=.438+.005*Math.sin(x*18+z*23)+.0034*Math.cos(z*36-x*22);
   const alignment=n.x*m.x+n.z*m.z;
   p.mitre=1-smooth((alignment-.55)/.41);
   if(alignment<.4&&alignment>-.65&&(!ring||i<last))corners.push({x,z,h:height,nx,nz,r});
   const section=[];
   for(const side of [-1,1]){
    const X=x+side*nx*r,Z=z+side*nz*r;
    const facing=1-side*(nx*.138+nz*.058);
    const index=section.length;
    if(prev)run[index]+=Math.hypot(X-prev[index][0][0],Z-prev[index][0][1]);
    const u=run[index]/.591;
    section.push([
     point(X,Z,-.016,u,.563,facing*.73),
     point(X,Z,height-.016,u,.078,facing),
     point(X-side*nx*.012,Z-side*nz*.012,height,u,side>0?.063:.002,1.065)
    ]);
   }
   if(prev){
    for(let s=0;s<2;s++)for(let j=0;j<2;j++){
     quad(prev[s][j],section[s][j],section[s][j+1],prev[s][j+1]);
    }
    // Project the coping onto each leg's own tangent. At a right
    // angle the inside edge is shorter by a full stone width, so
    // interpolating centre-line UVs alone would pinch the texture.
    const cap=(src,node)=>{
     const q=src.slice();
     q[3]=(node.d+node.mitre*((q[0]-node.x)*n.z-(q[1]-node.z)*n.x))/.591;
     return q;
    };
    quad(cap(prev[0][2],a),cap(section[0][2],p),cap(section[1][2],p),cap(prev[1][2],a));
   }
   if(!ring&&(!i||i===last)){
    const end=(s,j)=>{
     const v=section[s][j].slice();v[3]=.22+.28*s;
     v[4]=j===2?.059:v[4];v[5]*=.91;return v;
    };
    for(let j=0;j<2;j++)quad(end(0,j),end(1,j),end(1,j+1),end(0,j+1));
   }
   prev=section;
  }
 }
 // A lightly bevelled coping stone spans both legs of a sharp corner.
 // Its top has one uninterrupted grain across the join.
 if(corners.length){
  const expanded=new Float32Array(cursor+corners.length*20*36);
  expanded.set(data.subarray(0,cursor));data=expanded;
  for(const {x,z,h,nx,nz,r} of corners){
   const ax=(nx+nz)*Math.SQRT1_2,az=(nz-nx)*Math.SQRT1_2;
   const width=Math.max(.090,Math.min(.102,r*.707+.005));
   const rim=[[-.82,-1],[.81,-1],[1,-.8],[1,.82],[.81,1],[-.83,1],[-1,.82],[-1,-.79]];
   const stone=(i,size,dy,v,light)=>{
    const [u,t]=rim[i%8],a=width*size;
    return point(x+a*(ax*u-az*t),z+a*(az*u+ax*t),h+dy,
      .52+.093*u,v??.033+.026*t,light);
   };
   const centre=point(x,z,h+.013,.52,.033,1.015);
   for(let i=0;i<8;i++){
    const side=.93-.088*rim[i][0]-.061*rim[i][1];
    const edge=(k,dy,v,light)=>{
     const out=stone(k,1,dy,v,light);
     // Follow the perimeter on the returns, where the other axis
     // carries the stone's horizontal grain.
     if(i===2||i===6)out[3]=.52+.103*rim[k%8][1];
     return out;
    };
    const face=k=>edge(k,-.002,.076,side);
    const foot=k=>edge(k,-.052,.145,.88*side);
    const top=k=>stone(k,.89,.011,null,1.015);
    quad(foot(i),foot(i+1),face(i+1),face(i));
    quad(face(i),face(i+1),top(i+1),top(i));
    put(centre);put(top(i));put(top(i+1));
   }
  }
 }
 return data.subarray(0,cursor);
};
// A retained software layer for browsers without WebGL, including devices
// that lose their graphics context halfway through editing. Sample the
// same terrain and rasterize the very same triangles as the GPU.
const textures=new WeakMap();
function bitmap(image){
 if(textures.has(image))return textures.get(image);
 const sheet=document.createElement('canvas'),ctx=sheet.getContext('2d');
 sheet.width=image.naturalWidth;sheet.height=image.naturalHeight;
 ctx.drawImage(image,0,0);
 const value=ctx.getImageData(0,0,sheet.width,sheet.height);
 textures.set(image,value);return value;
}
function rasterWall(out,land,view,scale){
 const {width:w,height:h,data}=out,{ink,px,py,u}=view;
 const buffer=Drawing.mesh(ink.walls),depth=new Float32Array(w*h);
 const art=bitmap(window.MeadowPieces.art.wallFill.image),tex=art.data;
 for(let a=0;a<buffer.length;a+=6){
  const x=buffer[a],z=buffer[a+1],e=buffer[a+2];
  buffer[a]=scale*(px+u*x);
  buffer[a+1]=scale*(py+u*(.5*z-.8660254*e));
  buffer[a+2]+=.02;
 }
 for(let a=0;a<buffer.length;a+=18){
  const b=a+6,c=a+12;
  const x=buffer[a],y=buffer[a+1],u=buffer[b]-x,v=buffer[b+1]-y,m=buffer[c]-x,n=buffer[c+1]-y;
  const den=u*n-v*m;
  if(Math.abs(den)<1e-6)continue;
  const x0=Math.max(0,Math.floor(x+Math.min(0,u,m))),x1=Math.min(w,Math.ceil(x+Math.max(0,u,m)));
  const y0=Math.max(0,Math.floor(y+Math.min(0,v,n))),y1=Math.min(h,Math.ceil(y+Math.max(0,v,n)));
  for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
   const f=((i+.5-x)*n-(j+.5-y)*m)/den,g=((j+.5-y)*u-(i+.5-x)*v)/den,l=1-f-g;
   if(Math.min(f,g,l)<-.0001)continue;
   const k=j*w+i,r=l*buffer[a+2]+f*buffer[b+2]+g*buffer[c+2];
   if(depth[k]>r)continue;
   depth[k]=r;
   const s=l*buffer[a+3]+f*buffer[b+3]+g*buffer[c+3],t=l*buffer[a+4]+f*buffer[b+4]+g*buffer[c+4];
   const X=.153+.763*(1-Math.abs((s%2+2)%2-1))+1.18*Math.max(0,.065-t);
   const p=4*(Math.floor(X*art.width)+Math.floor((.393*X+t)*art.height)*art.width);
   const tone=(l*buffer[a+5]+f*buffer[b+5]+g*buffer[c+5])*(.78+.22*smooth(r/.13));
   data[k*4]=tex[p]*tone;data[k*4+1]=tex[p+1]*tone;data[k*4+2]=tex[p+2]*tone;data[k*4+3]=255;
  }
 }
}
function rasterGround(out,land,view,scale){
 const {width:w,height:h,data}=out,{px,py,u}=view;
 const {coat,w:n,step}=land,stone=bitmap(window.MeadowPieces.art.path15.image);
 const glints=view.glints=[];
 for(let j=0;j<h;j++){
  const z=2*((j+.5)/scale-py)/u,y=(z-land.z)*step-.5,t=y%1;
  for(let i=0;i<w;i++){
   const x=((i+.5)/scale-px)/u,a=(x-land.x)*step-.5,s=a%1;
   const k=4*(Math.floor(a)+Math.floor(y)*n),m=k+4*n;
   if(!(coat[k]|coat[k+1]|coat[k+2]|coat[k+3]))continue;
   const sample=c=>((1-s)*coat[k+c]+s*coat[k+c+4])*(1-t)+((1-s)*coat[m+c]+s*coat[m+c+4])*t;
   const wet=sample(0),path=sample(1),trail=sample(2),q=4*(j*w+i);
   const edge=Math.max(wet,path,trail);
   if(edge<80){
    data[q+3]=sample(3)*.68;continue;
   }
   const seed=Math.imul(Math.floor(x*211),134775813)^Math.imul(Math.floor(z*211),1103515245);
   const grit=((Math.imul(seed^(seed>>>16),0x45d9f3b)>>>25)&31)-15;
   const light=(1-.0026*sample(3))*(1+grit*.004);
   let r,g,b;
   if(wet>112+grit*.4){
    const ripples=Math.sin(z*145+Math.sin(x*17)+x*23)+Math.cos(z*95-x*21);
    const sky=.48+.29*Math.sin(x*2.8+z*2.7),f=smooth((wet-110)/94);
    r=(1-f)*144+f*(73+61*sky+9*ripples);
    g=(1-f)*124+f*(100+58*sky+9*ripples);
    b=(1-f)*82+f*(101+47*sky+8*ripples);
    if(wet>186&&(seed&1023)<5&&glints.length<560)glints.push([i/scale,j/scale,seed&255]);
   }else if(path>109+grit*.48){
    const X=.5+.43*(Math.abs((Math.abs(.84*x-.55*z)%1)*2-1)-.5);
    const Y=.5+.32*(Math.abs((Math.abs(.65*x+z)%1)*2-1)-.5);
    const p=4*(Math.floor(X*stone.width)+Math.floor(Y*stone.height)*stone.width);
    r=stone.data[p]*1.08;g=stone.data[p+1]*1.08;b=stone.data[p+2]*1.08;
   }else{r=174;g=143;b=103;}
   data[q]=r*light;data[q+1]=g*light;data[q+2]=b*light;
   data[q+3]=255*smooth((edge+grit*.5-96)/45);
  }
 }
}
Drawing.software=function(ctx,land,view){
 const {ink,width,height,dpr}=view;
 if(!ink.material&&!ink.walls.length)return;
 const scale=Math.min(dpr,Math.sqrt(560000/(width*height)));
 const canvas=Drawing.layer??=document.createElement('canvas');
 canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
 const layer=canvas.getContext('2d'),out=layer.createImageData(canvas.width,canvas.height);
 rasterGround(out,land,view,scale);
 if(ink.walls.length)rasterWall(out,land,view,scale);
 layer.putImageData(out,0,0);ctx.drawImage(canvas,0,0,canvas.width/scale,canvas.height/scale);
};
Drawing.sparkle=function(ctx,view,time){
 ctx.fillStyle='rgba(255,250,205,.54)';
 const size=view.u*.027;
 for(const [x,y,seed] of view.glints){
  const intensity=Math.sin(time*3.4+seed);
  if(intensity>.65)ctx.fillRect(x+size*Math.sin(time+seed),y,size*intensity,Math.max(.7,size*.2));
 }
};
Drawing.empty=new Uint8Array(pixels*4);
window.MeadowInk=Drawing;
})();
