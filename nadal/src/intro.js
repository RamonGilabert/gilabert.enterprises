// The fourth component is a birth time in seconds. Both the fir and
// the distant sky start dark, with a stable sequence across resizes.
const duration = 5.6;
function makeOrigins() {
  const seeds=new Float32Array(tree.capacity*4);
  let seed=1138;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<tree.N;++i) {
    const j=i*4;
    seeds[j]=random()-.5;
    seeds[j+1]=random()-.5;
    seeds[j+2]=random()*2-1;
    // A slight upward progression, broken up by eddies of early and late points.
    const order=random()*.74+.18*clamp(tree.y[i]*.001)+.08*tree.flex[i];
    seeds[j+3]=.09+2.62*clamp(order);
  }
  for(let i=tree.N;i<tree.capacity;++i) seeds[i*4+3]=.22+3.87*random();
  return seeds;
}

// The native fallback and the vertex shader follow the same curved paths.
// Keep wind and the flight integrator in the tree's own coordinate system.
function gather(view,origins,output) {
  const {midX,midY,width,height,unit,intro}=view;
  const w=width/unit+340,h=height/unit+340;
  const wind=sin(intro*.83)*62, lift=sin(intro*.66)*38;
  for(let i=0;i<tree.N;++i) {
    const j=i*3,k=i*4;
    const arc=origins[k+2], start=origins[k+3];
    if(intro<=start) { output[j+2]=0; continue }
    const u=smooth(start,2.09+start*1.14+arc*.35,intro);
    const x=positions[j],y=positions[j+1];
    const ox=origins[k]*w+midX-x+wind*(1+arc);
    const oy=origins[k+1]*h+midY-y+lift*arc;
    const sweep=u*(.36+.89*arc);
    output[j]=x+(1-u)*(ox-sweep*oy);
    output[j+1]=y+(1-u)*(oy+sweep*ox);
    const glow=.038+.64*smooth(.84,1,abs(arc));
    output[j+2]=smooth(start,start+1.08,intro)*mix(glow,positions[j+2],smooth(.08,.96,u));
  }
  for(let i=tree.N;i<view.count;++i) {
    const j=i*3, start=origins[i*4+3];
    output[j]=positions[j];
    output[j+1]=positions[j+1];
    output[j+2]=positions[j+2]*smooth(start,start+1.08,intro);
  }
  return output;
}

// Keep both arrangements independent of the fir's animation clock.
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
  if(next===1) invitation.innerHTML=stack;
  else {
    const template=document.getElementById(next===2 ? 'corners' : 'paired');
    invitation.replaceChildren(template.content.cloneNode(true));
  }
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
  const original=invitation.innerHTML;
  const players=[];
  let row=0;
  for(const line of invitation.children) {
    const glyphs=[], text=line.textContent;
    line.textContent='';
    for(const char of text) {
      const letter=document.createElement('i');
      letter.textContent=char;
      line.append(letter);
      if(char!==' ') glyphs.push(letter);
    }
    for(const glyph of glyphs) {
      const blur=.18+Math.random()*1.02;
      const delay=switching ? Math.random()*110 : 620+row*195+Math.random()*1320;
      const length=switching ? 240+Math.random()*155 : 1550+Math.random()*1760;
      players.push(glyph.animate([
        { opacity:0,filter:'blur('+blur+'px)' },
        { opacity:.12+Math.random()*.53,filter:'blur('+(blur*.18)+'px)',offset:.42 },
        { opacity:1,filter:'blur(0px)' }
      ],{ delay,duration:length,easing:'cubic-bezier(.24,.08,.24,1)',fill:'backwards' }));
    }
    ++row;
  }
  const finish=()=>{
    if(!players.length) return;
    for(const player of players) player.cancel();
    players.length=0;
    invitation.innerHTML=original;
  };
  Promise.all(players.map(player=>player.finished)).then(finish,()=>{});
  return { pause(){for(const p of players) p.pause()}, play(){for(const p of players) p.play()}, finish };
}
