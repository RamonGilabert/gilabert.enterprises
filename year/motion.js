import {smooth, sample, STRIDE} from './cloud.js?v=982764ad4bd5';
import {uniforms} from './view.js?v=a9369ddb5f3d';

export const ATTRS=7;
const fract=x=>x-Math.floor(x);

// CPU counterpart of the vertex shader for the canvas renderer.
export function simulation(cloud) {
  const {data,field}=cloud;
  const count=data.length/STRIDE;
  const output=new Float32Array(count*ATTRS);
  const {min,max,abs}=Math;
  const noise=(x,y)=>sample(field,x,y);
  return function project(state,pass=null) {
    const {flow,camera,viewport,framing}=uniforms(state);
    const [cx,sx,cy,sy]=camera;
    const [scaleX,scaleY,center,sizeFactor]=viewport;
    const [portrait,detail]=framing;
    const step=detail===0 || pass!==null ? 3 : 1;
    const wake=state.wake;
    const local=new Float32Array(4);
    let out=0;
    for(let n=pass??0;n<count;n+=step) {
      const i=n*STRIDE;
      let x=data[i]+portrait*data[i+8], y=data[i+1]+portrait*data[i+9], z=data[i+2];
      const air=data[i+7]>1.5;
      if(air) { x/=scaleX; y/=scaleY; }
      const homeX=x,homeY=y,homeZ=z;
      const fringe=smooth((abs(y)*framing[3]-.81)*2.8);
      const size=data[i+3];
      const loose=data[i+6];
      const reach=smooth((x*x+y*y-.42)*.88);
      const ax=x*29+z*39, ay=y*33+z*22;
      const u=ax*.66+flow[0], v=ay*.69-flow[1];
      const curlX=noise(u,v+2.7)-noise(u,v-2.7);
      const curlY=noise(u-2.7,v)-noise(u+2.7,v);
      const m=noise(.61*ax-flow[2],ay*.8+flow[1]+43);
      const q=noise(ay*.85-flow[3]+129,ax+flow[0]+10*m);
      const f=noise(ax*2+flow[3]+5*q,ay*2+flow[2]+7*m);
      const drift=.036+.146*loose;
      x+=drift*(.72*curlX+.87*m+.33*f);
      y+=drift*(.72*curlY+.81*q+.28*f);
      x+=reach*.084*m;
      y+=reach*.084*q;
      z+=drift*(.63*m+.31*q);
      let value=data[i+4]*(air ? .61+.56*reach : 1)*max(.22,1.04+.39*q+.18*m+.43*f)*(1+reach*(.41*q+.21*m-.036));
      const tone=data[i+5]+q*.58+.32*f;
      const soft=max(air ? .7 : 0,.25+.74*smooth(loose));
      const x0=x;
      x=cx*x-sx*z;z=sx*x0+cx*z;
      const y0=y;
      y=cy*y-sy*z;z=sy*y0+cy*z;
      const zoom=5.3/(5.3-z);
      x*=zoom;y*=zoom;
      if(wake) {
        const {w,h,delta}=wake;
        const depth=sx*homeX+cx*homeZ;
        const baseZoom=5.3/(5.3-sy*homeY-cy*depth);
        const restX=baseZoom*(cx*homeX-sx*homeZ), restY=baseZoom*(cy*homeY-sy*depth);
        const px=max(0,min(w-1,(.5+.5*scaleX*restX)*w-.5));
        const py=max(0,min(h-1,(.5+.5*(scaleY*restY+center))*h-.5));
        const ix=min(px|0,w-2), iy=min(py|0,h-2), u=px-ix, v=py-iy;
        const lo=(ix+iy*w)*4, hi=lo+w*4;
        for(let j=0;j<4;j++) {
          const a=delta[lo+j]+(delta[lo+4+j]-delta[lo+j])*u;
          const b=delta[hi+j]+(delta[hi+4+j]-delta[hi+j])*u;
          local[j]=a+(b-a)*v;
        }
        const energy=local[2], turn=local[3];
        const strand=data[i+5], seed=fract(size*13.71);
        const scatter=smooth((seed-.7)/.3);
        const lift=.07+.78*smooth((fract(strand*73.53+.17)-.16)*1.48)+.10*scatter+.055*seed+.20*smooth(loose);
        const grainX=fract(size*17.73)+fract(data[i+4]*241.44)-1;
        const grainY=fract(data[i+2]*47.31)+fract(size*62.79)-1;
        const driftX=.12*curlX+.14*f+.275*(fract(strand*137.53+.61)-.5)+(.008+.14*scatter)*grainX;
        const driftY=.12*curlY+.14*m+.275*(fract(strand*49.19+.8)-.5)+(.008+.14*scatter)*grainY;
        const stretched=smooth((local[0]*local[0]+local[1]*local[1])*32);
        const side=fract(strand*49.19+.8)-.5;
        const fan=turn*((1-stretched)*lift*side+stretched*(.53*side+.85*(lift-.51)));
        const along=.105+.88*lift-.60*stretched*turn*fan;
        x+=along*local[0]-fan*local[1]+lift*(energy*driftX-.57*turn*driftY);
        y+=along*local[1]+fan*local[0]+lift*(energy*driftY+.57*turn*driftX);
        value*=1+energy*(air ? .72 : .09);
      }
      x*=scaleX;y=y*scaleY+center;
      if(abs(x)>1.05||abs(y)>1.05||value<.002)continue;
      const diameter=size*sizeFactor*zoom*max(data[i+7]%2,detail)*(1+.55*fringe);
      value*=1+.34*fringe;
      const power=value*min(1,diameter*diameter/3.24);
      const hue=max(-1,min(1,tone));
      output[out++]=x;output[out++]=y;
      output[out++]=max(1.8,diameter);
      output[out++]=power*(.969+.225*hue);
      output[out++]=power*(.947-.106*hue);
      output[out++]=power*(.999-.134*hue);
      output[out++]=max(soft,1-smooth((diameter-1)*.63));
    }
    return output.subarray(0,out);
  };
}
