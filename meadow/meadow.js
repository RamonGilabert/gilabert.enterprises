(() => {
'use strict';
const {art,scenes}=window.MeadowPieces;
const $=id=>document.getElementById(id);
const map=$('map'),ctx=map.getContext('2d'),n=9;
const ground=$('ground'),land=ground.getContext('2d'),root=document.documentElement;
const groups=[['house'],['wall'],['path','trail'],['tree'],['pond'],['grass','rock']];
const labels={house:'House',wall:'Wall',path:'Path',trail:'Trail',tree:'Tree',pond:'Pond',grass:'Grass',rock:'Rock',erase:'Eraser'};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const controls=[], storageKey='meadow.v1.';
let scene=0, choice='house', flipped=false, hover=-1, dirty=false, ready=false, space=false;
let breeze, noticeTimer, hintTimer, opened=false;
const idx=(i,j)=>i>=0&&i<n&&j>=0&&j<n?j*n+i:-1;
const tiles=Array.from({length:n*n},(_,k)=>{
 const i=k%n,j=Math.floor(k/n);
 return {i,j,k,x:(i-j)*.5,y:(i+j-n+1)*.25};
});
const order=tiles.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
const empty=()=>tiles.map(()=>plotCell(null,'erase',false));
function village(layout){
 const board=empty();
 for(const [id,i,j,f] of layout){
   if(idx(i,j)>=0 && Object.hasOwn(labels,id)) board[idx(i,j)]=plotCell(null,id,!!f);
 }
 return board;
}
function readBoard(item,index){
 try {
   const layout=JSON.parse(localStorage.getItem(storageKey+index));
   if(Array.isArray(layout)&&layout.length<=n*n&&layout.every(row=>Array.isArray(row)&&row.length===4&&
       Object.hasOwn(labels,row[0])&&Number.isInteger(row[1])&&Number.isInteger(row[2])&&idx(row[1],row[2])>=0)) return village(layout);
 }catch{}
 return village(item.layout);
}
const pages=scenes.map((s,i)=>({board:readBoard(s,i),back:[],forward:[]}));
let cells=pages[0].board;
function persist(){
 pages[scene].board=cells;
 try {
   const data=[];
   for(const {i,j,k} of tiles){
     const c=cells[k];
     if(c.id||c.path)data.push([c.id||(c.trail?'trail':'path'),i,j,Number(c.flip)]);
   }
   localStorage.setItem(storageKey+scene,JSON.stringify(data));
 }catch{} // Private browsing still keeps independent boards in memory.
}
function refreshHistory(){
 $('undo').disabled=!pages[scene].back.length;
 $('redo').disabled=!pages[scene].forward.length;
 invalidate();
}
function commit(next){
 const p=pages[scene];
 p.back.push(cells);
 if(p.back.length>100)p.back.shift();
 p.forward.length=0;
 cells=next;persist();refreshHistory();
}
function historyMove(redo=false){
 const {back,forward}=pages[scene],from=redo?forward:back,to=redo?back:forward;
 if(!from.length||pointers.size)return;
 to.push(cells);cells=from.pop();hover=-1;persist();refreshHistory();
}
$('undo').onclick=()=>historyMove();
$('redo').onclick=()=>historyMove(true);
function message(s,ms=1150){
 const el=$('notice');el.textContent=s;el.classList.add('visible');
 clearTimeout(noticeTimer);
 noticeTimer=setTimeout(()=>el.classList.remove('visible'),ms);
}
function hint(){
 clearTimeout(hintTimer);root.classList.remove('quiet');
 if(!opened)hintTimer=setTimeout(()=>root.classList.add('quiet'),4200);
}
function tools(show){
 opened=show;
 $('tray').hidden=!show;
 $('tools').setAttribute('aria-expanded',String(show));
 $('tools').querySelector('span').textContent=show?'Close':'Tools';
 root.classList.toggle('opened',show);hint();hover=-1;
 if(ready)resize();
}
function reveal(){
 if(reduced.matches)return;
 $('land').getAnimations?.().forEach(a=>a.cancel());
 $('land').animate?.([{opacity:.09},{opacity:1}],{duration:315,easing:'ease-out'});
}
function cycle(step=1){
 if(pointers.size||!ready)return;
 scene=(scene+scenes.length+step)%scenes.length;
 cells=pages[scene].board;
 fit();resize();refreshHistory();reveal();
 message(scenes[scene].name+'  ·  '+(scene+1)+' / '+scenes.length);
}
$('tools').onclick=()=>tools(!opened);
$('next').onclick=()=>cycle();
$('restore').onclick=()=>{
 if(pointers.size)return;
 commit(village(scenes[scene].layout));fit();reveal();message('Meadow restored');
};
function background(){
 const isWhite=root.classList.toggle('white');
 document.querySelector('meta[name="theme-color"]').content=isWhite?'#ffffff':'#93beea';
 $('background').setAttribute('aria-pressed',String(isWhite));
}
$('background').onclick=background;
let width=0,height=0,dpr=1,unit=1,centerX=0,centerY=0,dx=0,dy=0,zoom=1;
const tileSize=()=>unit*zoom;
function invalidate(){
 if(!dirty&&ready){dirty=true;requestAnimationFrame(paint);}
}
function styleID(id,t,state=cells){
 if(id!=='wall')return id;
 const f=state[t.k].flip;
 const joins=d=>{
   const other=state[idx(t.i+(f?0:d),t.j+(f?d:0))];
   return other?.id==='wall' && other.flip===f;
 };
 const before=joins(-1),after=joins(1);
 return before?(after?'wallFill':'wallEnd'):(after?'wallStart':'wall');
}
let groundKey='';
function resize(){
 const rect=map.getBoundingClientRect(),oldUnit=unit;
 width=rect.width;height=rect.height;
 dpr=Math.min(3,window.devicePixelRatio||1,Math.sqrt(6700000/Math.max(1,width*height)));
 for(const layer of [map,ground]){
   const w=Math.round(width*dpr),h=Math.round(height*dpr);
   if(layer.width!==w||layer.height!==h){layer.width=w;layer.height=h;groundKey='';}
 }
 const f=art.field;
 let left=-f.x*f.w,right=(1-f.x)*f.w,above=f.a*f.w*f.ratio,below=(1-f.a)*f.w*f.ratio;
 const original=village(scenes[scene].layout);
 for(const [id,i,j,flip] of scenes[scene].layout){
   const t=tiles[idx(i,j)],a=art[styleID(id,t,original)];
   if(!a)continue;
   const anchor=flip?1-a.x:a.x,span=a.w*variation(id,t);
   left=Math.min(left,t.x-span*anchor);right=Math.max(right,t.x+span*(1-anchor));
   above=Math.max(above,a.a*span*a.ratio-t.y);below=Math.max(below,t.y+(1-a.a)*span*a.ratio);
 }
 const top=Math.max(10,height*.064);
 const bottom=opened?$('tray').getBoundingClientRect().top-9:height-Math.min(height*.13,Math.max(62,height*.088));
 unit=Math.max(5,Math.min(width*(width<=620 ? .94 : .864)/(right-left),(bottom-top)/(above+below)));
 centerX=(width-(right+left)*unit)/2;centerY=(top+bottom+(above-below)*unit)/2;
 dx*=unit/oldUnit;dy*=unit/oldUnit;
 hover=-1;constrain();invalidate();
}
function fit(){ zoom=1;dx=dy=0;hover=-1;constrain();invalidate(); }
$('fit').onclick=fit;
function constrain(){
 const mx=tileSize()*(n-.8)*.5,my=tileSize()*(n-.5)*.25;
 dx=Math.max(-mx,Math.min(mx,dx));dy=Math.max(-my,Math.min(my,dy));
}
function changeZoom(factor,x=centerX,y=centerY){
 const next=Math.max(.65,Math.min(5,zoom*factor)),scale=next/zoom;
 dx+=(x-centerX-dx)*(1-scale);dy+=(y-centerY-dy)*(1-scale);
 zoom=next;hover=-1;constrain();invalidate();
}
function updatePalette(){
 for(const [i,options] of groups.entries()){
   const active=options.includes(choice),id=active?choice:options[0],b=controls[i];
   b.setAttribute('aria-pressed',String(active));
   b.setAttribute('aria-label',labels[id]+(options.length>1?' · select again for '+labels[options.find(o=>o!==id)]:''));
   b.title=options.map(o=>labels[o]).join(' or ')+' ('+(i+1)+')';
   const img=b.querySelector('img');
   if(img.getAttribute('src')!==art[id].src)img.src=art[id].src;
   img.style.scale=active&&flipped?'-1 1':'1 1';
   b.querySelector('strong').textContent=labels[id];
 }
 $('erase').setAttribute('aria-pressed',String(choice==='erase'));
 $('flip').disabled=['erase','path','trail'].includes(choice);
 $('flip').setAttribute('aria-pressed',String(flipped));
}
function select(id){
 if(!ready||pointers.size)return;
 arm();choice=id;flipped=false;updatePalette();invalidate();
 if(!opened)message(labels[choice],770);
}
function selectGroup(i){
 const options=groups[i];
 const index=(options.indexOf(choice)+1)%options.length;
 select(options[index]);
 if(options.length>1 && opened && !index)message('Select again for '+labels[options[1]].toLowerCase());
}
function flip(){
 if($('flip').disabled||pointers.size)return;
 flipped=!flipped;updatePalette();invalidate();
 if(hover<0)message(labels[choice]+(flipped?' flipped':' restored'),790);
}
$('flip').onclick=flip;
$('erase').onclick=()=>select('erase');
function makePalette(){
 for(const [i,options] of groups.entries()){
  const b=document.createElement('button');b.type='button';
  b.setAttribute('aria-keyshortcuts',String(i+1));
  b.innerHTML='<img alt="" draggable="false"><span><em>'+(i+1)+'</em><strong></strong></span>'+(options.length>1?'<small aria-hidden="true">⇄</small>':'');
  b.onclick=()=>selectGroup(i);controls.push(b);$('palette').append(b);
 }
 updatePalette();
}
function plotCell(c,tool=choice,flip=flipped){
 const path=tool==='trail'||tool==='path',id=path||tool==='erase'?'':tool;
 return {id,flip:!!id&&flip,path,trail:tool==='trail'};
}
function place(k,brush=null){
 if(k<0||!ready) return;
 const prev=brush?brush.next[k]:cells[k],c=plotCell(prev,brush?.tool,brush?.flip);
 if(prev.id===c.id && prev.flip===c.flip && prev.path===c.path && prev.trail===c.trail) return;
 if(brush){brush.next[k]=c; brush.changed=true; invalidate();return;}
 const next=cells.slice(); next[k]=c;
 commit(next);
}
const roadDirs=[[0,-1],[1,0],[0,1],[-1,0]];
function pathID(t,state){
 const base=state[t.k].trail?'trail':'path';
 if(!art[base+'0']) return base;
 let mask=0;
 for(let b=0;b<4;b++){
  const [di,dj]=roadDirs[b];
  const adj=idx(t.i+di,t.j+dj);
  const next=state[adj];
const threshold=next?.id==='house' && (next.flip?b===3:b===0);
if(adj<0||next?.path||threshold) mask|=1<<b;

 }
 return art[base+mask]?base+mask:base;
}
function diamond(x,y,w){
 ctx.beginPath(); ctx.moveTo(x,y-.25*w); ctx.lineTo(x+.5*w,y);
 ctx.lineTo(x,y+.25*w); ctx.lineTo(x-.5*w,y); ctx.closePath();
}
function variation(id,{i,j}){
  const z=((i*23+j*37+i*j*7+27)%101)/100;
  if(id==='grass')return .72+.46*z;
  if(id==='rock')return .6+.51*z;
  if(id==='tree')return .72+.53*z;
  return 1;
}
function draw(id,x,y,u,flip=false,alpha=1,extra=0){

 const a=art[id],w=a.w*u+extra,h=w*a.ratio;
 ctx.save(); ctx.globalAlpha=alpha; ctx.translate(x,y); if(flip)ctx.scale(-1,1);
 ctx.drawImage(a.turf||a.image,-a.x*w,-a.a*h,w,h);
 ctx.restore();
}
// Offsets and radii are relative to the object's projected width.
const shadeLayers={
 tree: [[.24,.115,.57,.265,.29],[.018,.012,.287,.126,.56]],
 house:[[.15,.072,.64,.31,.38],[.016,.011,.537,.265,.62]],
 rock: [[.092,.048,.50,.23,.29],[.018,.011,.423,.168,.51]],
 wall: [[.142,.068,.692,.246,.39],[.008,.018,.630,.171,.57]],
 grass:[[.056,.022,.48,.204,.15]],
 pond: [[.024,.012,.5,.223,.12]]
};
function shadow(id,x,y,u,flip){
 const w=art[id].w*u;
 for(const [ox,oy,rx,ry,alpha] of shadeLayers[id]||[]){
  ctx.save();
  ctx.translate(x+ox*w,y+oy*w); ctx.scale(w,w*.5);
  if(id==='wall') ctx.rotate((flip?-1:1)*Math.PI*.25);
  ctx.scale(rx,ry*2);
  const g=ctx.createRadialGradient(0,0,0,0,0,1);
  const tint='rgba(42,46,17,';
  g.addColorStop(0,tint+alpha+')');g.addColorStop(.44,tint+alpha*.77+')');
  g.addColorStop(.77,tint+alpha*.24+')');g.addColorStop(1,tint+'0)');
  ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
 }
}
function paint(){
 dirty=false;
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.clearRect(0,0,width,height);
 ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
 const u=tileSize(),px=centerX+dx,py=centerY+dy;
 const focus=hover>=0 && !pointers.size;
 const state=gesture?.brush?.next||(focus?cells.slice():cells);
 if(focus && choice!=='erase') state[hover]=plotCell(cells[hover]);
 const camera=[px,py,u,dpr,width,height].join('/');
 if(groundKey!==camera){
  groundKey=camera;
  land.setTransform(dpr,0,0,dpr,0,0);
  land.clearRect(0,0,width,height);
  land.imageSmoothingEnabled=true;land.imageSmoothingQuality='high';
  const f=art.field,w=f.w*u,h=f.ratio*w;
  land.save();
  const soft=Math.min(72,u*.19*dpr);
  land.shadowBlur=soft;
  land.shadowColor='rgba(34,58,66,.27)';
  land.shadowOffsetX=soft*.48;land.shadowOffsetY=soft*.68;
  land.drawImage(f.image,px-f.x*w,py-f.a*h,w,h);
  land.restore();
 }
 breeze?.view({width,height,dpr,px,py,u,cells:state});
 const visible=[];
 for(const t of order){
  const x=px+t.x*u,y=py+t.y*u;
  if(x<-2*u||x>width+2*u||y<-u*.65||y>height+2*u) continue;
  visible.push([t,x,y]);
 }
 for(const [t,x,y] of visible){
  if(state[t.k].path) draw(pathID(t,state),x,y,u,false,1,art.path0?Math.max(1.4,2.2/dpr):2);
 }
 for(const [t,x,y] of visible){
  const c=state[t.k];
  if(c.id) shadow(c.id,x,y,u*variation(c.id,t),c.flip);
 }
 for(const [t,x,y] of visible){
  const c=state[t.k],target=focus && hover===t.k;
  if(target){
   diamond(x,y,u*.97);
   ctx.fillStyle=choice==='erase'?'rgba(181,70,34,.32)':'rgba(255,255,240,.24)';ctx.fill();
   ctx.strokeStyle=choice==='erase'?'#ffe9db':'#fffef3';ctx.lineWidth=Math.max(1.5,Math.min(3,u*.02));ctx.stroke();
  }
  if(c.id){
   const alpha=target?(choice==='erase' ? .47 : .76):1;
   draw(styleID(c.id,t,state),x,y,u*variation(c.id,t),c.flip,alpha);
   if(c.id==='house'||c.id==='wall'){
    const {i,j}=t,v=((i*51+17*j+i*j*13+4)%23)/22,a=.124-.37*v;
    const edges=c.id==='house'?
     [[-.019,.262,.17+.045*v,.39],[.342,.126,.29-.05*v,.44],[-.422,.056,.185,.36]]:
     [[a,.058+a*.5,.19+.17*v,.81],[-.05,.064,.155+.065*v,.57]];
    for(const [x0,y0,span,opacity] of edges)
     draw('grass',x+x0*u*(c.flip?-1:1),y+y0*u,u*span/art.grass.w,false,alpha*opacity);
   }
   if(c.id==='wall'||c.id==='tree'){
    const wall=c.id==='wall',z=((Math.round(t.x*2)+4*Math.round(t.y*4)+54)%13)/12;
    const along=wall ? .378*(z-.5) : .13*(z-.45);
    const lift=wall ? .074+along*.5 : .066,extent=wall ? .167+.155*z : .215+.07*z;
    draw('grass',x+along*u*(c.flip?-1:1),y+lift*u,u*extent/art.grass.w,false,alpha*(wall ? .36+.39*z : .55));
   }
  }
 }
}
function hit(x,y){
 const X=(x-centerX-dx)/tileSize(),Y=(y-centerY-dy)/tileSize();
 if(choice==='erase'){
  for(let i=order.length-1;i>=0;i--){
   const t=order[i],c=cells[t.k]; if(!c.id)continue;
   const a=art[styleID(c.id,t)];
   const w=variation(c.id,t)*a.w,fx=(X-t.x)*(c.flip?-1:1)/w+a.x,fy=(Y-t.y)/(w*a.ratio)+a.a;
   if(fx<0||fy<0||fx>=1||fy>=1) continue;
   if(!a.alpha||a.alpha[(Math.floor(fy*80)*80+Math.floor(fx*80))*4+3]>48) return t.k;
  }
 }
 return idx(Math.round(2*Y+X+(n-1)/2),Math.round(2*Y-X+(n-1)/2));
}
const pointers=new Map();
let pinch=null,gesture=null;
function pair(){
 const [a,b]=pointers.values();
 return { x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) };
}
function point(e){ return {x:e.clientX,y:e.clientY}; }
function startStroke(){
 if(!gesture||gesture.moved||pointers.size!==1) return;
 gesture.moved=true;
 gesture.brush={tool:choice,flip:flipped,next:cells.slice(),visited:new Set(),point:gesture.start,last:-1};
 map.classList.add('placing');
 strokeTo(gesture.start);
}
function strokeTo(p){
 const b=gesture.brush,deltaX=p.x-b.point.x,deltaY=p.y-b.point.y;
 const count=Math.max(1,Math.ceil(Math.hypot(deltaX,deltaY)/(tileSize()*.1)));
 function dab(k){
  if(k>=0&&!b.visited.has(k)){b.visited.add(k);place(k,b);}
 }
 if(b.tool==='wall'){
  // A drag follows a single isometric axis, with an exact, reversible endpoint.
  if(b.origin===undefined) b.origin=hit(gesture.start.x,gesture.start.y);
  if(b.origin<0) b.origin=hit(p.x,p.y);
  if(b.origin<0) return;
  const t=tiles[b.origin],X=(p.x-centerX-dx)/tileSize(),Y=(p.y-centerY-dy)/tileSize();
  const i=2*Y+X+(n-1)/2,j=2*Y-X+(n-1)/2;
  const offset=b.flip?j-t.j:i-t.i;
  const steps=Math.min(n-1,Math.abs(Math.round(offset)));
  b.next=cells.slice(); b.visited.clear(); b.changed=false;
  for(let s=0;s<=steps;s++){
   const d=Math.sign(offset)*s;
   dab(idx(t.i+(b.flip?0:d),t.j+(b.flip?d:0)));
  }
  invalidate(); return;
 }
 for(let i=1;i<=count;i++){
  const k=hit(b.point.x+deltaX*i/count,b.point.y+deltaY*i/count);
  if(k===b.last)continue;
  if((b.tool==='trail'||b.tool==='path')&&k>=0&&b.last>=0){
   const t=tiles[k],prev=tiles[b.last];
   if(t.i!==prev.i&&t.j!==prev.j) dab(idx(t.i,prev.j));
  }
  dab(k); b.last=k;
 }
 b.point=p;
}
let chord=null, armed=false;
function arm(){
 armed=true;
 clearTimeout(hintTimer);if(!opened)root.classList.add('quiet');
}
map.addEventListener('pointerdown',e=>{
 if(!ready||e.button>1)return;
 if(e.isTrusted)map.setPointerCapture(e.pointerId);
 const p=point(e);
 pointers.set(e.pointerId,p);hover=-1;
 if(pointers.size===1){
  const pan=e.button===1||space||hit(p.x,p.y)<0;
  gesture={start:p,dx,dy,moved:pan,pan};
  if(!pan){
   arm();
   if(e.pointerType!=='touch'||e.shiftKey)startStroke();
   else gesture.timer=setTimeout(startStroke,145);
  }
  chord=null;
 }else{
  clearTimeout(gesture.timer);gesture.brush=null;gesture.moved=true;
  pinch=pair();
  chord=pointers.size===2&&e.pointerType==='touch'?{...pinch,t:e.timeStamp}:null;
 }
 invalidate();
});
map.addEventListener('pointermove',e=>{
 if(!ready)return;
 const p=point(e);
 if(pointers.has(e.pointerId)){
  pointers.set(e.pointerId,p);
  if(pointers.size>=2){
   const next=pair();
   if(chord&&(Math.abs(next.d-chord.d)>7||Math.hypot(next.x-chord.x,next.y-chord.y)>7))chord=null;
   if(!chord){
     changeZoom(next.d/pinch.d,pinch.x,pinch.y);
     dx+=next.x-pinch.x;dy+=next.y-pinch.y;constrain();invalidate();
   }
   pinch=next;
  }else if(gesture?.brush)strokeTo(p);
  else if(gesture){
   const dX=p.x-gesture.start.x,dY=p.y-gesture.start.y;
   if(gesture.pan){
    map.classList.add('drag');dx=gesture.dx+dX;dy=gesture.dy+dY;constrain();invalidate();
   }else if(!gesture.moved&&Math.hypot(dX,dY)>5){
    clearTimeout(gesture.timer);startStroke();strokeTo(p);
   }
  }
 }else if(!pointers.size&&e.pointerType!=='touch'){
   const k=armed&&!space?hit(p.x,p.y):-1;
   if(hover!==k){hover=k;invalidate();}
 }
 if(!pointers.size||gesture?.brush)breeze?.air(p.x,p.y);
});
map.addEventListener('pointerleave',()=>{hover=-1;breeze?.leave();invalidate();});
function release(e){
 if(!pointers.has(e.pointerId))return;
 const up=e.type==='pointerup';
 if(!up)chord=null;
 pointers.delete(e.pointerId);
 if(!pointers.size){
  clearTimeout(gesture?.timer);
  if(up && gesture){
   if(gesture.brush){
    strokeTo(point(e));
    if(gesture.brush.changed)commit(gesture.brush.next);
   }else if(!gesture.moved)place(hit(e.clientX,e.clientY));
  }
  map.classList.remove('drag','placing');
  gesture=null;pinch=null;
  if(chord&&e.timeStamp-chord.t<550)cycle();
  chord=null;
 }else if(pointers.size===1)gesture={start:[...pointers.values()][0],dx,dy,moved:true};
 else pinch=pair();
 hover=-1;invalidate();
}
for(const ev of ['pointerup','pointercancel','lostpointercapture'])map.addEventListener(ev,release);
function interrupt(){
 clearTimeout(gesture?.timer);pointers.clear();pinch=gesture=chord=null;
 hover=-1;space=false;map.classList.remove('pan','drag','placing');breeze?.leave();invalidate();
}
window.addEventListener('blur',interrupt);
map.addEventListener('wheel',e=>{
 e.preventDefault();
 if(!ready||pointers.size)return;
 const delta=e.deltaY*(e.deltaMode?16:1);
 changeZoom(Math.exp(-delta*(e.ctrlKey ? .009 : .0018)),e.clientX,e.clientY);
},{passive:false});
for(const ev of ['gesturestart','gesturechange','gestureend'])map.addEventListener(ev,e=>e.preventDefault());
window.addEventListener('keyup',e=>{
 if(e.key===' '){space=false;map.classList.remove('pan');}
});
document.addEventListener('keydown',e=>{
 if(!ready||e.defaultPrevented||e.isComposing||pointers.size||e.altKey)return;
 const k=e.key.toLowerCase();
 if(e.ctrlKey||e.metaKey){
   if(k==='z'){e.preventDefault();historyMove(e.shiftKey);}
   return;
 }
 if(e.repeat&&!k.startsWith('arrow')&&!['-','+','='].includes(k))return;
 if(k==='t')tools(!opened);
 else if(k==='escape'){tools(false);armed=false;hover=-1;map.focus({preventScroll:true});invalidate();}
 else if(k==='0'||(e.code==='Digit0'&&e.shiftKey))cycle(e.shiftKey?-1:1);
 else if(/^[1-6]$/.test(k))selectGroup(Number(k)-1);
 else if(k==='r')flip();
 else if(k==='f')fit();
 else if(k==='e')select('erase');
 else if(k==='b')background();
 else if(k==='+'||k==='=')changeZoom(1.25);
 else if(k==='-')changeZoom(.8);
 else if(k===' '&&e.target.tagName!=='BUTTON'){
  space=true;hover=-1;map.classList.add('pan');invalidate();
 }else if(k.startsWith('arrow')){
  map.focus({preventScroll:true});arm();
  const t=tiles[hover]||tiles[40],i=t.i+Number(k==='arrowright')-Number(k==='arrowleft');
  const j=t.j+Number(k==='arrowdown')-Number(k==='arrowup');
  const next=idx(i,j);hover=next===-1?t.k:next;invalidate();
 }else if(k==='enter'&&e.target===map)place(hover);
 else if((k==='delete'||k==='backspace')&&hover>=0){
  const next=cells.slice();next[hover]=plotCell(null,'erase');commit(next);
 }else return;
 e.preventDefault();
});
async function load(){
 await Promise.all(Object.entries(art).map(async ([id,a])=>{
  const image=new Image(); a.image=image; image.src=a.src;
  if(image.decode) await image.decode();
  else if(!image.complete) await new Promise((resolve,reject)=>{ image.onload=resolve; image.onerror=reject; });
  a.ratio=image.naturalHeight/image.naturalWidth;
  a.x??=.5; a.a??=.5; a.w??=1;
  if(id==='grass'){
   const layer=document.createElement('canvas');
   layer.width=image.naturalWidth;layer.height=image.naturalHeight;
   const g=layer.getContext('2d');
   g.drawImage(image,0,0);
   g.globalCompositeOperation='destination-in';
   g.scale(layer.width,layer.height);
   const fade=g.createRadialGradient(.49,.426,0,.49,.426,.545);
   for(const [position,alpha] of [[0,1],[.47,.93],[.74,.54],[1,0]]){
    fade.addColorStop(position,'rgba(255,255,255,'+alpha+')');
   }
   g.fillStyle=fade;g.fillRect(0,0,1,1);
   a.turf=layer;
  }
  if(id!=='field'&&!id.startsWith('path')&&!id.startsWith('trail')){
   try{
    const m=document.createElement('canvas'); m.width=80; m.height=80;
    const c=m.getContext('2d'); c.drawImage(a.turf||image,0,0,80,80); a.alpha=c.getImageData(0,0,80,80).data;
   }catch{}
  }
 }));
 makePalette();
 try{breeze=new window.MeadowBreeze($('wind'),art.field.image,art.field);}catch(error){console.warn(error);}
 ready=true; $('loading').remove();root.classList.add('ready');
 window.addEventListener('resize',resize);
 refreshHistory();resize();hint();
}
load().catch(error=>{
 console.error(error);
 const el=$('loading');
 if(el){el.classList.add('error');el.textContent='The meadow couldn’t load. Tap to try again.';el.onclick=()=>location.reload();}
});
})();
