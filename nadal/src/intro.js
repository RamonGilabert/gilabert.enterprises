// The sky is already there when the first flakes begin to gather.
// Start each tree point at a fixed place in the sky, so resizing the
// canvas or changing the framing never produces a second realization.
const duration = 5.6;
function makeOrigins() {
  const seeds=new Float32Array(tree.N*4);
  let seed=1138;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<tree.N;++i) {
    const j=i*4;
    seeds[j]=random()-.5;
    seeds[j+1]=random()-.5;
    seeds[j+2]=random()*2-1;
    // A slight upward progression, broken up by eddies of early and late points.
    seeds[j+3]=random()*.74+.18*clamp(tree.y[i]*.001)+.08*tree.flex[i];
  }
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
    const arc=origins[k+2], wait=origins[k+3];
    const start=wait*1.66;
    const u=smooth(start,3.24+wait*1.91+arc*.44,intro);
    const x=positions[j],y=positions[j+1];
    const ox=origins[k]*w+midX-x+wind*(1+arc);
    const oy=origins[k+1]*h+midY-y+lift*arc;
    const sweep=u*(.36+.89*arc);
    output[j]=x+(1-u)*(ox-sweep*oy);
    output[j+1]=y+(1-u)*(oy+sweep*ox);
    const glow=.046+.82*smooth(.84,1,abs(arc));
    output[j+2]=mix(glow,positions[j+2],smooth(.08,.96,u));
  }
  output.set(positions.subarray(tree.N*3,view.count*3),tree.N*3);
  return output;
}

// Keep the original text for accessibility and restore native shaping
// after the last letter comes into focus.
function revealLetters() {
  const invitation=document.querySelector('.invitation');
  if(!Element.prototype.animate || !invitation) return null;
  const original=invitation.innerHTML, players=[];
  let row=0;
  for(const line of invitation.children) {
    const text=line.textContent;
    line.textContent='';
    for(const char of text) {
      const letter=document.createElement('i');
      letter.textContent=char;
      line.append(letter);
      if(char===' ') continue;
      const blur=3+Math.random()*10;
      const start=310+row*195+Math.random()*1470;
      const length=1550+Math.random()*1760;
      const player=letter.animate([
        { opacity:0,filter:'blur('+blur+'px)' },
        { opacity:.12+Math.random()*.53,filter:'blur('+(blur*.36)+'px)',offset:.42 },
        { opacity:1,filter:'blur(0px)' }
      ],{ delay:start,duration:length,easing:'cubic-bezier(.24,.08,.24,1)',fill:'backwards' });
      players.push(player);
    }
    ++row;
  }
  const finish=()=>{
    for(const player of players) player.cancel();
    players.length=0;
    invitation.innerHTML=original;
  };
  Promise.all(players.map(player=>player.finished)).then(finish,()=>{});
  return { pause(){for(const p of players) p.pause()}, play(){for(const p of players) p.play()}, finish };
}
