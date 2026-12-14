// Sample the webfont at the actual line baselines. These motes have their
// own anchors, phase, light and wind response. No image of the text is drawn.
function particleLetters() {
  const text=document.querySelector('.invitation');
  const layer=document.createElement('canvas');
  layer.className='lettering';
  layer.setAttribute('aria-hidden','true');
  const ctx=layer.getContext('2d');
  text.after(layer);
  let dots=[], raster, scale, x0, y0, width, height;
  const pad=22;
  function sample() {
    const bounds=text.getBoundingClientRect();
    const size=parseFloat(getComputedStyle(text).fontSize);
    const w=Math.ceil(bounds.width)+2*pad,h=Math.ceil(bounds.height)+2*pad;
    x0=bounds.x-pad; y0=bounds.y-pad;
    scale=clamp(devicePixelRatio,2,3);
    width=layer.width=Math.round(w*scale);
    height=layer.height=Math.round(h*scale);
    Object.assign(layer.style,{left:x0+'px',top:y0+'px',width:w+'px',height:h+'px'});
    raster=ctx.createImageData(width,height);
    const mask=document.createElement('canvas'), resolution=6;
    mask.width=w*resolution; mask.height=h*resolution;
    const ink=mask.getContext('2d',{willReadFrequently:true});
    ink.scale(resolution,resolution);
    ink.font='400 '+size+'px "Graphik Condensed Web"';
    ink.fontKerning='none';
    const marker=document.createElement('b');
    marker.style.display='inline-block';
    for(const line of text.children) {
      line.append(marker);
      ink.fillText(line.textContent,pad,marker.getBoundingClientRect().top-y0);
      marker.remove();
    }
    const alpha=ink.getImageData(0,0,mask.width,mask.height).data;
    dots=[];
    let seed=20261220;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const step=clamp(size*.039,.51,.82);
    for(let y=pad-2;y<h-pad+3;y+=step) for(let x=pad-2;x<w-pad+3;x+=step) {
      const px=x+step*rand(),py=y+step*rand();
      const coverage=alpha[4*(floor(py*resolution)*mask.width+floor(px*resolution))+3];
      if(coverage<40 || coverage<rand()*255) continue;
      const free=rand()**9;
      dots.push({x:px,y:py,phase:TAU*rand(),weight:.66+rand()*.66,
        size:step*(.31+.28*rand()),free,spread:(rand()-.5)*13});
    }
  }
  function draw(time,amount) {
    const pixels=raster.data;
    pixels.fill(0);
    const mx=(pointer.x-view.midX)*view.unit/view.dpr+canvas.clientWidth*.5-x0;
    const my=(view.midY-pointer.y)*view.unit/view.dpr+canvas.clientHeight*.5-y0;
    const breeze=motionAllowed() ? 1 : 0;
    const wave=sin(1.3*time)*breeze;
    for(const p of dots) {
      const pulse=sine(p.phase+time*1.8);
      const gust=pointer.inside ? max(0,1-((p.x-mx)**2+(p.y-my)**2)/1156)*breeze : 0;
      const flutter=(.085+p.free*.72)*(1+gust*4)*breeze;
      const x=(p.x+flutter*(wave+.86*pulse)+p.spread*(1-amount))*scale;
      const y=(p.y+flutter*cosine(p.phase+time*1.53)+p.spread*.68*(1-amount))*scale;
      const radius=p.size*scale,range=2.45*radius,inv=1/(2*radius*radius);
      const light=255*p.weight*(.94+.22*pulse);
      for(let row=floor(y-range);row<=y+range;++row) {
        const yd=(row+.5-y)**2;
        for(let col=floor(x-range);col<=x+range;++col) {
          const i=4*(row*width+col);
          const falloff=max(0,1-(yd+(col+.5-x)**2)*inv*.38);
          pixels[i]=pixels[i+1]=pixels[i+2]=255;
          pixels[i+3]+=light*falloff*falloff*falloff;
        }
      }
    }
    ctx.putImageData(raster,0,0);
  }
  function blend(amount) {
    text.style.opacity=.90*(1-amount);
    layer.style.opacity=amount;
  }
  return {sample,draw,blend};
}
