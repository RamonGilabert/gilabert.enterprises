// An offline Canvas 2D path for desktops with hardware acceleration disabled.
// The same point cloud, lighting and spring simulation feed both renderers.
function softwareRenderer(ctx) {
  let frame,pixels,gray,origins,arriving;
  // Match the radial edge and brightness normalization of the shader.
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
    let pose=positions;
    if(view.intro<duration) {
      origins??=makeOrigins();
      arriving??=new Float32Array(positions.length);
      pose=gather(view,origins,arriving);
    } else {
      origins=arriving=null;
    }
    const {style,softness}=tree, scale2=view.dpr*view.dpr;
    const cx=width*.5-midX*unit-.5, cy=height*.5+midY*unit-.5;
    for (let i=0;i<view.count;++i) {
      const j=2*i;
      const x=cx+pose[3*i]*unit, y=cy-pose[3*i+1]*unit;
      const r=style[j+1]*(i<tree.N ? radius : view.skyRadius);
      const blur=softness[i]*scale2;
      const area=2*r*r, disc=sqrt(area+.20+.75*blur);
      const edge=blur ? sqrt(.3844+1.25*blur) : .62;
      const light=pose[3*i+2]*style[j]*(i<tree.N ? power : view.skyPower)*255*area/(area+.277+blur);
      if(light<.7) continue;
      const range=disc+edge;
      const x0=max(0,Math.ceil(x-range)), x1=min(width-1,floor(x+range));
      const y0=max(0,Math.ceil(y-range)), y1=min(height-1,floor(y+range));
      const outer=range*range,inner=disc>edge ? (disc-edge)*(disc-edge) : -1;
      for(let row=y0;row<=y1;++row) {
        const v=(row-y)*(row-y);
        let offset=row*width+x0;
        for(let col=x0;col<=x1;++col,++offset) {
          const d2=v+(col-x)*(col-x);
          if(d2>=outer) continue;
          const u=d2<=inner ? 1 : (range-sqrt(d2))/(2*edge);
          const weight=light*u*u*(3-2*u);
          gray[offset]+=(weight+.5)|0;
        }
      }
    }
    for(let i=0;i<pixels.length;i++) pixels[i]=0xff000000 | (min(255,gray[i])*0x010101);
    ctx.putImageData(frame,0,0);
  };
}
