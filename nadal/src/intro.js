// A single slow turn reveals the depth of the fir. Keep the automatic
// pose on the same axis as a drag, without setting the wind solver spinning.
const duration = 7.2;
// Start after the first points light up and coast through the fully lit pose.
const turnEnd = 9.0;
function openingAngle(seconds) {
  return PI/4*(1-smooth(1.8,turnEnd,seconds));
}

// Each seed stores a short local offset, inverse settling time and birth.
// Adjacent sprays come to light together, with independent timing for the
// individual needles. Positions and timings are independent of the viewport.
function makeOrigins() {
  const seeds=new Float32Array(tree.capacity*4);
  let seed=1138;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const patches=tree.joints.map(b=>{
    const a=sin(.017*b.x+.013*b.y-.021*b.z+b.phase);
    const d=cos(.029*b.y+.019*b.z+.8*a);
    return {order:.5+.31*a+.19*d,x:12*a,y:8*d};
  });
  for(let i=0;i<tree.N;++i) {
    const j=i*4, patch=patches[tree.group[i]];
    const height=clamp(tree.y[i]*.001), flex=tree.flex[i];
    const spread=16+21*flex+28*random()**3;
    seeds[j]=(random()*2-1)*spread+patch.x;
    seeds[j+1]=(random()*2-1)*spread*.8+patch.y-5;
    seeds[j+2]=1/(1.85+1.15*random());
    const order=.61*random()+.27*patch.order+.12*height+.1*flex-.11;
    seeds[j+3]=.08+4*clamp(order);
  }
  // The sky fades in where it is, retaining its own natural drift.
  for(let i=tree.N;i<tree.capacity;++i) {
    seeds[i*4+2]=1/1.08;
    seeds[i*4+3]=.22+3.87*random();
  }
  return seeds;
}

// Mirror the vertex shader for the Canvas 2D fallback.
function gather(view,origins,output) {
  for(let i=0;i<view.count;++i) {
    const j=i*3,k=i*4;
    const u=smooth(0,1,(view.intro-origins[k+3])*origins[k+2]);
    output[j]=positions[j]+(1-u)*origins[k];
    output[j+1]=positions[j+1]+(1-u)*origins[k+1];
    output[j+2]=positions[j+2]*u;
  }
  return output;
}

// Keep layout changes independent of the fir's animation clock.
function showLayout(next) {
  if(layout===next) return;
  letters?.finish();
  letters=null;
  layout=next;
  const variants=['','', 'abuela corners', 'abuela sides', 'abuela centered'];
  invitation.className=('invitation '+variants[next]).trim();
  invitation.setAttribute('aria-label',next===1
    ? 'Desembre 20, a les 18:00. Soparet de Nadal.'
    : 'El Soparet de Nadal. Desembre 20 a les 18:00.');
  if(next>=3) invitation.innerHTML=paired;
  else {
    const template=document.getElementById(next===2 ? 'corners' : 'stack');
    invitation.replaceChildren(template.content.cloneNode(true));
  }
  setLabels();
  if(motionAllowed() && !dotted) letters=revealLetters(true);
  if(dust) {
    dust.sample();
    if(ink>0) dust.draw(t,smooth(0,1,ink));
  }
  if(!motionAllowed()) {
    compact=Number(next===4);
    frameTree();
    redraw();
  }
}

function revealLetters(switching=false) {
  if(!Element.prototype.animate || !invitation) return null;
  const original=layout===1 ? invitation.innerHTML : null;
  const players=[];
  let row=0;
  for(const line of invitation.children) {
    let glyphs=line.children;
    if(layout===1) {
      const text=line.textContent;
      line.textContent='';
      glyphs=[];
      for(const char of text) {
        const letter=document.createElement('i');
        letter.textContent=char;
        line.append(letter);
        if(char!==' ') glyphs.push(letter);
      }
    }
    for(const glyph of glyphs) {
      const blur=.55+Math.random()*2.05;
      const delay=switching ? Math.random()*110 : 620+row*195+Math.random()*1320;
      const length=switching ? 240+Math.random()*155 : 1550+Math.random()*1760;
      players.push(glyph.animate([
        { opacity:0,filter:'blur('+blur+'px)' },
        { opacity:.12+Math.random()*.53,filter:'blur('+(blur*.32)+'px)',offset:.42 },
        { opacity:1,filter:'blur(0px)' }
      ],{ delay,duration:length,easing:'cubic-bezier(.24,.08,.24,1)',fill:'backwards' }));
    }
    ++row;
  }
  const finish=()=>{
    if(!players.length) return;
    for(const player of players) player.cancel();
    players.length=0;
    if(original!==null) invitation.innerHTML=original;
  };
  Promise.all(players.map(player=>player.finished)).then(finish,()=>{});
  return { pause(){for(const p of players) p.pause()}, play(){for(const p of players) p.play()}, finish };
}
