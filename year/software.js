import {simulation, ATTRS} from './motion.js?v=5d18dd010e80';

// Add the soft footprint of each point directly into an opaque image. This
// path is for devices with WebGL or vertex texture sampling disabled.
export function software(canvas, cloud) {
  const ctx=canvas.getContext('2d',{alpha:false});
  const project=simulation(cloud);
  const {min,max,ceil,floor}=Math;
  let frame,packed,w,h,exposures,pass=0;
  return function draw(state) {
    if(!frame || canvas.width!==w || canvas.height!==h) {
      w=canvas.width;
      h=canvas.height;
      frame=ctx.createImageData(w,h);
      packed=new Uint32Array(frame.data.buffer);
      exposures=null;
    }
    const pixels=frame.data;
    if(state.detail===0) {
      // Interleave three short exposures, retaining the original grain size.
      const first=!exposures;
      exposures??=Array.from({length:3},()=>new Uint8ClampedArray(pixels.length));
      const full={...state,detail:1};
      for(let j=first ? 3 : 1;j>0;j--) {
        const part=exposures[pass];
        part.fill(0);
        deposit(project(full,pass),part);
        pass=(pass+1)%3;
      }
      const [a,b,c]=exposures;
      for(let i=0;i<pixels.length;i+=4){
        pixels[i]=a[i]+b[i]+c[i];
        pixels[i+1]=a[i+1]+b[i+1]+c[i+1];
        pixels[i+2]=a[i+2]+b[i+2]+c[i+2];
        pixels[i+3]=255;
      }
    } else {
      exposures=null;
      packed.fill(0xff000000);
      deposit(project(state),pixels);
    }
    ctx.putImageData(frame,0,0);
  };

  function deposit(points,pixels) {
    for(let i=0;i<points.length;i+=ATTRS) {
      const x=(points[i]+1)*w*.5-.5, y=(1-points[i+1])*h*.5-.5;
      const diameter=points[i+2], soft=points[i+6];
      const r=diameter*.5;
      const left=max(0,ceil(x-r)),right=min(w-1,floor(x+r));
      const top=max(0,ceil(y-r)),bottom=min(h-1,floor(y+r));
      const inner=.19*(1-soft), range=.8+.16*soft-inner;
      const scale=1/(r*r*range), bias=inner/range;
      const gainR=255*points[i+3],gainG=255*points[i+4],gainB=255*points[i+5];
      const k=.82*soft;
      for(let j=top;j<=bottom;j++){
        const dy=j-y;
        const row=dy*dy*scale-bias;
        if(row>=1) continue;
        let addr=(j*w+left)*4;
        for(let col=left;col<=right;col++,addr+=4) {
          const u=col-x,near=row+u*u*scale;
          if(near>=1) continue;
          const d=near>0?near:0;
          const v=d*d*(3-2*d);
          const power=(1-v)*(1-k*v);
          pixels[addr]+=gainR*power;
          pixels[addr+1]+=gainG*power;
          pixels[addr+2]+=gainB*power;
        }
      }
    }
  }
}
