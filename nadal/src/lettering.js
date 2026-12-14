// Rasterize only the area of each label, even at opposite corners of the screen.
function particleLetters() {
  let layers=[], amount=0;
  function sample() {
    for(const item of layers) item.layer.remove();
    layers=Array.from(invitation.children,particleLine);
    blend(amount);
  }
  function blend(value) {
    amount=value;
    invitation.style.opacity=.90*(1-value);
    for(const item of layers) item.layer.style.opacity=value;
  }
  function draw(time,value) {
    for(const item of layers) item.draw(time,value);
  }
  return {sample,draw,blend};
}

function particleLine(line) {
  const layer=document.createElement('canvas');
  layer.className='lettering';
  layer.setAttribute('aria-hidden','true');
  const ctx=layer.getContext('2d');
  invitation.after(layer);
  const dots=[];
  const pad=22;
  const bounds=line.getBoundingClientRect();
  const frame=invitation.parentElement.getBoundingClientRect();
  const size=parseFloat(getComputedStyle(line).fontSize);
  const w=Math.ceil(bounds.width)+2*pad,h=Math.ceil(bounds.height)+2*pad;
  const x0=bounds.x-frame.x-pad, y0=bounds.y-frame.y-pad;
  const scale=clamp(devicePixelRatio,2,3);
  const width=layer.width=Math.round(w*scale);
  const height=layer.height=Math.round(h*scale);
  Object.assign(layer.style,{left:x0+'px',top:y0+'px',width:w+'px',height:h+'px'});
  const raster=ctx.createImageData(width,height);
  const mask=document.createElement('canvas'), resolution=6;
  mask.width=w*resolution; mask.height=h*resolution;
  const ink=mask.getContext('2d',{willReadFrequently:true});
  ink.scale(resolution,resolution);
  const abuela=invitation.classList.contains('abuela');
  if(abuela) {
    // Rasterize the very same label at high resolution for particle text.
    const art=labelArt[line.getAttribute('aria-label')];
    ink.translate(pad,pad);
    ink.scale(size/1000,size/1000);
    const path=new Path2D(art.paths.join(''));
    ink.lineWidth=9;
    ink.lineJoin='round';
    ink.fill(path);
    ink.stroke(path);
  } else {
    ink.font='400 '+size+'px '+getComputedStyle(line).fontFamily;
    ink.fontKerning='none';
    const marker=document.createElement('b');
    marker.style.display='inline-block';
    line.append(marker);
    const baseline=marker.getBoundingClientRect().top-frame.y-y0;
    marker.remove();
    ink.fillText(line.textContent,pad,baseline);
  }
  const alpha=ink.getImageData(0,0,mask.width,mask.height).data;
  let seed=20261220;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const step=abuela ? clamp(size*.031,.43,.70) : clamp(size*.039,.51,.82);
  for(let y=pad-2;y<h-pad+3+(abuela ? .2*size : 0);y+=step) for(let x=pad-2;x<w-pad+3;x+=step) {
    const px=x+step*rand(),py=y+step*rand();
    const coverage=alpha[4*(floor(py*resolution)*mask.width+floor(px*resolution))+3];
    if(coverage<40 || coverage<rand()*255) continue;
    const free=rand()**9;
    dots.push({x:px,y:py,phase:TAU*rand(),weight:.66+rand()*.66,
      size:step*(.31+.28*rand()),free,spread:(rand()-.5)*13});
  }
  function draw(time,amount) {
    const pixels=raster.data;
    pixels.fill(0);
    const mx=(pointer.x-view.midX)*view.unit/view.px+view.centerX-x0;
    const my=(view.midY-pointer.y)*view.unit/view.py+view.centerY-y0;
    const breeze=motionAllowed() ? 1 : 0;
    const wave=sin(1.3*time)*breeze;
    for(const p of dots) {
      const pulse=sine(p.phase+time*1.8);
      const gust=pointer.inside ? max(0,1-((p.x-mx)**2+(p.y-my)**2)/1156)*breeze : 0;
      const flutter=(.085+p.free*.72)*(1+gust*4)*breeze;
      const x=(p.x+flutter*(wave+.86*pulse)+p.spread*(1-amount))*scale;
      const y=(p.y+flutter*cosine(p.phase+time*1.53)+p.spread*.68*(1-amount))*scale;
      const area=1.32*(p.size*scale)**2,range=sqrt(area+.20)+.62;
      const light=255*p.weight*(.94+.22*pulse)*area/(area+.277);
      for(let row=floor(y-range);row<=y+range;++row) {
        const yd=(row+.5-y)**2;
        for(let col=floor(x-range);col<=x+range;++col) {
          const i=4*(row*width+col);
          const d2=yd+(col+.5-x)**2;
          if(d2>=range*range) continue;
          const u=min(1,(range-sqrt(d2))/1.24);
          pixels[i]=pixels[i+1]=pixels[i+2]=255;
          pixels[i+3]+=light*u*u*(3-2*u);
        }
      }
    }
    ctx.putImageData(raster,0,0);
  }
  return {layer,draw};
}
