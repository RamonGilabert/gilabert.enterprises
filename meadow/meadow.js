(() => {
'use strict';
const {art,scenes}=window.MeadowPieces;
const $=id=>document.getElementById(id);
const map=$('map'),ctx=map.getContext('2d'),root=document.documentElement;
// Keep the original coordinates and storage keys as the middle nine plots.
const n=65,pad=(n-9)/2;
const groups=[['house'],['wall','curve'],['path','trail'],['tree'],['pond'],['grass','rock']];
const labels={house:'House',wall:'Wall',curve:'Curve',path:'Path',trail:'Trail',tree:'Tree',pond:'Pond',grass:'Grass',rock:'Rock',erase:'Remove'};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const controls=[], storageKey='meadow.v2.', Drawing=window.MeadowInk;
const roadDirs=[[0,-1],[1,0],[0,1],[-1,0]];
let previousTool=null;
let scene=0, choice='grass', flipped=false, hover=-1, dirty=false, ready=false, space=false;
let breeze, noticeTimer, opened=false, hills=true, keyboardCursor=false;
const idx=(i,j)=>i>=-pad&&i<n-pad&&j>=-pad&&j<n-pad?(j+pad)*n+i+pad:-1;
const tiles=Array.from({length:n*n},(_,k)=>{
 const i=k%n-pad,j=Math.floor(k/n)-pad;
 return {i,j,k,x:(i-j)*.5,y:(i+j-8)*.25};
});
const order=tiles.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
const empty=()=>tiles.map(()=>plotCell(null,'erase',false));
function village(layout,drawing){
 const board=empty();
 let axes=0;
 board.ink=Drawing.load(drawing);
 for(const [id,i,j,f,stamps] of layout){
   if(idx(i,j)<0||!Object.hasOwn(labels,id))continue;
   const cell=board[idx(i,j)]=plotCell(null,id,f===1||f===true);
   if(id==='wall'){
    if(f>1&&f<=15)cell.bend=f;
    axes|=cell.bend?3:cell.flip?1:2;
   }
   if(stamps?.length)cell.stamps=stamps;
 }
 if(axes===3)unifyWalls(board,true);
 return board;
}
function copyBoard(source,edit=false){
 const next=source.slice();
 next.ink=edit?new Drawing(source.ink):source.ink;
 return next;
}
function readBoard(item,index){
 // Fall back to the previous board even if a newer save is unreadable.
 for(const key of [storageKey,'meadow.v1.'])try{
   const raw=localStorage.getItem(key+index);
   if(!raw)continue;
   const saved=JSON.parse(raw),layout=key===storageKey?saved?.plots:saved;
   if(Array.isArray(layout)&&layout.length<=n*n&&layout.every(row=>Array.isArray(row)&&
       (row.length===4||(row.length===5&&Array.isArray(row[4])&&row[4].length<=100&&
        row[4].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))))&&
       Object.hasOwn(labels,row[0])&&Number.isInteger(row[1])&&Number.isInteger(row[2])&&idx(row[1],row[2])>=0)) return village(layout,saved?.ink);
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
     if(!c.id&&!c.path)continue;
     // Orientation 0/1 retains the original saves. A turn stores its
     // connected sides in the same slot, in roadDirs order.
     const row=[c.id||(c.trail?'trail':'path'),i,j,c.bend||Number(c.flip)];
     if(c.stamps?.length)row.push(c.stamps);
     data.push(row);
   }
   localStorage.setItem(storageKey+scene,JSON.stringify({plots:data,ink:cells.ink.save()}));
 }catch{
   // A full quota should never silently discard an edit on reload.
   message('Storage full · changes kept in this tab',2800);
 }
}
function refreshHistory(){
 markJoint();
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
function tools(show,actions=false){
 markJoint();
 opened=show;
 $('controls').hidden=!show;
 $('tray').hidden=!show;
 $('actions').hidden=!show||!actions;
 $('tools').setAttribute('aria-expanded',String(show));
 $('tools').querySelector('span').textContent=show?'Close':'Tools';
 // Controls float above the scene. Opening, closing, and expanding the
 // palette must leave even a panned, magnified camera alone.
 root.classList.toggle('opened',show);hover=-1;
 if(keyboardCursor){keyboardCursor=false;invalidate();}
}
function reveal(){
 if(reduced.matches)return;
 if(breeze?.renderer.gl)return;
 map.getAnimations?.().forEach(a=>a.cancel());
 map.animate?.([{opacity:.09},{opacity:1}],{duration:315,easing:'ease-out'});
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
function windButton(paused){
 if(paused&&breeze?.scene&&(breeze.scene.landing||breeze.scene.drop)){
  breeze.scene.landing=breeze.scene.drop=breeze.scene.wake=null;
  invalidate();
 }
 const button=$('breeze');
 const title=paused?'Resume wind':'Pause wind';
 button.title=title+' (B)';
 button.setAttribute('aria-label',title);
 button.setAttribute('aria-pressed',String(!paused));
}
function toggleWind(){
 if(!breeze)return;
 breeze.pause(!breeze.paused);
 message(breeze.paused?'Wind paused':'Wind resumed',760);
}
$('breeze').onclick=toggleWind;
let width=0,height=0,dpr=1,unit=1,centerX=0,centerY=0,dx=0,dy=0,zoom=1;
const tileSize=()=>unit*zoom;
function invalidate(){
 if(!dirty&&ready){dirty=true;requestAnimationFrame(paint);}
}
function styleID(id,t,state=cells){
 // Stable species per plot, including after undo or reload.
 if(id==='tree'){
  if(scene===1&&t.i===2&&t.j===4)return 'tree'; // The Old Oak
  return ((t.i*13+t.j*7+t.i*t.j*3)%5+5)%5>=3?'maple':'tree';
 }
 if(id!=='wall')return id;
 if(state[t.k].bend)return turnStyle(state[t.k].bend);
 const f=state[t.k].flip;
 const joins=d=>{
   const other=state[idx(t.i+(f?0:d),t.j+(f?d:0))];
   return other?.id==='wall' && (other.bend ? !!(other.bend&(f?(d>0?1:4):(d>0?8:2))) : other.flip===f);
 };
 const before=joins(-1),after=joins(1);
 return before?(after?'wallFill':'wallEnd'):(after?'wallStart':'wall');
}

function resize(){
 const rect=map.getBoundingClientRect(),oldUnit=unit;
 if(rect.width!==width||rect.height!==height)markJoint();
 width=rect.width;height=rect.height;
 dpr=Math.min(2,window.devicePixelRatio||1,Math.sqrt(2380000/Math.max(1,width*height)));
 const w=Math.round(width*dpr),h=Math.round(height*dpr);
 if(map.width!==w||map.height!==h){map.width=w;map.height=h;}
 let left=-2.7,right=2.7,above=1.85,below=1.6;
 const original=village(scenes[scene].layout);
 for(const [id,i,j,flip] of scenes[scene].layout){
   const t=tiles[idx(i,j)],a=art[styleID(id,t,original)];
   if(!a||id==='grass')continue;
   const anchor=flip?1-a.x:a.x,span=a.w*variation(id,t);
   left=Math.min(left,t.x-span*anchor);right=Math.max(right,t.x+span*(1-anchor));
   above=Math.max(above,a.a*span*a.ratio-t.y+(id==='tree'&&hills?.22:0));below=Math.max(below,t.y+(1-a.a)*span*a.ratio);
 }
 const top=height*.085,bottom=height*.90;
 const span=Math.max(width<620?6.1:7.25,right-left+.58);
 unit=Math.max(5,Math.min(width/span,(bottom-top)/(above+below)));
 centerX=width*.5-(right+left)*unit*.5;
 centerY=(top+bottom+(above-below)*unit)*.5;
 dx*=unit/oldUnit;dy*=unit/oldUnit;
 hover=-1;constrain();invalidate();
}
function fit(){ markJoint();zoom=1;dx=dy=0;hover=-1;constrain();invalidate(); }
$('fit').onclick=fit;
function constrain(){
 const mx=tileSize()*10,my=tileSize()*5;
 dx=Math.max(-mx,Math.min(mx,dx));dy=Math.max(-my,Math.min(my,dy));
}
function changeZoom(factor,x=centerX,y=centerY){
 markJoint();
 const next=Math.max(.45,Math.min(5,zoom*factor)),scale=next/zoom;
 if(next===zoom)return;
 dx+=(x-centerX-dx)*(1-scale);dy+=(y-centerY-dy)*(1-scale);
 zoom=next;hover=-1;constrain();invalidate();
}
function updatePalette(){
 markJoint();
 for(const [i,options] of groups.entries()){
   const active=options.includes(choice),id=active?choice:options[0],b=controls[i];
   b.setAttribute('aria-pressed',String(active));
   b.setAttribute('aria-label',labels[id]+(options.length>1?' · select again for '+labels[options.find(o=>o!==id)]:''));
   b.title=options.map(o=>labels[o]).join(' or ')+' ('+(i+1)+')';
   const img=b.querySelector('img'),src=art[id==='curve'?'wall':id].src;
   if(img.getAttribute('src')!==src)img.src=src;
   img.style.scale=active&&flipped?'-1 1':'1 1';
   b.querySelector('strong').textContent=labels[id];
 }
 const remove=choice==='erase';
 map.classList.toggle('remove',remove);
 $('erase').setAttribute('aria-pressed',String(remove));
 $('erase').querySelector('span').textContent=remove?'Done':'Remove';
 $('erase').setAttribute('aria-label',remove?'Finish removing':'Remove');
 $('flip').disabled=['erase','path','trail','grass','pond'].includes(choice);
 $('flip').setAttribute('aria-pressed',String(flipped));
}
function select(id){
 if(!ready||pointers.size)return;
 previousTool=null;
 arm();chosen=true;choice=id;flipped=false;updatePalette();invalidate();
 if(!opened){
  const help={grass:'Grass  ·  Hold to raise a hill',pond:'Pond  ·  Paint or hold to widen',
    wall:'Wall  ·  Drag straight or press 2 for curves',curve:'Curved wall  ·  Draw freely'};
  message(help[choice]||labels[choice],help[choice]?1150:770);
 }
}
function selectGroup(i){
 const options=groups[i];
 const index=chosen?(options.indexOf(choice)+1)%options.length:0;
 select(options[index]);
 if(options.length>1 && opened && !index)message('Select again for '+labels[options[1]].toLowerCase());
}
function flip(){
 if($('flip').disabled||pointers.size)return;
 flipped=!flipped;updatePalette();invalidate();
 if(hover<0)message(labels[choice]+(flipped?' flipped':' restored'),790);
}
$('flip').onclick=flip;
function toggleRemove(quiet=false){
 if(!ready||pointers.size)return;
 if(previousTool){
  ({choice,flipped,chosen,armed,windOnly}=previousTool);
  previousTool=null;
 }else{
  previousTool={choice,flipped,chosen,armed,windOnly};
  arm();choice='erase';chosen=true;flipped=false;
 }
 updatePalette();invalidate();
 if(!quiet&&!opened)message(previousTool?'Remove  ·  R to return':windOnly?'Wind':labels[choice],850);
}
$('erase').onclick=()=>toggleRemove();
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
 if(!brush&&groundTools.has(choice)){
  const t=tiles[k],p={x:centerX+dx+t.x*tileSize(),y:centerY+dy+t.y*tileSize()};
  const b=newBrush(choice,p);
  gesture={brush:b};
  if(choice==='grass')b.surface=()=>2*t.y;
  strokeTo(p,true);finishStroke(b);gesture=null;
  if(b.changed){lastBrush=b;commit(b.next);}
  return;
 }
 const prev=brush?brush.next[k]:cells[k],c=plotCell(prev,brush?.tool,brush?.flip);
 if(prev.id===c.id && prev.flip===c.flip && prev.path===c.path && prev.trail===c.trail) return;
 if(brush){brush.next[k]=c; brush.changed=true; invalidate();return;}
 const next=copyBoard(cells); next[k]=c;
 commit(next);
}
// Assemble true half-length masonry returns, back legs first. Keeping
// each cap at full scale also keeps the stone courses lined up at bends.
function turnStyle(mask){
 const key='wallTurn'+mask;
 if(art[key])return key;
 const u=850,half=265,h=822,axis=604;
 const parts=[];
 for(const dir of [3,0,1,2]){
  if(!(mask&(1<<dir)))continue;
  const front=dir===1||dir===2,side=front?1:-1;
  const a=front?art.wallStart:art.wallEnd;
  const x=side*.225-a.x*a.w,y=side*.1125-a.a*a.w*a.ratio;
  const left=Math.max(0,((front?-40:-half)/u-x)/a.w);
  const right=Math.min(1,((front?half:40)/u-x)/a.w);
  parts.push({art:a,x,y,left,right,sign:dir===0||dir===2?-1:1});
 }
 art[key]={w:2*half/u,ratio:h/(2*half),x:.5,a:axis/h,parts};
 return key;
}
// Only the software renderer and the eraser need a flattened corner.
// WebGL simply clips and mirrors the original wall ends in place.
function wallImage(a){
 if(a.image)return a.image;
 const u=850,w=Math.round(a.w*u),h=Math.round(w*a.ratio);
 const image=a.image=sheet(w,h),out=image.getContext('2d');
 for(const part of a.parts){
  const {art:b,sign,left,right,x,y}=part;
  const src=b.image,span=(right-left)*b.w;
  out.save();out.translate(w*a.x,h*a.a);out.scale(sign*u,u);
  out.drawImage(src,left*src.width,0,(right-left)*src.width,src.height,
    x+left*b.w,y,span,b.w*b.ratio);
  out.restore();
 }
 return image;
}
function hitMask(a){
 if(a.alpha)return a.alpha;
 try{
  const c=sheet(80,80).getContext('2d',{willReadFrequently:true});
  c.drawImage(a.image||wallImage(a),0,0,80,80);
  return a.alpha=c.getImageData(0,0,80,80).data;
 }catch{return null;}
}
function roadLinks(t,state){
 let mask=0;
 for(let b=0;b<4;b++){
  const [di,dj]=roadDirs[b];
  const adj=idx(t.i+di,t.j+dj);
  const next=state[adj];
  const threshold=next?.id==='house' && (next.flip?b===3:b===0);
  if(next?.path||threshold)mask|=1<<b;
 }
 return mask;
}
function pathID(t,state,mask=roadLinks(t,state)){
 const base=state[t.k].trail?'trail':'path';
 return art[base+mask]?base+mask:base;
}
function diamond(x,y,w,ctx){
 ctx.beginPath(); ctx.moveTo(x,y-.25*w); ctx.lineTo(x+.5*w,y);
 ctx.lineTo(x,y+.25*w); ctx.lineTo(x-.5*w,y); ctx.closePath();
}
function variation(id,{i,j}){
  const z=(((i*23+j*37+i*j*7+27)%101+101)%101)/100;
  if(id==='grass')return .72+.46*z;
  if(id==='rock')return .6+.51*z;
  if(id==='tree')return .9+.425*z;
  return 1;
}
// Keep a tree's habit across camera changes, wind gusts and saved games.
// The root and the bottom of its trunk remain at the centre of the plot.
function treeForm(seed){
 return {
  spread:.985+.122*Math.sin(seed*2.391),
  lean:.082*Math.sin(seed*3.956)-.034,
  colour:Math.sin(seed*1.813)
 };
}
function draw(id,x,y,u,flip=false,alpha=1,extra=0,layer=ctx){

 const a=art[id],w=a.w*u+extra,h=w*a.ratio;
 layer.save(); layer.globalAlpha=alpha; layer.translate(x,y); if(flip)layer.scale(-1,1);
 layer.drawImage(a.image||wallImage(a),-a.x*w,-a.a*h,w,h);
 layer.restore();
}
// Offsets and radii are relative to the object's projected width.
const shadeLayers={
 tree: [[.16,.061,.34,.159,.17],[.018,.014,.198,.091,.34],[.004,.007,.098,.044,.72]],
 house:[[.22,.105,.735,.332,.43],[.016,.012,.575,.285,.58]],
 rock: [[.092,.048,.50,.23,.29],[.018,.011,.423,.168,.51]],
 wall: [[.107,.047,.93,.296,.25],[.004,.014,.862,.157,.57],[0,.029,.75,.078,.61]],
 grass:[[.056,.022,.48,.204,.15]],
 pond: [[.024,.012,.5,.223,.12]]
};
function shadow(id,x,y,u,flip,ctx=base,bend=0){
 if(bend){
  // The shadow of a return follows the two half walls at the corner.
  for(let i=0;i<4;i++)if(bend&(1<<i)){
   const side=i===0||i===1?1:-1,near=i===1||i===2?1:-1;
   shadow('wall',x+side*.127*u,y+near*.064*u,.63*u,side!==near,ctx);
  }
  return;
 }
 const w=art[id].w*u;
 // Project the cap or trunk along the incoming sunlight. Samples fan
 // out with distance from the base, softening only the far edge.
 if(id==='house'){
  // A pitched roof casts a longer shadow than its low eaves. Project the
  // far ridge and the side wall separately and soften the sunward edge.
  ctx.save();ctx.translate(x,y);ctx.scale(u,u);
  ctx.fillStyle='rgba(30,40,22,.047)';
  for(let i=0;i<9;i++){
   const d=Math.sqrt(i)*.021,dx=Math.cos(i*2.4)*d,dy=Math.sin(i*2.4)*d*.56;
   ctx.beginPath();ctx.moveTo(-.48,0);ctx.lineTo(.0,-.23);
   ctx.lineTo(.5,0);ctx.lineTo(.89+dx,.136+dy);ctx.lineTo(.771+dx,.271+dy);
   ctx.lineTo(.51+dx,.405+dy);ctx.lineTo(0,.252);
   ctx.closePath();ctx.fill();
  }
  ctx.restore();
 }
 if(id==='wall'||id==='tree'){
  const wall=id==='wall',s=flip?-1:1;
  ctx.save();ctx.translate(x,y);ctx.scale(u,u);
  ctx.fillStyle=wall?'rgba(34,37,19,.064)':'rgba(24,35,15,.049)';
  for(let i=0;i<12;i++){
   const angle=i*2.4,r=.018*Math.sqrt(i);
   const dx=(wall?.354:.526)+r*Math.cos(angle),dy=(wall?.129:.209)+.67*r*Math.sin(angle);
   ctx.beginPath();
   if(wall){
    ctx.moveTo(-.26*s,-.125);ctx.lineTo(.26*s,.135);
    ctx.lineTo(.26*s+dx,.135+dy);ctx.lineTo(-.26*s+dx,-.125+dy);
   }else{
    ctx.moveTo(-.071,.016);ctx.lineTo(.052,-.045);
    ctx.lineTo(dx+.046,dy-.026);ctx.lineTo(dx-.05,dy+.027);
   }
   ctx.closePath();ctx.fill();
  }
  ctx.restore();
 }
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
// The branch joints and water use the same spatial wind field as the grass.
// Screen space x is horizontal, z points toward the viewer.
function windAt(air,x,y){
 const u=Math.max(0,Math.min(air.cols-1.0001,x/air.dx-.5));
 const v=Math.max(0,Math.min(air.rows-1.0001,y/air.dy-.5));
 const i=2*((v|0)*air.cols+(u|0)),j=i+2*air.cols,dx=u%1,dy=v%1,a=air.data;
 const axis=(p,q)=>(a[p]+dx*(a[p+2]-a[p]))*(1-dy)+(a[q]+dx*(a[q+2]-a[q]))*dy;
 return [axis(i,j),axis(i+1,j+1)];
}
function sheet(w,h){
 const c=document.createElement('canvas');
 c.width=Math.ceil(w);c.height=Math.ceil(h);
 return c;
}
function ramp(v){v=Math.min(1,Math.max(0,v));return v*v*(3-2*v);}
function randomStream(seed){
 let n=(seed+911)>>>0;
 return ()=>((n=Math.imul(n,1664525)+1013904223>>>0) / 4294967296);
}
// 3D boughs. Rest positions are measured on the oak in units of crown
// width and given depths to match the 30 degree orthographic camera.
// Each group is supported by the indicated fork. The airy fringe of
// each cluster is its own leaf texture, so the gaps open in a breeze.
// Each pivot follows a visible fork. Coordinates are fractions of image
// width, including y, so the two species can have different aspect ratios.
const boughs=[
 [.297,.681,.068,[[.088,.659,.065,.12,.102],[.171,.728,.06,.122,.107],[.122,.482,.072,.153,.13],[.212,.527,.052,.138,.109]]],
 [.401,.637,-.11,[[.59,.698,-.113,.14,.096],[.777,.615,-.13,.149,.105],[.937,.576,-.071,.093,.116],[.863,.453,-.09,.15,.101]]],
 [.444,.428,-.074,[[.887,.353,-.092,.115,.102],[.757,.257,-.124,.101,.138],[.63,.209,-.07,.147,.122],[.467,.142,-.09,.115,.086]]],
 [.317,.43,.025,[[.105,.284,.049,.099,.105],[.179,.214,.041,.117,.098],[.263,.141,.039,.103,.098],[.34,.125,.06,.114,.087]]],
 [.321,.483,.133,[[.314,.313,.145,.154,.136],[.46,.283,.109,.124,.145],[.489,.462,.143,.123,.098]]],
 [.504,.49,.09,[[.646,.376,.102,.154,.108],[.68,.508,.131,.15,.109],[.54,.591,.128,.102,.111]]]
];
const mapleBoughs=[
 [.339,.757,-.043,[[.144,.752,-.013,.094,.096],[.25,.778,-.06,.083,.109],[.11,.567,.012,.1,.118],[.204,.486,.023,.106,.136]]],
 [.39,.718,-.089,[[.553,.691,-.1,.116,.095],[.657,.774,-.105,.133,.097],[.805,.585,-.116,.144,.101]]],
 [.542,.466,-.035,[[.797,.205,-.064,.097,.135],[.721,.119,-.041,.109,.121],[.561,.193,-.077,.116,.111],[.675,.251,-.091,.128,.115]]],
 [.324,.528,.054,[[.177,.349,.034,.124,.099],[.297,.284,.063,.095,.121],[.4,.346,.041,.106,.096]]],
 [.401,.559,.097,[[.298,.442,.113,.129,.12],[.435,.454,.089,.107,.107],[.503,.295,.103,.104,.11]]],
 [.498,.556,.084,[[.629,.433,.106,.14,.087],[.807,.418,.081,.093,.059],[.673,.594,.128,.148,.092],[.486,.616,.09,.122,.069]]]
];
// Integrate damped angular motion analytically. Each axis can rebound
// after the load lifts. Heavy wood takes longer to turn than twigs.
class Joint {
 constructor(f,d){this.f=f;this.d=d;this.x=this.z=this.vx=this.vz=0;}
 step(x,z,dt){
  if(dt>.35){this.x=x;this.z=z;this.vx=this.vz=0;return;}
  if(dt<=0)return;
  const f=this.f,d=this.d,decay=Math.exp(-d*dt);
  const a=Math.cos(f*dt)*decay,b=Math.sin(f*dt)*decay/f;
  const u=this.x-x,v=this.z-z;
  this.x=x+(a+d*b)*u+b*this.vx;this.z=z+(a+d*b)*v+b*this.vz;
  this.vx=(a-d*b)*this.vx-b*(f*f+d*d)*u;
  this.vz=(a-d*b)*this.vz-b*(f*f+d*d)*v;
 }
}
// Rotate a segment about an axis perpendicular to the wind. Segment
// lengths are preserved. Return projected displacements at the tip.
function flex(dx,dy,dz,x,z){
 const r=Math.hypot(x,z);
 if(r<1e-6)return [0,0];
 const nx=x/r,nz=z/r,h=(.5*dz-dy)/.8660254;
 const along=nx*dx+nz*dz,s=Math.sin(r),c=Math.cos(r)-1;
 const t=along*c+h*s,up=h*c-along*s;
 return [nx*t,.5*nz*t-.8660254*up];
}
class Tree {
 constructor(a,joints,px,py){
  this.image=a.image;
  this.px=px;this.py=py;this.boughs=joints;
  this.trees=new Map();
  this.footX=a.x;this.footY=a.a*a.ratio;this.aspect=a.ratio;
  this.shadows=[this.shadeMap(1),this.shadeMap(-1)];
  // The trunk and the leaf clusters share one full-resolution texture.
  // Cut only the hearts of the moving clusters out of the fixed crown.
  const mask=this.mask=sheet(256,256),c=mask.getContext('2d');
  c.setTransform(256,0,0,256/a.ratio,0,0);
  c.fillStyle='white';c.fillRect(0,0,1,a.ratio);
  const rng=randomStream(90);
  this.clusters=joints.map(([ax,ay,az,sprays])=>{
   const group=sprays.map(([x,y,z,r,s])=>{
    c.save();c.translate(x,y);c.scale(r,s);
    const hole=c.createRadialGradient(0,0,.12,0,0,.52);
    hole.addColorStop(0,'black');hole.addColorStop(1,'rgba(0,0,0,0)');
    c.fillStyle=hole;c.fillRect(-1,-1,2,2);c.restore();
    return {x,y,z,r,s,phase:rng()*Math.PI*2,soft:.043+rng()*.027};
   });
   return {ax,ay,az,group};
  });
 }
 // Only the Canvas fallback needs separate, feathered branch images.
 prepareCanvas(){
  const n=Math.min(700,this.image.naturalWidth),h=n*this.aspect;
  const bark=this.bark=sheet(n,h),k=bark.getContext('2d');
  k.drawImage(this.image,0,0,n,h);
  // The red channel cutout is opaque. Convert it to an alpha stencil.
  const stencil=sheet(256,256),c=stencil.getContext('2d');
  c.drawImage(this.mask,0,0);
  const img=c.getImageData(0,0,256,256);
  for(let i=0;i<img.data.length;i+=4)img.data[i+3]=img.data[i];
  c.putImageData(img,0,0);
  k.globalCompositeOperation='destination-in';
  k.drawImage(stencil,0,0,n,h);
  for(const {group} of this.clusters)for(const tip of group){
   const {x,y,r,s}=tip;
   const card=tip.leaf=sheet(2*r*n,2*s*n),l=card.getContext('2d');
   l.drawImage(this.image,(r-x)*n,(s-y)*n,n,h);
   l.globalCompositeOperation='destination-in';
   l.scale(r*n,s*n);
   const fade=l.createRadialGradient(1,1,.55,1,1,1);
   fade.addColorStop(0,'black');fade.addColorStop(1,'#0000');
   l.fillStyle=fade;l.fillRect(0,0,2,2);
  }
 }
 shadeMap(sign){
  const s=sheet(336,125),c=s.getContext('2d'),rng=randomStream(76);
  // Project overlapping leaf masses toward the ground along the same
  // sun vector used by the grass pass. Smaller gaps let flecks through.
  for(const [,,,list] of this.boughs)for(const [x,y,z,r,b] of list){
   const height=(this.footY-y+.5*z)/.866;
   for(let i=0;i<14;i++){
    const px=sign*(x-this.footX)+.76*height+(rng()-.5)*r*1.26;
    const py=z*.5+.31*height+(rng()-.5)*b*1.14;
    const w=96*r*(.5+rng()*.61);
    c.save();c.translate(122+px*128,30+py*128);c.scale(w,w*.56);
    const g=c.createRadialGradient(0,0,0,0,0,1.6);
    g.addColorStop(0,'rgba(26,32,13,.33)');g.addColorStop(.56,'rgba(24,30,12,.135)');g.addColorStop(1,'rgba(30,38,12,0)');
    c.fillStyle=g;c.fillRect(-1.6,-1.6,3.2,3.2);c.restore();
   }
  }
  return s;
 }
 update(seed,x,y,w,sign,air,time,form){
  let o=this.trees.get(seed);
  if(!o||o.sign!==sign||time<o.time){

   const rng=randomStream(Math.imul(seed,733));
   const joints=this.boughs.map((_,i)=>{
    const joint=new Joint(8.6+i*.91+.8*rng(),6+.5*i);
    joint.pitch=(rng()-.5)*.145;
    joint.yaw=(rng()-.5)*.155;
    return joint;
   });
   o={sign,form,trunk:new Joint(6.85,5.1),joints,time:time-1};
   this.trees.set(seed,o);
  }
  const dt=time-o.time;
  if(dt<=0)return o;
  o.time=time;
  let mx=0,mz=0;
  for(let i=0;i<this.clusters.length;i++){
   const {group}=this.clusters[i],joint=o.joints[i];
   let ax=0,az=0;
   for(const tip of group){
    const [wx,wz]=windAt(air,x+sign*(tip.x-this.footX)*w*form.spread,y+(tip.y-this.footY)*w);
    ax+=sign*wx;az+=wz;
   }
   ax/=group.length;az/=group.length;
   mx+=ax;mz+=az;
   joint.step(ax,az,dt);
  }
  o.trunk.step(mx/this.clusters.length,mz/this.clusters.length,dt);
  return o;
 }
 shade(ctx,x,y,w,o,alpha){
  ctx.save();
  ctx.globalAlpha=alpha;
  const sx=w*(1.+(o.form.spread-1)*.57);
  ctx.drawImage(this.shadows[Number(o.sign<0)],x-122/128*sx+(.078*o.trunk.x+.65*o.form.lean)*o.sign*w,
    y+(-30/128+.041*o.trunk.z)*w,sx*336/128,w*125/128);
  ctx.restore();
 }
 pose(o,t,seed,visit,compact=false){
  const f=o.trunk,phase=seed*1.919;
  const trunkAngle=o.form.lean+.055*f.x;
  const cs=Math.cos(trunkAngle),sn=Math.sin(trunkAngle);
  const turn=(x,y)=>[this.px+(x-this.px)*cs-(y-this.py)*sn,
                     this.py+(x-this.px)*sn+(y-this.py)*cs];
  const base=this.py-.026,top=this.py+.026,mid=(this.aspect+base)*.5;
  visit(.5,mid,.5,(this.aspect-base)*.5,.5,mid,0,0,1);
  const [cx,cy]=turn(.5,top*.5);
  visit(.5,top*.5,.5,top*.5,cx,cy,trunkAngle,compact?-1:1,1);
  for(let i=0;i<this.clusters.length;i++){
   const {ax,ay,az,group}=this.clusters[i],joint=o.joints[i];
   const drift=flex(ax-this.px,ay-this.py,az,0,.060*f.z);
   const speed=Math.min(1,Math.hypot(joint.x,joint.z));
   for(const tip of group){
    // In a dense wood keep all six moving forks, with one distinct
    // spray per fork. The rest of the leaves stay on the crown.
    if(compact&&tip!==group[(seed+i)%group.length])continue;
    const {x,y,z,r,s,soft}=tip;
    const wave=phase+tip.phase+t*(3.2+soft*17);
    const flutter=Math.sin(wave)*(.002+speed*.011)+Math.sin(wave*2.47)*(.001+speed*.007);
    const [dx,dy]=flex(x-ax,y-ay,z-az,joint.pitch+soft*joint.x+flutter,joint.yaw+soft*joint.z+.36*flutter);
    const [u,v]=turn(x+drift[0]+dx,y+drift[1]+dy);
    const angle=trunkAngle+joint.pitch+.042*joint.x+.061*joint.z+flutter*1.35;
    const light=1.+.64*joint.yaw+.028*joint.x+.036*joint.z+flutter*2.;
    visit(x,y,r,s,u,v,angle,2,light,tip);
   }
  }
 }
 cards(data,at,item,t,compact){
  const {motion:o,seed,plot}=item;
  const aspect=this.aspect;
  this.pose(o,t,seed,(x,y,r,s,u,v,angle,part,light)=>{
   const c=Math.cos(angle),sn=Math.sin(angle);
   data[at++]=u;data[at++]=v;
   data[at++]=r*c;data[at++]=r*sn;
   data[at++]=-s*sn;data[at++]=s*c;
   data[at++]=part;data[at++]=light;
   data[at++]=x;data[at++]=y/aspect;
   data[at++]=r;data[at++]=s/aspect;
   data.set(plot,at);at+=8;
  },compact);
  return at;
 }
 draw(ctx,o,w,t,seed){
  if(!this.bark)this.prepareCanvas();
  ctx.save();ctx.scale(w*o.form.spread,w);ctx.translate(-this.footX,-this.footY);
  this.pose(o,t,seed,(x,y,r,s,u,v,angle,part,light,tip)=>{
   ctx.save();ctx.translate(u,v);ctx.rotate(angle);
   if(tip)ctx.drawImage(tip.leaf,-r,-s,r*2,s*2);
   else{
    const n=this.bark.width;
    ctx.drawImage(this.bark,0,(y-s)*n,n,s*2*n,-r,-s,r*2,s*2);
   }
   ctx.restore();
  });
  ctx.restore();
 }

}

// Clumps rooted on the near side of a footprint render after the bark
// or stone. Each blade is an arc in the wind's vertical plane. Only
// these short patches need a second pass in front of the objects.
class Verge {
 constructor(id,seed,flip,skip){
  const rng=randomStream(seed*173);
  this.blades=[];
  const mound=(x,y,rx,ry,height,n)=>{
   for(let k=0;k<n;k++){
    const a=Math.PI*2*rng(),r=Math.sqrt(rng());
    const dx=r*Math.cos(a),dy=r*Math.sin(a);
    const u=x+rx*dx,v=y+ry*dy;
    const len=height*(1-.55*r*r)*(.36+.78*rng());
    const openness=rng()+.16*dx-.14*r;
    const root=.0039+rng()*.005;
    const lean=.095+.54*(rng()-.48)+.21*dx,roll=.66*(rng()-.5)+.16*dy;
    if(k%skip===0)this.blades.push({u,v,len,root:root*Math.min(2,Math.sqrt(skip)),openness,lean,roll});
   }
  };
  if(id==='tree'){
   mound(-.086,.015,.102,.042,.133,79);
   mound(.093,.013,.122,.044,.119,87);
   mound(.006,.054,.161,.043,.115,145);
   mound(-.035,.026,.077,.022,.113,61);
  }else if(id==='rock'){
   mound(-.012,.087,.18,.046,.095,75);
  }else if(id==='house'){
   // The two flanks are clear of the doorstep.
   const s=flip?-1:1;
   mound(.017*s,.227,.097,.023,.071,65);
   mound(.332*s,.084,.069,.020,.058,34);
   mound(-.436*s,.043,.048,.021,.071,34);
  }else if(id==='wall'){
   const x=rng()*.36-.168;
   mound(flip?-x:x,.068+x*.5,.067,.017,.066,35);
  }
  this.blades.sort((a,b)=>a.v-b.v);
  this.bands=[[],[],[],[],[],[]];
  for(const blade of this.blades){
   this.bands[Math.max(0,Math.min(5,Math.floor(blade.openness*6)))].push(blade);
  }
 }
 draw(ctx,x,y,size,wind){
  const [wx,wz]=windAt(wind,x,y-.029*size);
  // Occlude the near edge of the prop with the meadow itself. This
  // keeps the blades in the same light and wind as their neighbours.
  const alpha=ctx.globalAlpha;
  ctx.save();
  ctx.globalCompositeOperation='destination-out';
  ctx.fillStyle='#000';
  ctx.translate(x,y);ctx.scale(size,size);
  for(let i=0;i<this.bands.length;i++){
   const group=this.bands[i];
   ctx.beginPath();
   for(const {u,v,len,root,lean,roll} of group){
    const dx=lean+wx*1.6,dz=roll+wz*1.6;
    const force=Math.sqrt(dx*dx+dz*dz)+1e-5;
    const half=1.31*(1-Math.exp(-force));
    const chord=len*Math.sin(half)/half;
    const sn=Math.sin(1.18*half),cs=Math.cos(1.18*half);
    const tx=u+chord*sn*dx/force,ty=v+chord*(.5*sn*dz/force-.866*cs);
    const bend=chord*Math.tan(half*.5);
    const mx=(u+tx)*.5-bend*cs*dx/force,my=(v+ty)*.5-bend*(.5*cs*dz/force+.866*sn);
    ctx.moveTo(u-root*.5,v);
    ctx.quadraticCurveTo(mx-root*.51,my,tx,ty);
    ctx.quadraticCurveTo(mx+root*.51,my,u+root*.5,v);
    ctx.closePath();
   }
   ctx.globalAlpha=alpha*(.28+.124*i);ctx.fill();
  }
  ctx.restore();
 }
}

// A shallow water surface in the same 2:1 projection as the meadow.
// Sample the summed slopes of short wind waves to light the pond. The
// shoreline, reeds and stones keep their original, unmoving silhouettes.
// Hand traced bank in the asset's local coordinates. Let the sunken
// shore show through in the shallows and beneath the three lily pads.
const bank=[[48,158,178],[65,141,187],[91,116,202],[130,101,212],
      [183,90,225],[248,80,248],[294,86,278],[374,104,307],[455,119,353],
      [522,128,318],[571,140,296],[618,147,312],[679,161,294],[729,183,267],
      [755,194,249],[781,208,211]];
// Use the same waterline for the grass roots and for moving reflections.
// The lookup is in world coordinates so it stays accurate when flipped.
function makeShore(a){
 const x0=bank[0][0],x1=bank[bank.length-1][0],scale=a.w/845;
 const limits=new Float32Array(2*845);
 for(let x=x0,i=0;x<=x1;x++){
  while(bank[i+1][0]<x)i++;
  const s=bank[i],e=bank[i+1],f=(x-s[0])/(e[0]-s[0]);
  for(let k=1;k<=2;k++)limits[2*x+k-1]=2*scale*(s[k]+(e[k]-s[k])*f-398*a.a);
 }
 return (dx,dz)=>{
  const x=dx/scale+845*a.x;
  const i=Math.max(x0,Math.min(x1,Math.round(x)));
  return Math.max((x0-x)*scale,(x-x1)*scale,limits[i*2]-dz,dz-limits[i*2+1]);
 };
}
class PondSurface {
  constructor(){
    this.shore=makeShore(art.pond);
    this.states=new Map();
    this.cos=Float32Array.from({length:2048},(_,i)=>Math.cos(i*Math.PI/1024));
    // Wave period in world units, direction toward the far bank, steepness.
    this.waves=[[102,-.37,.43],[62,.42,.57],[41,.215,.83],[31,-.17,.66],
                [29,.67,.44],[21,.21,.58],[16,-.52,.34],[13,.39,.27]]
      .map(([lambda,a,s])=>({k:2048/lambda,x:Math.sin(a),z:-Math.cos(a),s,
        speed:2048*Math.sqrt(286/lambda)}));
  }
  current(seed,t,wx,wz){
    let p=this.states.get(seed);
    if(!p||t<p.t||t-p.t>2){
      p={t,x:0,z:0,u:wx,v:wz};
      this.states.set(seed,p);
    }
    const dt=Math.min(.1,t-p.t),f=1-Math.exp(-5*dt);
    p.u+=(wx-p.u)*f;p.v+=(wz-p.v)*f;
    p.x+=p.u*dt*115;p.z+=p.v*dt*115;p.t=t;
    return p;
  }
  mesh(w){
    const h=Math.round(w*398/845);
    const surface=document.createElement('canvas');
    surface.width=w;surface.height=h;
    const ctx=surface.getContext('2d');
    const image=ctx.createImageData(w,h);
    const data=image.data;
    const size=Math.ceil(.40*w*h);
    // Bilinear coordinates of each visible water sample on the air grid.
    // At distance, use fewer nodes and retain the same travelling waves.
    const cols=w<95?5:w<150?9:15,rows=w<95?3:w<150?5:9;
    const node=new Uint16Array(size),weights=new Float32Array(4*size);
    const wake=new Float32Array(2*size);
    const ix=new Uint32Array(size),light=new Float32Array(4*size),phase=new Int16Array(8*size);
    const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
    const sq=x=>x*x;
    const fall=(x,y)=>Math.exp(-x*x-y*y);
    let n=0;
    for(let j=0;j<h;++j){
      let segment=0;
      for(let i=0;i<w;++i){
        const x=(i+.5)*845/w,y=(j+.5)*398/h;
        if(x<48||x>781)continue;
        while(x>bank[segment+1][0])segment++;
        const a=bank[segment],b=bank[segment+1],f=(x-a[0])/(b[0]-a[0]);
        const top=a[1]+(b[1]-a[1])*f,bottom=a[2]+(b[2]-a[2])*f;
        if(y<=top||y>=bottom)continue;
        let weight=smooth((y-top)/40)*smooth((bottom-y)/59);
        if(x>490&&x<610&&y<180){
          for(const [cx,cy,r] of [[529,139,15],[547,150,12],[570,147,10]]){
            weight*=smooth((sq((x-cx)/r)+sq(2*(y-cy)/r)-1)*.3);
          }
        }
        weight*=1-.9*fall((x-678)/102,(y-216+.26*(x-651))/15);
        if(weight<.01)continue;
        const p=4*(j*w+i);
        ix[n]=p;
        const sky=fall((x-233)/215,(y-153)/148);
        const gold=fall((x-168-.3*(y-142))/116,(y-125)/70);
        const green=fall((x-472)/135,(y-127)/45);
        const glint=fall((x-165-.44*(y-141))/57,(y-140)/48);
        // Subtle, broad reflected colour fields. Sparkle comes only from
        // normals turning into the light, never from a per-frame random draw.
        light[n*4]=89+58*sky+64*gold-16*green;
        light[n*4+1]=122+34*sky+20*gold-20*green;
        light[n*4+2]=119+29*sky-23*gold-28*green;
        light[n*4+3]=glint+.063*sky;
        data[p+3]=Math.round(172*weight);
        const X=x+1.8*Math.cos(y*.047+x*.017);
        const Z=y*2+3*Math.sin(x*.018-y*.013)+.7*Math.sin(x*.074+y*.116);
        for(let m=0;m<8;m++){
          const wave=this.waves[m];
          phase[8*n+m]=Math.round(wave.k*(wave.x*X+wave.z*Z));
        }
        const col=x*(cols-1)/845,row=y*(rows-1)/398;
        const u=col%1,v=row%1;
        node[n]=4*(Math.floor(row)*cols+Math.floor(col));
        weights[4*n]=(1-u)*(1-v);
        weights[4*n+1]=u*(1-v);
        weights[4*n+2]=(1-u)*v;
        weights[4*n+3]=u*v;
        // The two choppy wave families run across one another. A little
        // refraction breaks up the crests without changing the shoreline.
        wake[2*n]=23*(X-.12*Z+6*Math.sin(Z*.042+X*.018));
        wake[2*n+1]=23*(Z+.17*X+5*Math.sin(X*.055-Z*.019));
        n++;
      }
    }
    this.grid={surface,ctx,image,ix,light,phase,w,n,cols,rows,node,weights,wake};
  }
  // Short waves form in local patches of moving air. A gust excites them
  // quickly and leaves a short wake that dies down more slowly. Integrate
  // the drift separately from the slope so a reversing gust stays smooth.
  stress(state,dt,wx,wz,sample){
    const {cols,rows}=this.grid,count=cols*rows*4;
    const init=state.flow?.length!==count;
    if(init){
      state.flow=new Float32Array(count);
      state.nodes=new Float32Array(count);
    }
    const flow=state.flow,nodes=state.nodes;
    const follow=init?1:1-Math.exp(-13*dt);
    const decay=init?1:1-Math.exp(-4.2*dt);
    const relax=Math.exp(-4*dt), travel=dt*284;
    let sx=0,sz=0;
    for(let j=0,p=0;j<rows;j++)for(let i=0;i<cols;i++,p+=4){
      const wind=sample?sample(i/(cols-1),j/(rows-1)):null;
      const x=wind?wind[0]:wx,z=wind?wind[1]:wz;
      const vx=flow[p]+=(x-flow[p])*follow;
      const vz=flow[p+1]+=(z-flow[p+1])*follow;
      sx+=vx;sz+=vz;
      const speed=Math.sqrt(vx*vx+vz*vz);
      const impulse=Math.abs(x-vx)+Math.abs(z-vz);
      const drive=Math.min(1,Math.max(0,(speed-.16)*1.79+impulse*.96));
      const wake=nodes[p+2]+nodes[p+3];
      const energy=wake+(drive-wake)*(drive>wake?follow:decay);
      const along=.11+.78*(vx*vx+.001)/(speed*speed+.002);
      nodes[p+2]+=((along*energy)-nodes[p+2])*(init?1:Math.min(1,follow*1.6));
      nodes[p+3]=energy-nodes[p+2];
    }
    sx*=4/count;sz*=4/count;
    state.u+=sx*travel;state.v+=sz*travel;
    for(let p=0;p<count;p+=4){
      // Bound shear by allowing short local deviations to fade back
      // into the mean surface current, avoiding stagnant phase seams.
      const x=flow[p+2]=relax*flow[p+2]+(flow[p]-sx)*travel;
      const z=flow[p+3]=relax*flow[p+3]+(flow[p+1]-sz)*travel;
      nodes[p]=23*(x-.12*z);
      nodes[p+1]=23*(z+.17*x);
    }
  }
  draw(ctx,width,height,t,wx,wz,seed,dpr,sample){
    const pixels=width*dpr;
    const w=Math.min(this.limit||354,pixels<120?90:pixels<200?124:pixels<340?160:pixels<555?212:pixels<790?274:354);
    if(this.grid?.w!==w)this.mesh(w);
    const g=this.grid;
    if(g.t!==t||g.seed!==seed){
      let state=this.states.get(seed);
      if(!state||t<state.t||t-state.t>2){

        state={t,dx:0,dz:0,x:wx,z:wz,u:0,v:0};
        this.states.set(seed,state);
      }
      const dt=Math.min(.12,t-state.t);
      this.stress(state,dt,wx,wz,sample);
      state.t=t;
      // The outer wave field responds after the wind arrives. A passing
      // gust changes both the drift and which headings gain the most energy.
      const follow=1-Math.exp(-5*dt);
      state.x+=(wx-state.x)*follow;
      state.z+=(wz-state.z)*follow;
      state.dx+=dt*state.x*115;
      state.dz+=dt*state.z*115;
      const {x,z,dx,dz}=state;
      const strength=Math.min(1,Math.hypot(x,z));
      const phase0=[],ax=[],az=[];
      for(let m=0;m<8;m++){
        const wave=this.waves[m];
        const alignment=x*wave.x+z*wave.z;
        const amp=wave.s*(.65+.8*strength+.48*Math.abs(alignment));
        phase0[m]=Math.round((seed*39+87)*(m+1)*(m+3)-wave.k*(dx*wave.x+dz*wave.z)-wave.speed*t);
        ax[m]=amp*wave.x;
        az[m]=amp*wave.z;
      }
      const {phase,ix,light,n,image,node,weights,wake,cols}=g;
      const row=cols*4,field=state.nodes;
      const driftX=23*(state.u-.12*state.v)+seed%2048;
      const driftZ=23*(state.v+.17*state.u)+seed%1537;
      const lut=this.cos,data=image.data;
      const [p0,p1,p2,p3,p4,p5,p6,p7]=phase0;
      const [x0,x1,x2,x3,x4,x5,x6,x7]=ax;
      const [z0,z1,z2,z3,z4,z5,z6,z7]=az;
      for(let i=0,j=0;i<n;i++,j+=8){
        const a=lut[(phase[j]+p0)&2047],b=lut[(phase[j+1]+p1)&2047];
        const c=lut[(phase[j+2]+p2)&2047],d=lut[(phase[j+3]+p3)&2047];
        const e=lut[(phase[j+4]+p4)&2047],f=lut[(phase[j+5]+p5)&2047];
        const u=lut[(phase[j+6]+p6)&2047],v=lut[(phase[j+7]+p7)&2047];
        const sx=a*x0+b*x1+c*x2+d*x3+e*x4+f*x5+u*x6+v*x7;
        const sz=a*z0+b*z1+c*z2+d*z3+e*z4+f*z5+u*z6+v*z7;
        const p=ix[i],q=4*i;
        const r=node[i],s=r+4,m=r+row,o=m+4;
        const A=weights[q],B=weights[q+1],C=weights[q+2],D=weights[q+3];
        const X=wake[2*i]-driftX-(field[r]*A+field[s]*B+field[m]*C+field[o]*D);
        const Z=wake[2*i+1]-driftZ-(field[r+1]*A+field[s+1]*B+field[m+1]*C+field[o+1]*D);
        const ex=field[r+2]*A+field[s+2]*B+field[m+2]*C+field[o+2]*D;
        const ez=field[r+3]*A+field[s+3]*B+field[m+3]*C+field[o+3]*D;
        const rough=ex+ez;
        const front=ex*lut[(.32*X+.071*Z)&2047]+ez*lut[(.37*Z-.053*X)&2047];
        const wakeX=ex*(lut[X&2047]+.61*lut[(1.81*X-.23*Z)&2047]);
        const wakeZ=ez*(lut[Z&2047]+.68*lut[(1.67*Z+.33*X)&2047]);
        const streak=(wakeX+wakeZ)*(1.65+front*.7);
        // Fresnel lobe on the moving crests, cool troughs and narrower
        // warm reflections where small wavelets catch the sun.
        const slope=sz+.38*sx+streak+.48*front;
        const edge=Math.max(0,slope);
        const crest=edge*edge/(3.8+.9*edge*edge);
        const facing=.93*slope-1.43,across=sx+1.2*wakeX;
        const sun=(light[q+3]+.13*rough)/(1+3*facing*facing+1.25*across*across);
        const glitter=rough*Math.max(0,1-2.5*Math.abs(facing)-Math.abs(across))*(1+.45*u);
        const sparkle=(82+42*rough)*crest*crest+236*sun+106*glitter;
        const roll=slope*14/(1+.31*Math.abs(slope))+front*14-rough*22;
        data[p]=light[q]+sparkle+roll;
        data[p+1]=light[q+1]+sparkle*.94+roll;
        data[p+2]=light[q+2]+sparkle*.78+roll*.87;
      }
      g.ctx.putImageData(image,0,0);
      g.t=t;g.seed=seed;
    }
    ctx.save();
    ctx.drawImage(g.surface,0,0,width,height);
    ctx.restore();
  }
}

// Keep road coverage and the shadows received by grass in world space.
// Changing the camera, drawing grass or animating a branch never touches
// these images. Transparent gutters prevent clamping across the horizon.
const elevations=new Float32Array(tiles.length);
const floor=$('lanes'),base=floor.getContext('2d');
let trees,pond,actors=[],flowing=false,lastPaint=-1,lastBrush=null;
let geometry,roads,shadows;
// The plots already form a spatial index. Visit just the rows of the
// diamond grid that can reach this patch of land, in the same order as
// the full board. A stroke no longer recopies the whole painting.
class TerrainPatches {
 constructor(state){this.state=state;this.ink=state.ink;}
 within({x0,x1,z0,z1}){
  const {state}=this,list=[];
  const first=Math.max(-2*pad,Math.ceil(2*(z0-2)+8));
  const last=Math.min(2*(n-pad-1),Math.floor(2*(z1+2)+8));
  for(let sum=first;sum<=last;sum++){
   const left=Math.max(-pad,sum-(n-pad-1),Math.ceil(sum*.5+x0-2));
   const right=Math.min(n-pad-1,sum+pad,Math.floor(sum*.5+x1+2));
   for(let i=left;i<=right;i++){
    const k=idx(i,sum-i),c=state[k],t=tiles[k];
    if(c.stamps&&t.x>=x0-1&&t.x<=x1+1&&2*t.y>=z0-1&&2*t.y<=z1+1){
     for(const [x,z,weight] of c.stamps)list.push({x,y:z*.5,id:'grass',weight});
    }
    if(!c.path&&(!c.id||c.id==='grass'&&c.stamps))continue;
    list.push({x:t.x,y:t.y,id:c.id||(c.trail?'trail':'path'),flip:c.flip,
      links:c.path?roadLinks(t,state):0,shore:c.id==='pond'?pond.shore:null});
    if(c.bend)list.push({x:t.x,y:t.y,id:'wall',flip:true});
   }
  }
  return list;
 }
}
function describe(state,previous,grass){
 const patches=new TerrainPatches(state),snapshot=grass?previous.snapshot:state.slice();
 if(grass)return {state,patches,snapshot,pieces:previous.pieces,paths:previous.paths};
 const pieces=[],paths=[],prior=previous?.snapshot;
 let bounds;
 for(const t of order){
  const c=state[t.k];
  if(prior&&c!==prior[t.k]){
    // A wall end, a path junction and the old brush stamps can all
    // change when their neighbour is replaced. Include those margins.
    const x=t.x,z=2*t.y;
    bounds??={x0:x,x1:x,z0:z,z1:z};
    bounds.x0=Math.min(bounds.x0,x-2);bounds.x1=Math.max(bounds.x1,x+2);
    bounds.z0=Math.min(bounds.z0,z-2);bounds.z1=Math.max(bounds.z1,z+2);
  }
  if(c.path)paths.push({t,style:pathID(t,state)});
  else if(c.id&&c.id!=='grass'){
   const id=c.id,style=styleID(id,t,state),seed=t.k+scene*n*n;
   pieces.push({id,t,style,art:art[style],sign:c.flip?-1:1,seed,bend:c.bend,form:id==='tree'?treeForm(seed):null,
     tree:id==='tree'?trees[style]:null,bank:id==='pond'?bank:null,scale:variation(id,t)});
  }
 }
 return {state,patches,pieces,paths,snapshot,bounds};
}
// Bounds include feathered shadow tails. Index by plot so a drag can
// repaint one small area even if there are hundreds of pieces elsewhere.
function extent(p){
 const {t,scale:s=1,tree,id}=p;
 if(!id)return [t.x-.54,t.y-.28,t.x+.54,t.y+.28];
 if(tree)return [t.x-1.75*s,t.y-.4*s,t.x+2.93*s,t.y+1.2*s];
 return [t.x-s,t.y-.56*s,t.x+1.04*s,t.y+.56*s];
}
function worldMap(previous,list,road){
 if(previous?.list===list)return previous;
 const entries=new Map(),changed=[],all=[];
 for(const p of list){
  const k=p.t.k,old=previous?.entries.get(k);
  const bounds=extent(p);
  const key=road?p.style:p.tree?p.style+':'+p.seed+':'+p.sign:p.bend?p.style:p.id+p.sign;
  entries.set(k,{bounds,key});all.push(bounds);
  if(!old||old.key!==key){
   changed.push(bounds);
   if(old)changed.push(old.bounds);
  }
 }
 if(previous)for(const [k,old] of previous.entries)if(!entries.has(k))changed.push(old.bounds);
 if(!changed.length&&previous){
  previous.list=list;
  return previous;
 }
 const canvas=previous?.canvas||sheet(1,1),c=canvas.getContext('2d');
 const layer={canvas,list,entries,count:list.length,scene};
 if(!list.length){
  canvas.width=canvas.height=1;
  layer.box=[0,0,1,1];
  return layer;
 }
 const combine=(items)=>{
  let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
  for(const [x0,y0,x1,y1] of items){
   x=Math.min(x,x0);y=Math.min(y,y0);r=Math.max(r,x1);b=Math.max(b,y1);
  }
  return [x,y,r,b];
 };
 const [x,y,r,b]=combine(all);
 let box=previous?.box;
 const reuse=previous?.sent&&previous.count&&previous.scene===scene&&
   x>=box[0]&&y>=box[1]&&r<=box[0]+box[2]&&b<=box[1]+box[3]&&
   box[2]*box[3]<4*(r-x+3)*(b-y+2);
 if(!reuse){
  const margin=road?1:1.25;
  const left=Math.floor(x-margin),top=Math.floor(y-margin*.5);
  const w=Math.ceil(r+margin)-left,h=Math.ceil(b+margin*.5)-top;
  box=[left,top,w,h];
  const resolution=Math.min(road?288:104,2040/Math.max(w,h),Math.sqrt((road?1960000:950000)/(w*h)));
  layer.W=Math.ceil(w*resolution);layer.H=Math.ceil(h*resolution);
 }else{
  layer.W=previous.W;layer.H=previous.H;
 }
 layer.box=box;
 const sx=layer.W/box[2],sy=layer.H/box[3];
 let ix=0,iy=0,endX=layer.W,endY=layer.H;
 if(reuse){
  const [left,top,right,bottom]=combine(changed);
  ix=Math.max(0,Math.floor((left-box[0])*sx)-2);
  iy=Math.max(0,Math.floor((top-box[1])*sy)-2);
  endX=Math.min(endX,Math.ceil((right-box[0])*sx)+2);
  endY=Math.min(endY,Math.ceil((bottom-box[1])*sy)+2);
  layer.offset=[ix,iy];
 }
 if(canvas.width!==endX-ix)canvas.width=endX-ix;
 if(canvas.height!==endY-iy)canvas.height=endY-iy;
 c.setTransform(1,0,0,1,0,0);
 c.clearRect(0,0,canvas.width,canvas.height);
 c.setTransform(sx,0,0,sy,-box[0]*sx-ix,-box[1]*sy-iy);
 c.imageSmoothingQuality='high';
 for(let i=0;i<list.length;i++){
  const [x0,y0,x1,y1]=all[i];
  if((x0-box[0])*sx>endX||(y0-box[1])*sy>endY||(x1-box[0])*sx<ix||(y1-box[1])*sy<iy)continue;
   const {id,t,style,scale,sign,tree,form,bend}=list[i];
  if(road)draw(style,t.x,t.y,1,false,1,.02,c);
  else{
   if(tree)tree.shade(c,t.x,t.y,scale*art[style].w,{sign,form,trunk:{x:0,z:0}},.70);
   shadow(id,t.x,t.y,scale,sign<0,c,bend);
  }
 }
 return layer;
}
function paint(){
 dirty=false;
 const brush=gesture?.brush?.changed?gesture.brush:lastBrush?.next===cells?lastBrush:null;
 lastBrush=null;
 finishStroke(brush);
 const state=brush?.next||cells,old=breeze.scene;
 const layered=!!breeze.renderer.gl;
 root.classList.toggle('layered',layered);
 const u=tileSize(),px=centerX+dx,py=centerY+dy;
 const focus=keyboardCursor&&hover>=0&&!pointers.size?{...tiles[hover],erase:choice==='erase'}:null;
 const ink=state.ink,area=brush?.drawing?ink.area:null;
 const local=brush?.drawing&&!brush.objects&&geometry&&
    (geometry.state===state||geometry.state===cells||geometry.state===brush.source);
 const changed=!geometry||geometry.state!==state||area||brush&&!brush.drawing;
 if(changed)geometry=describe(state,geometry,local);
 const {patches,pieces,paths}=geometry;
 const view={width,height,dpr,px,py,u,patches,hills,focus,unit,ink};
 if(!breeze.paused&&!reduced.matches){
  const previous=old?.ink===ink?old:null;
  view.landing=brush?.landing||previous?.landing;
  view.drop=brush?.drop||previous?.drop;
  view.wake=brush?.wake||previous?.wake;
 }
 if(changed&&old&&old.hills===hills){
  // A history jump or a cancelled pinch may swap the entire drawing.
  // Only the live stroke knows exactly which region has changed.
  view.dirt=local?area:ink===old.ink&&!brush?.drawing?geometry.bounds:null;
  view.prior=old.patches;
 }
 if(brush?.drawing){ink.area=null;brush.objects=false;}
 if(layered){
  view.roads=roads=worldMap(roads,paths,true);
  view.shadows=shadows=worldMap(shadows,pieces,false);
 }else{
  if(floor.width!==map.width||floor.height!==map.height){
   floor.width=map.width;floor.height=map.height;
  }
  base.setTransform(dpr,0,0,dpr,0,0);
  base.clearRect(0,0,width,height);
  base.imageSmoothingEnabled=true;base.imageSmoothingQuality='high';
  for(const {t,style} of paths)draw(style,px+t.x*u,py+t.y*u,u,false,1,Math.max(1.4,2.2/dpr),base);
 }
 const ground=breeze.renderer.ground(view);
 if(!layered)Drawing.software(base,ground,view);
 const alive=new Set();
 let pools=0,forest=0,cover=0;
 actors=view.actors=[];flowing=!!view.glints?.length;
 elevations.fill(0);
 const skip=pieces.length>140?12:pieces.length>65?6:pieces.length>30?3:1;
 for(const p of pieces){
  const {id,t,style,seed,scale,sign}=p;
  const lift=p.tree?ground.elevation(t.x,2*t.y):0;
  elevations[t.k]=.8660254*lift;
  const x=px+t.x*u,y=py+(t.y-elevations[t.k])*u;
  const size=u*scale,w=p.art.w*size,h=w*p.art.ratio;
  const left=x-(sign>0?p.art.x:1-p.art.x)*w,top=y-p.art.a*h;
  const pad=p.tree?w*.26:0;
  if(left+w+pad<0||left-pad>width||top+h+pad<0||top-pad>height)continue;
  alive.add(seed);
  if(id==='pond')pools++;
  if(p.tree){forest++;cover+=w*h;}
  const item={...p,x,y,w,size,lift};
  if(layered&&p.tree){
   const span=sign*scale*p.art.w*p.form.spread,foot=t.y-elevations[t.k];
   // Two attributes shared by this tree's branches. The sign of the
   // final component selects the oak or maple texture pair.
   item.plot=new Float32Array([t.x-span*p.art.x,foot-p.art.a*h/u,span,w/u,
     foot,lift,p.form.colour,(style==='tree'?1:-1)*p.tree.py/p.art.ratio]);
  }
  actors.push(item);
  if(!layered){
   shadow(id,x,y,size,sign<0,base,p.bend);
   if(id!=='pond')item.verge=new Verge(id,seed,sign<0,skip);
  }
  if(id==='pond'||p.tree||item.verge)flowing=true;
 }
 // Keep the motion history during a continuous stroke or camera gesture.
 for(const cache of [trees.tree.trees,trees.maple.trees,pond.states]){
  for(const key of cache.keys())if(!alive.has(key))cache.delete(key);
 }
 view.crowded=forest>42&&cover>width*height*2.2;
 pond.limit=pools>155?44:pools>70?66:pools>30?94:pools>10?130:pools>4?174:442;
 breeze.view(view);
}
function renderVillage(wind,t,edit){
 const layered=!!breeze.renderer.gl;
 if(!edit&&(!flowing||dirty||(!layered&&t-lastPaint<1/30)))return;
 lastPaint=t;
 for(const p of actors){
  if(p.tree)p.motion=p.tree.update(p.seed,p.x,p.y,p.w,p.sign,wind,t,p.form);
  if(layered&&p.id==='pond'){
   const [wx,wz]=windAt(wind,p.x,p.y);
   p.drift=pond.current(p.seed,t,wx*p.sign,wz);
  }
 }
 if(layered)return;
 // The fallback preserves the same plot ordering, camera and controls.
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.clearRect(0,0,width,height);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';
 if(breeze.scene.glints?.length)Drawing.sparkle(ctx,breeze.scene,t);
 for(const p of actors)if(p.tree)p.tree.shade(ctx,p.x,p.y,p.w,p.motion,.49);
 const u=tileSize(),poolDPR=Math.min(dpr,pond.limit<442 ? .9 : 1.6);
 const cursor=breeze.scene.focus;
 if(cursor){
  diamond(centerX+dx+cursor.x*u,centerY+dy+cursor.y*u,u*.97,ctx);
  ctx.fillStyle=cursor.erase?'rgba(181,70,34,.32)':'rgba(255,255,240,.24)';ctx.fill();
  ctx.strokeStyle=cursor.erase?'#ffe9db':'#fffef3';ctx.lineWidth=Math.max(1.5,Math.min(3,u*.02));ctx.stroke();
 }
 for(const p of actors){
  const {x,y,id,style,size,sign,seed,w,verge}=p;
  if(p.tree){
   ctx.save();ctx.translate(x,y);ctx.scale(sign,1);
   p.tree.draw(ctx,p.motion,w,t,seed);
   ctx.restore();
  }else{
   draw(style,x,y,size,sign<0,1,0,ctx);
   if(id==='pond'){
    const a=art.pond,h=w*a.ratio;
    const [wx,wz]=windAt(wind,x,y);
    ctx.save();ctx.translate(x,y);ctx.scale(sign,1);ctx.translate(-a.x*w,-a.a*h);
    pond.draw(ctx,w,h,t,wx*sign,wz,seed,poolDPR,(s,r)=>{
     const [vx,vz]=windAt(wind,x+sign*(s-a.x)*w,y+(r-a.a)*h);
     return [vx*sign,vz];
    });
    ctx.restore();
   }
  }
  if(verge)verge.draw(ctx,x,y,size,wind);
 }
}

function hit(x,y,state=cells,erase=choice==='erase'){
 const X=(x-centerX-dx)/tileSize(),Y=(y-centerY-dy)/tileSize();
 if(erase){
  for(let i=order.length-1;i>=0;i--){
   const t=order[i],c=state[t.k]; if(!c.id||c.id==='grass')continue;
   const style=styleID(c.id,t,state),a=art[style];
   const w=variation(c.id,t)*a.w;
   let fx=(X-t.x)*(c.flip?-1:1)/w,fy=(Y-t.y+elevations[t.k])/w;
   if(c.id==='tree'){
    const {px,py,trees:poses}=trees[style],seed=t.k+scene*n*n;
    const pose=poses.get(seed),form=pose?.form||treeForm(seed);
    fx/=form.spread;
    const angle=form.lean+.055*(pose?.trunk.x||0);
    const x=fx+a.x-px,y=fy+a.a*a.ratio-py;
    if(y<0){
     fx=px-a.x+Math.cos(angle)*x+Math.sin(angle)*y;
     fy=py-a.a*a.ratio-Math.sin(angle)*x+Math.cos(angle)*y;
    }
   }
   fx+=a.x;fy=fy/a.ratio+a.a;
   if(fx<0||fy<0||fx>=1||fy>=1) continue;
   const mask=hitMask(a);
   if(!mask||mask[(Math.floor(fy*80)*80+Math.floor(fx*80))*4+3]>48) return t.k;
  }
 }
 return idx(Math.round(2*Y+X+4),Math.round(2*Y-X+4));
}
const pointers=new Map();
let pinch=null,gesture=null;
function pair(){
 const [a,b]=pointers.values();
 return { x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) };
}
function point(e){ return {x:e.clientX,y:e.clientY}; }
// Reconstruct old connected wall tiles as real centre lines. In particular,
// a sideways run meeting the end of another run should share the corner.
function unifyWalls(board,repair=false){
 const segments=[],nodes=new Map();
 for(const t of tiles){
  const c=board[t.k];
  if(c.id!=='wall')continue;
  const mask=c.bend||(c.flip?5:10);
  let connected=0;
  for(let i=0;i<4;i++){
   const [di,dj]=roadDirs[i],other=board[idx(t.i+di,t.j+dj)];
   if(other?.id!=='wall')continue;
   if((mask&1<<i)||((other.bend||(other.flip?5:10))&1<<((i+2)%4)))connected|=1<<i;
  }
  const shape=(connected&5)&&(connected&10)?connected| (c.bend||0):mask|connected;
  nodes.set(t.k,shape);
 }
 if(!nodes.size)return false;
 if(repair){
  // Some early saves left out the plot at a turn. Bridge it only when
  // two perpendicular runs both point into an empty plot. Preserve gaps
  // between parallel ends (gates), paths and occupied plots.
  const missing=[];
  for(const t of tiles){
   const c=board[t.k];
   if(c.id||c.path)continue;
   let mask=0;
   for(let i=0;i<4;i++){
    const [di,dj]=roadDirs[i],arm=nodes.get(idx(t.i+di,t.j+dj));
    const back=1<<((i+2)%4);
    if(arm&back&&arm&(1<<i)&&nodes.get(idx(t.i+di*2,t.j+dj*2))&back)mask|=1<<i;
   }
   if([3,6,9,12].includes(mask))missing.push([t.k,mask]);
  }
  for(const [k,mask] of missing)nodes.set(k,mask);
 }
 for(const [k,mask] of nodes){
  const t=tiles[k],x=t.x,z=2*t.y;
  for(let d=0;d<4;d++)if(mask&1<<d){
   const [di,dj]=roadDirs[d],neighbor=idx(t.i+di,t.j+dj);
   const joined=nodes.get(neighbor)&(1<<((d+2)%4));
   if(joined&&neighbor<k)continue;
   const r=joined?.5:.25;
   segments.push([x,z,x+(di-dj)*r,z+(di+dj)*r]);
  }
  board[k]=cleared(board[k]);board.ink.touch(x,z,1.6);
 }
 let walls=board.ink.walls;
 for(const segment of segments)walls=Drawing.join(walls,segment);
 board.ink.walls=walls;
 return true;
}
function cleared(c){
 return c.stamps?.length?{...plotCell(null,'grass',false),stamps:c.stamps}:plotCell(null,'erase',false);
}
const groundTools=new Set(['grass','wall','curve','pond','path','trail','erase']);
function newBrush(selected,p,shift=false){
 const tool=selected==='curve'?'wall':selected;
 const straight=selected==='wall'||shift&&(tool==='wall'||tool==='path'||tool==='trail');
 const drawing=groundTools.has(tool),next=copyBoard(cells,drawing);
 const b={tool,flip:flipped,next,source:cells,drawing,straight,point:p,visited:new Set(),carry:0,changed:false};
 if(tool==='grass'||tool==='erase')b.surface=breeze.renderer.ground(breeze.scene).brushSurface();
 if(tool==='wall'){
  b.assist=straight&&!shift;
  b.touch=gesture?.touch;
  b.original=cells.ink;
  // Until a stroke actually touches an old tile, leave its original
  // artwork alone. The projected copy is only used for hit testing.
  if(cells.some(c=>c.id==='wall')){
   const projected=copyBoard(cells,true);
   if(unifyWalls(projected)){
    b.legacy=projected;b.plain=next;
    b.original=new Drawing(projected.ink);
   }
  }
 }
 if(tool==='pond')b.pools=tiles.filter(t=>next[t.k].id==='pond');
 if(tool==='path'||tool==='trail'){
  b.targets=[];
  for(const t of tiles){
   const c=next[t.k];
   if(c.path)b.targets.push({x:t.x,z:2*t.y});
   if(c.id==='house')b.targets.push({x:t.x+(c.flip?.25:-.25),z:2*t.y+.25});
  }
 }
 return b;
}
function startStroke(){
 if(!gesture||gesture.moved||pointers.size!==1)return;
 gesture.moved=true;
 const b=gesture.brush=newBrush(choice,gesture.start,gesture.straight);
 map.classList.add('placing');
 strokeTo(gesture.start);
 if(b.tool==='grass'||b.tool==='pond')growOnHold(b);
}
// Growth is based on elapsed time. Lifting the pointer, blurring the
// window, starting a pinch or cancelling a pen stroke stops it immediately.
function growOnHold(b){
 const grow=()=>{
  if(gesture?.brush!==b||pointers.size!==1)return;
  const now=performance.now(),dt=Math.min(.1,(now-b.time)/1000);
  if(dt>.014&&b.tip){
   b.time=now;b.held+=dt;
   const {x,z}=b.tip;
   if(b.tool==='pond'){
    // Take one measurement per pause. Even a long hold cannot feed
    // the expanding shoreline back into the size of the brush.
    b.base??=Math.max(waterBrush,b.next.ink.bankDistance(x,z,waterLimit));
    const t=b.held,delta=.19*(t-.20*(1-Math.exp(-5*t))),room=waterLimit-b.base;
    b.pool=delta>=room*Math.PI*.5?waterLimit:b.base+room*Math.sin(delta/room);
    lake(b,x,z,x,z,b.pool);
   }else{
    const radius=.88+.63*Math.min(1,b.held*.65);
    b.next.ink.stroke(3,x,z,radius,x,z,dt*1.36);
   }
   if(b.next.ink.area){b.changed=true;invalidate();}
  }
  if(b.tool==='pond'?b.pool!==waterLimit:b.held<3.2)b.grow=requestAnimationFrame(grow);
  else b.grow=null;
 };
 b.grow=requestAnimationFrame(grow);
}
function moving(b,x,z){
 const water=b.tool==='pond';
 if(!b.rest||Math.hypot(x-b.rest.x,(z-b.rest.z)*(water?.5:1))>(water?Math.min(.04,3/tileSize()):.055)){
  b.rest={x,z};b.time=performance.now()+(water?345:145);b.held=0;
  if(water){b.base=b.pool=null;}
  if(b.grow===null)growOnHold(b);
 }
}
// Equally spaced hill dabs on the frozen, projected ground. The first
// dab makes a low mound. A second pass adds to it up to a rounded crest.
function hill(b,x,z,end){
 const ink=b.next.ink;
 const stamp=(x,z,mass)=>ink.stroke(3,x,z,.86+.22*ink.read(x,z,3)/255,x,z,mass);
 if(!b.tip)stamp(x,z,.275);
 else{
  const dx=x-b.tip.x,dz=z-b.tip.z,len=Math.hypot(dx,dz),spacing=.095;
  for(let d=spacing-b.carry;d<=len&&len>0;d+=spacing){
   stamp(b.tip.x+dx*d/len,b.tip.z+dz*d/len,.066);
  }
  b.carry=(b.carry+len)%spacing;
  if(end&&b.carry>.04)stamp(x,z,.055*b.carry/spacing);
 }
 b.tip={x,z};moving(b,x,z);
}
// A stroke touching an original illustrated pool absorbs its existing
// footprint. Other pools retain their individual shoreline illustrations.
function absorb(b,t){
 const ink=b.next.ink,c=b.next[t.k],s=c.flip?-1:1,z=2*t.y;
 ink.stroke(0,t.x+.42*s,z+.145,.405,t.x-.43*s,z-.11);
 ink.stroke(0,t.x+.16*s,z+.025,.528,t.x-.125*s,z);
 b.next[t.k]=cleared(c);b.objects=true;
}
const waterBrush=.45,waterLimit=1.14;
function lake(b,x,z,ax,az,radius){
 const ink=b.next.ink;
 for(const t of b.pools){
  if(b.next[t.k].id!=='pond')continue;
  const dx=x-ax,dz=z-az;
  const f=Math.max(0,Math.min(1,((t.x-ax)*dx+(2*t.y-az)*dz)/(dx*dx+dz*dz||1)));
  if(Math.hypot(.78*(t.x-ax-f*dx),2*t.y-az-f*dz)<radius+.55)absorb(b,t);
 }
 ink.stroke(0,x,z,radius,ax,az);
}
function pondStroke(b,x,z,end){
 const a=b.tip||{x,z};
 b.origin??=a;
 if(Math.hypot(x-b.origin.x,(z-b.origin.z)*.5)>.04)b.started=true;
 // Always paint with the same nib, even after a hold or a trip across
 // deep water. A separate tap can nudge an existing bank one cell out.
 let radius=waterBrush;
 if(end&&!b.started){
  const bank=b.source.ink.bankDistance(x,z,waterLimit);
  radius=Math.min(waterLimit,Math.max(radius,bank+.045));
 }
 lake(b,x,z,a.x,a.z,radius);
 const t=breeze.wind.clock;
 if(!breeze.paused&&!reduced.matches&&(!b.drop||end&&t-b.drop[2]>.14||
     t-b.drop[2]>.29&&Math.hypot(b.drop[0]-x,b.drop[1]-z)>.22)){
  b.wake=b.drop;b.drop=[x,z,t,end||!b.drop?1:.6];
 }
 b.tip={x,z};moving(b,x,z);
}
function pave(b,x,z,end){
 if(!b.tip||end){
  let best=.26;
  for(const t of b.targets){
   const distance=Math.hypot(t.x-x,t.z-z);
   if(distance<best){best=distance;b.snap=t;}
  }
  if(b.snap){x=b.snap.x;z=b.snap.z;b.snap=null;}
 }
 const a=b.tip||{x,z};
 b.from??=a;
 if(b.straight&&b.tip){
  const next=new Drawing(cells.ink);
  next.area=b.next.ink.area||b.previousArea;b.next.ink=next;
 }
 const ink=b.next.ink,start=b.straight?b.from:a,stone=b.tool==='path';
 ink.stroke(stone?1:2,x,z,stone?.164:.121,start.x,start.z);
 if(b.straight)b.previousArea={...ink.area};
 b.tip={x,z};
}
function wallReach(touch){
 return Math.min(.33,Math.max(.085,(touch?35:30)/tileSize()));
}
// Show an attachment point on the actual coping only within snapping
// distance. No guide grid and no repaint of the scene on hover.
let joint=null;
function markJoint(p){
 if(!p?.end){
  if(joint){$('joint').classList.remove('visible');joint=null;}
  return;
 }
 const u=tileSize(),x=centerX+dx+p.x*u,y=centerY+dy+(.5*p.z-.38)*u;
 if(joint?.x===x&&joint.y===y)return;
 joint={x,y};
 $('joint').style.translate=x+'px '+y+'px';
 $('joint').classList.add('visible');
}
function raiseWall(b,x,z,end){
 if(!b.tip){
  const snap=b.original.nearest(x,z,wallReach(b.touch),true);
  b.origin={x,z};b.start=snap||b.origin;b.samples=[b.start];
  markJoint(snap);
  b.tip=b.origin;b.lift=snap?Math.min(.76,Math.max(0,snap.z-z)):0;
  b.anchor={x,z:z+b.lift};
  b.slop=Math.min(.13,Math.max(.043,(b.touch?6:4)/tileSize()));
 }
 const dx=x-b.tip.x,dz=z-b.tip.z,len=Math.hypot(dx,dz);
 const span=Math.hypot(x-b.origin.x,.5*(z-b.origin.z));
 const tip={x,z:z+b.lift},a=b.anchor,spacing=.082;
 // A press with a few pixels of drift is a full stone. A drag can be
 // reeled all the way back to its anchor to discard the preview.
 if(!b.started&&span<b.slop&&!end)return;
 if(!b.straight&&len>0){
  for(let s=spacing-b.carry;s<=len;s+=spacing){
   b.samples.push({x:a.x+dx*s/len,z:a.z+dz*s/len});
  }
  b.carry=(b.carry+len)%spacing;
 }
 b.started=b.started||span>=b.slop;
 b.retract=b.started&&b.straight&&span<b.slop;
 b.tip={x,z};b.anchor=tip;b.pending=true;b.end=end;
 b.changed=true;invalidate();
}
// Straight runs have two live points. Shortening, rotating or reversing a
// run only moves its tip. Intermediate pointer samples never become stones.
function finishStroke(b){
 if(b?.tool==='erase')b.next.ink.settle();
 if(!b?.pending)return;
 b.pending=false;
 const {start,anchor:tip,end}=b;
 let line,target=tip,snap;
 if(!b.started){
  if(start.end){
   // Tapping the last stone continues the wall by a single section.
   const {x,z,leg,line:old}=start;
   const dx=2*x-old[leg-2]-old[leg],dz=2*z-old[leg-1]-old[leg+1];
   const span=Math.SQRT1_2/(Math.hypot(dx,dz)||1);
   target={x:x+(b.flip?-dz:dx)*span,z:z+(b.flip?dx:dz)*span};
   snap=b.original.nearest(target.x,target.z,wallReach(b.touch),true);
   if(snap?.end&&snap.line!==old)target=snap;
   line=Drawing.run(start,target);
  }else{
   const dir=b.flip?-1:1;
   line=[start.x-dir*.25,start.z-.25,start.x+dir*.25,start.z+.25];
  }
 }else if(!b.retract){
  if(Math.hypot(tip.x-start.x,tip.z-start.z)>.2){
   const reach=wallReach(b.touch);
   snap=b.original.nearest(tip.x,tip.z,reach,true);
   // It is natural to grab a wall by its top, then aim at the foot of
   // another. Test both heights before releasing an existing endpoint.
   if(b.lift>.12&&!snap?.end){
    const lower=b.original.nearest(b.tip.x,b.tip.z,reach,true);
    if(lower?.end||!snap)snap=lower;
   }
   if(snap&&Math.hypot(snap.x-start.x,snap.z-start.z)<.15)snap=null;
  }
  if(snap)target=snap;
  else if(b.assist)target=Drawing.guide(start,tip,tileSize(),b.touch);
  if(b.straight){
   line=Drawing.run(start,target);
  }else{
   if(b.samples.length>12&&Math.hypot(tip.x-start.x,tip.z-start.z)<.30)target=start;
   let points=b.samples;
   if(target!==tip){
    const reach=Math.hypot(target.x-tip.x,target.z-tip.z)+.10;
    let count=points.length;
    while(count>1){
     const p=points[count-1];
     if(Math.hypot(tip.x-p.x,tip.z-p.z)>reach)break;
     count--;
    }
    points=points.slice(0,count);
   }
   line=Drawing.line(points,target,false);
  }
 }
 // Older illustrated walls enter the new geometry only when we join to
 // one. A temporary snap while aiming must never convert the saved board.
 if(b.legacy){
  const old=p=>p?.line&&!b.source.ink.walls.includes(p.line);
  const next=line&&(old(start)||old(snap))?b.legacy:b.plain;
  if(next!==b.next){b.next=next;b.objects=true;}
 }
 const ink=b.next.ink,walls=b.legacy&&b.next===b.legacy?b.original.walls:b.source.ink.walls;
 ink.walls=line?Drawing.join(walls,line):walls;
 // Include the previous preview in the refresh. Otherwise changing the
 // direction would leave a stripe of short grass and shadow behind.
 const touch=p=>ink.touch(p.x,p.z,1.55);
 if(b.straight||!b.preview)touch(start);
 if(b.preview)touch(b.preview);
 if(!b.straight){
  for(let i=b.seen||0;i<b.samples.length;i++)touch(b.samples[i]);
  b.seen=b.samples.length;
 }
 touch(target);touch(tip);
 b.preview=target;
 if(!end)markJoint(line&&snap);
 if(end&&!line)b.changed=false;
 if(end&&line&&!breeze.paused&&!reduced.matches){
  b.landing={line:ink.walls.at(-1),from:line.slice(-4,-2),to:line.slice(-2),time:breeze.wind.clock};
 }
}
function removeAt(b,x,z){
 const ink=b.next.ink,u=tileSize();
 if(ink.cut(x,z,.32,b.source.ink))return;
 const k=hit(centerX+dx+x*u,centerY+dy+z*.5*u,b.next,true);
 const c=b.next[k],t=tiles[k];
 if(c&&!b.visited.has(k)){
  b.visited.add(k);
  if(c.id==='pond')absorb(b,t);
  else if(c.id||c.path||c.stamps){
   b.next[k]=plotCell(null,'erase',false);b.objects=b.changed=true;
   ink.touch(t.x,2*t.y,2);
   if(c.id&&c.id!=='grass')return;
  }
 }
 if(ink.blocks.size){
  const surface=b.surface(x,z*.5);
  ink.stroke(-1,x,z,ink.read(x,z,0)>148?.635:.415);
  if(Math.abs(surface-z)>.1&&ink.read(x,surface,3))ink.stroke(-2,x,surface,.415);
 }
}
function strokeTo(p,end=false){
 const b=gesture.brush,start=b.point,u=tileSize(),vx=p.x-start.x,vy=p.y-start.y;
 if(b.tip&&!vx&&!vy&&!end)return;
 const n=Math.max(1,Math.ceil(Math.hypot(vx,vy*2)/(.088*u)));
 const count=['grass','erase','tree','rock','house'].includes(b.tool)?n:1;
 for(let i=1;i<=count;i++){
  const px=start.x+vx*i/count,py=start.y+vy*i/count;
  const x=(px-centerX-dx)/u,y=(py-centerY-dy)/u,z=2*y;
  const last=end&&i===count;
  if(Math.abs(x)+Math.abs(z)>32.5)continue;
  if(b.tool==='wall')raiseWall(b,x,z,last);
  else if(b.tool==='grass')hill(b,x,b.surface(x,y),last);
  else if(b.tool==='pond')pondStroke(b,x,z,last);
  else if(b.tool==='trail'||b.tool==='path')pave(b,x,z,last);
  else if(b.tool==='erase'){
   if(!b.tip||Math.hypot(x-b.tip.x,z-b.tip.z)>.045){
    removeAt(b,x,z);b.tip={x,z};
   }
  }else{
   const k=hit(px,py);
   if(k>=0&&!b.visited.has(k)){b.visited.add(k);place(k,b);}
  }
 }
 if(b.drawing&&b.next.ink.area){b.changed=true;invalidate();}
 b.point=p;
}
let chord=null, armed=false, windOnly=false, chosen=false;
function arm(){
 armed=true;windOnly=false;
}
map.addEventListener('pointerdown',e=>{
 if(!ready||e.button>1)return;
 markJoint();
 if(e.isTrusted)map.setPointerCapture(e.pointerId);
 const p=point(e);
 pointers.set(e.pointerId,p);hover=-1;keyboardCursor=false;
 if(pointers.size===1){
  const pan=e.button===1||space||hit(p.x,p.y)<0;
  const sweep=!pan&&windOnly&&!opened;
  gesture={start:p,dx,dy,moved:pan,pan,sweep,straight:e.shiftKey,touch:e.pointerType==='touch'};
  if(sweep)breeze.air(p.x,p.y);
  else if(!pan){
   arm();
   if(e.pointerType!=='touch'||e.shiftKey||opened&&chosen&&['grass','pond'].includes(choice))startStroke();
  }
  // A stationary touch opens tools without planting a tile. Tap still
  // places immediately on release, and dragging starts a stroke.
  if(!pan&&e.pointerType==='touch'&&!e.shiftKey&&!gesture.moved)gesture.timer=setTimeout(()=>{
   if(!gesture||gesture.moved||pointers.size!==1)return;
   gesture.moved=true;gesture.sweep=false;breeze.leave();
   tools(true,opened&&$('actions').hidden);
  },460);
  chord=null;
 }else{
  clearTimeout(gesture.timer);cancelAnimationFrame(gesture.brush?.grow);gesture.brush=null;gesture.moved=true;
  map.classList.remove('placing');
  breeze.leave();pinch=pair();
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
  }else if(gesture?.brush){
   if(!gesture.brush.straight)for(const sample of e.getCoalescedEvents?.()||[])strokeTo(point(sample));
   strokeTo(p);
  }
  else if(gesture){
   const dX=p.x-gesture.start.x,dY=p.y-gesture.start.y;
   if(gesture.pan){
    map.classList.add('drag');dx=gesture.dx+dX;dy=gesture.dy+dY;constrain();invalidate();
   }else if(!gesture.moved&&Math.hypot(dX,dY)>5){
    if(gesture.sweep)gesture.moved=true;
    else{
     clearTimeout(gesture.timer);startStroke();
     if(!gesture.brush.straight)for(const sample of e.getCoalescedEvents?.()||[])strokeTo(point(sample));
     strokeTo(p);
    }
   }
  }
 }else if(!pointers.size&&e.pointerType!=='touch'){
   // Track Delete's target silently. Only arrow navigation needs a marker.
   hover=armed&&!space?hit(p.x,p.y):-1;
   if(keyboardCursor){keyboardCursor=false;invalidate();}
   if(hover>=0&&(choice==='wall'||choice==='curve')){
    const u=tileSize();
    markJoint(cells.ink.nearest((p.x-centerX-dx)/u,2*(p.y-centerY-dy)/u,wallReach(false),true));
   }else if(joint)markJoint();
 }
 if(!pointers.size||gesture?.brush||(gesture?.sweep&&pointers.size===1))breeze.air(p.x,p.y);
});
map.addEventListener('pointerleave',()=>{hover=-1;markJoint();breeze?.leave();invalidate();});
function release(e){
 if(!pointers.has(e.pointerId))return;
 markJoint();
 const up=e.type==='pointerup';
 if(!up)chord=null;
 // A fast touch can begin and end between two animation frames.
 if(up&&pointers.size===1&&gesture&&!gesture.moved&&!gesture.sweep)startStroke();
 pointers.delete(e.pointerId);
 if(!pointers.size){
  clearTimeout(gesture?.timer);cancelAnimationFrame(gesture?.brush?.grow);
  if(up && gesture){
   if(gesture.brush){
    strokeTo(point(e),true);finishStroke(gesture.brush);
    if(gesture.brush.changed){
     // The release event can extend any tool past its last sampled
     // point. Present that last change even when the array is unchanged.
     lastBrush=gesture.brush;
     commit(gesture.brush.next);
    }
   }else if(!gesture.moved){
    const moved=Math.hypot(e.clientX-gesture.start.x,e.clientY-gesture.start.y);
    if(!gesture.sweep||moved<=5){
     arm();place(hit(e.clientX,e.clientY));
    }
   }
  }
  if(e.pointerType==='touch')breeze.leave();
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
 markJoint();
 clearTimeout(gesture?.timer);cancelAnimationFrame(gesture?.brush?.grow);pointers.clear();pinch=gesture=chord=null;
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
 if(pointers.size&&e.key==='Escape'&&gesture?.brush){
   interrupt();e.preventDefault();return;
 }
 if(!ready||e.defaultPrevented||e.isComposing||pointers.size||e.altKey)return;
 const k=e.key.toLowerCase();
 if(e.ctrlKey||e.metaKey){
   if(k==='z'){e.preventDefault();historyMove(e.shiftKey);}
   return;
 }
 if(e.repeat&&!k.startsWith('arrow')&&!['-','+','='].includes(k))return;
 if(k==='t')tools(!opened);
 else if(k==='a')tools(true,$('actions').hidden);
 else if(k==='h'){hills=!hills;invalidate();}
 else if(k==='escape'){if(previousTool)toggleRemove(true);tools(false);armed=chosen=false;windOnly=true;hover=-1;map.focus({preventScroll:true});invalidate();}
 else if(k==='0'||(e.code==='Digit0'&&e.shiftKey))cycle(e.shiftKey?-1:1);
 else if(/^[1-6]$/.test(k))selectGroup(Number(k)-1);
 else if(k==='r'||k==='e')toggleRemove();
 else if(k==='x')flip();
 else if(k==='f')fit();
 else if(k==='b')toggleWind();
 else if(k==='+'||k==='=')changeZoom(1.25);
 else if(k==='-')changeZoom(.8);
 else if(k===' '&&e.target.tagName!=='BUTTON'){
  markJoint();space=true;hover=-1;map.classList.add('pan');invalidate();
 }else if(k.startsWith('arrow')){
  map.focus({preventScroll:true});arm();keyboardCursor=true;
  const t=tiles[hover]||tiles[idx(4,4)],i=t.i+Number(k==='arrowright')-Number(k==='arrowleft');
  const j=t.j+Number(k==='arrowdown')-Number(k==='arrowup');
  const next=idx(i,j);hover=next===-1?t.k:next;invalidate();
 }else if(k==='enter'&&e.target===map)place(hover);
 else if((k==='delete'||k==='backspace')&&hover>=0){
  const t=tiles[hover],b=newBrush('erase',null);
  removeAt(b,t.x,2*t.y);finishStroke(b);
  if(b.changed||b.next.ink.area){lastBrush=b;commit(b.next);}
 }else return;
 e.preventDefault();
});
// Decode the pieces in parallel with shader creation. A transient network
// failure should only retry that piece, never discard a completed meadow.
async function loadArt(id,a){
 if(id==='field')return;
 for(let attempt=0;attempt<2;attempt++){
  const image=new Image();
  try{
   const url=attempt&&!a.src.startsWith('data:')?a.src+(a.src.includes('?')?'&':'?')+'retry=1':a.src;
   image.src=url;
   if(image.decode)await image.decode();
   else if(!image.complete)await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;});
   if(!image.naturalWidth||!image.naturalHeight)throw Error('Empty image');
   a.src=url;a.image=image;a.ratio=image.naturalHeight/image.naturalWidth;
   a.x??=.5;a.a??=.5;a.w??=1;
   // Decode the full-size building pieces once. Keep the original image
   // available to the palette and the Canvas fallback.
   if(breeze?.renderer.gl&&typeof createImageBitmap==='function'&&/^(house|tree|maple|wall.*|pond|rock)$/.test(id)){
    try{a.bitmap=await createImageBitmap(image,{premultiplyAlpha:'premultiply'});}catch{}
   }
   return;
  }catch(error){
   if(attempt||a.src.startsWith('data:'))throw Error('Unable to load '+id,{cause:error});
   await new Promise(resolve=>setTimeout(resolve,160));
  }
 }
}
async function load(){
 const images=Promise.all(Object.entries(art).map(([id,a])=>loadArt(id,a)));
 breeze=new window.MeadowBreeze($('wind'));
 await images;
 makePalette();
 trees={tree:new Tree(art.tree,boughs,.307,.87),maple:new Tree(art.maple,mapleBoughs,.295,1.005)};
 pond=new PondSurface();
 breeze.onFrame=renderVillage;
 breeze.editPending=()=>dirty;
 breeze.onPause=windButton;
 breeze.onFallback=()=>{pond.states.clear();invalidate();};
 windButton(breeze.paused);
 ready=true; $('loading').remove();root.classList.add('ready');
 window.addEventListener('resize',resize);
 refreshHistory();resize();tools(false);
}
load().catch(error=>{
 console.error(error);
 const el=$('loading');
 if(el){el.classList.add('error');el.textContent='The meadow couldn’t load. Tap to try again.';el.onclick=()=>location.reload();}
});
})();
