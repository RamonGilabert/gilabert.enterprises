// An offline Canvas 2D path for desktops with hardware acceleration disabled.
// The same point cloud, lighting and spring simulation feed both renderers.
function softwareRenderer(ctx) {
  let frame,pixels,gray;
  // Motion stretches the bounding box. Pad the outer, dark part of the
  // profile with zeroes so even diagonal streaks need a single lookup.
  const falloff=new Float32Array(131072);
  for(let j=0; j<1024; ++j) falloff[j]=exp(-j/142);
  return function draw(view) {
    const {width,height,midX,midY,unit,radius,power}=view;
    if(!frame || width!==frame.width || height!==frame.height) {
      frame=ctx.createImageData(width,height);
      pixels=new Uint32Array(frame.data.buffer);
      // Accumulate light once per pixel, then copy it into all three
      // color channels. The wider buffer allows highlights to overlap.
      gray=new Uint16Array(width*height);
    }
    gray.fill(0);
    const style=tree.style;
    const cx=width*.5-midX*unit-.5, cy=height*.5+midY*unit-.5;
    for (let i=0;i<view.count;++i) {
      const j=2*i;
      const x=cx+positions[3*i]*unit, y=cy-positions[3*i+1]*unit;
      const r=style[j+1]*radius;
      const variance=r*r+.1;
      const light=positions[3*i+2]*style[j]*power*291*r*r/variance;
      if(light<.7) continue;
      const u=exposure[j]*radius, v=exposure[j+1]*radius;
      if(u*u+v*v>.045) {
        const along=variance+u*u+v*v;
        const rx=2.65*sqrt(variance+u*u),ry=2.65*sqrt(variance+v*v);
        const x0=max(0,Math.ceil(x-rx)),x1=min(width-1,floor(x+rx));
        const y0=max(0,Math.ceil(y-ry)),y1=min(height-1,floor(y+ry));
        const k=71/(variance*along), a=k*(variance+v*v), b=k*2*u*v, c=k*(variance+u*u);
        const strength=light*min(1,1.19*sqrt(variance/along));
        for(let row=y0;row<=y1;++row) {
          const s=row-y, d=s*s*c, e=b*s;
          let offset=row*width+x0;
          for(let col=x0;col<=x1;++col,++offset) {
            const z=col-x, index=(d+z*(a*z+e))|0;
            gray[offset]+=(.5+strength*falloff[index])|0;
          }
        }
        continue;
      }
      const range=2.65*sqrt(variance);
      const x0=max(0,Math.ceil(x-range)), x1=min(width-1,floor(x+range));
      const y0=max(0,Math.ceil(y-range)), y1=min(height-1,floor(y+range));
      const a=71/variance;
      for(let row=y0;row<=y1;++row) {
        const v=(row-y)*(row-y)*a;
        let offset=row*width+x0;
        for(let col=x0;col<=x1;++col,++offset) {
          const weight=light*falloff[(v+(col-x)*(col-x)*a)|0];
          gray[offset]+=(weight+.5)|0;
        }
      }
    }
    for(let i=0;i<pixels.length;i++) pixels[i]=0xff000000 | (min(255,gray[i])*0x010101);
    ctx.putImageData(frame,0,0);
  };
}
