(() => {
'use strict';
const {art,scenes}=window.MeadowPieces;
const $=id=>document.getElementById(id);
const map=$('map'),ctx=map.getContext('2d'),root=document.documentElement;
// Keep the original coordinates and storage keys as the middle nine plots.
const n=65,pad=(n-9)/2;
const groups=[['house'],['wall'],['path','trail'],['tree'],['pond'],['grass','rock']];
const labels={house:'House',wall:'Wall',path:'Path',trail:'Trail',tree:'Tree',pond:'Pond',grass:'Grass',rock:'Rock',erase:'Eraser'};
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const controls=[], storageKey='meadow.v1.';
let scene=0, choice='grass', flipped=false, hover=-1, dirty=false, ready=false, space=false;
let breeze, noticeTimer, opened=false, hills=true, keyboardCursor=false;
const idx=(i,j)=>i>=-pad&&i<n-pad&&j>=-pad&&j<n-pad?(j+pad)*n+i+pad:-1;
const tiles=Array.from({length:n*n},(_,k)=>{
 const i=k%n-pad,j=Math.floor(k/n)-pad;
 return {i,j,k,x:(i-j)*.5,y:(i+j-8)*.25};
});
const order=tiles.slice().sort((a,b)=>a.y-b.y||a.x-b.x);
const empty=()=>tiles.map(()=>plotCell(null,'erase',false));
function village(layout){
 const board=empty();
 for(const [id,i,j,f,stamps] of layout){
   if(idx(i,j)<0||!Object.hasOwn(labels,id))continue;
   const cell=board[idx(i,j)]=plotCell(null,id,f===1||f===true);
   if(id==='wall'&&f>1&&f<=15)cell.bend=f;
   if(stamps?.length)cell.stamps=stamps;
 }
 return board;
}
function readBoard(item,index){
 try {
   const layout=JSON.parse(localStorage.getItem(storageKey+index));
   if(Array.isArray(layout)&&layout.length<=n*n&&layout.every(row=>Array.isArray(row)&&
       (row.length===4||(row.length===5&&Array.isArray(row[4])&&row[4].length<=100&&
        row[4].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))))&&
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
     if(!c.id&&!c.path)continue;
     // Orientation 0/1 retains the original saves. A turn stores its
     // connected sides in the same slot, in roadDirs order.
     const row=[c.id||(c.trail?'trail':'path'),i,j,c.bend||Number(c.flip)];
     if(c.stamps?.length)row.push(c.stamps);
     data.push(row);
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
function tools(show,actions=false){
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
 if(id==='tree')return ((t.i*13+t.j*7+t.i*t.j*3)%5+5)%5>=3?'maple':'tree';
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
function fit(){ zoom=1;dx=dy=0;hover=-1;constrain();invalidate(); }
$('fit').onclick=fit;
function constrain(){
 const mx=tileSize()*10,my=tileSize()*5;
 dx=Math.max(-mx,Math.min(mx,dx));dy=Math.max(-my,Math.min(my,dy));
}
function changeZoom(factor,x=centerX,y=centerY){
 const next=Math.max(.45,Math.min(5,zoom*factor)),scale=next/zoom;
 if(next===zoom)return;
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
 arm();chosen=true;choice=id;flipped=false;updatePalette();invalidate();
 if(!opened)message(labels[choice],770);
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
 if(!brush&&choice==='grass'){
  const t=tiles[k],b={next:cells.slice(),visited:new Set(),carry:0,surface:()=>2*t.y};
  paintGrass(b,{x:centerX+dx+t.x*tileSize(),y:centerY+dy+t.y*tileSize()},true);
  if(b.changed)commit(b.next);
  return;
 }
 const prev=brush?brush.next[k]:cells[k],c=plotCell(prev,brush?.tool,brush?.flip);
 if(prev.id===c.id && prev.flip===c.flip && prev.path===c.path && prev.trail===c.trail) return;
 if(brush){brush.next[k]=c; brush.changed=true; invalidate();return;}
 const next=cells.slice(); next[k]=c;
 commit(next);
}
const roadDirs=[[0,-1],[1,0],[0,1],[-1,0]];
// Assemble true half-length masonry returns, back legs first. Keeping
// each cap at full scale also keeps the stone courses lined up at bends.
function turnStyle(mask){
 const key='wallTurn'+mask;
 if(art[key])return key;
 const u=850,half=265,h=822,axis=604;
 const image=sheet(half*2,h),out=image.getContext('2d');
 for(const dir of [3,0,1,2]){
  if(!(mask&(1<<dir)))continue;
  const front=dir===1||dir===2,side=front?1:-1;
  const a=front?art.wallStart:art.wallEnd;
  const w=u*a.w,dy=w*a.ratio;
  const wing=sheet(half+40,h),c=wing.getContext('2d');
  c.drawImage(a.image,(front?40:half)+side*u*.225-a.x*w,axis+side*u*.1125-a.a*dy,w,dy);
  out.save();out.translate(half,0);
  if(dir===0||dir===2)out.scale(-1,1);
  out.drawImage(wing,front?-40:-half,0);out.restore();
 }
 const alpha=sheet(80,80).getContext('2d');alpha.drawImage(image,0,0,80,80);
 art[key]={image,w:2*half/u,ratio:h/(2*half),x:.5,a:axis/h,alpha:alpha.getImageData(0,0,80,80).data};
 return key;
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
function draw(id,x,y,u,flip=false,alpha=1,extra=0,layer=ctx){

 const a=art[id],w=a.w*u+extra,h=w*a.ratio;
 layer.save(); layer.globalAlpha=alpha; layer.translate(x,y); if(flip)layer.scale(-1,1);
 layer.drawImage(a.image,-a.x*w,-a.a*h,w,h);
 layer.restore();
}
// Offsets and radii are relative to the object's projected width.
const shadeLayers={
 tree: [[.17,.076,.39,.168,.29],[.018,.014,.227,.103,.43],[.004,.007,.114,.05,.78]],
 house:[[.183,.091,.69,.327,.40],[.016,.012,.575,.285,.58]],
 rock: [[.092,.048,.50,.23,.29],[.018,.011,.423,.168,.51]],
 wall: [[.107,.047,.93,.296,.25],[.004,.014,.862,.157,.57],[0,.029,.75,.078,.61]],
 grass:[[.056,.022,.48,.204,.15]],
 pond: [[.024,.012,.5,.223,.12]]
};
function shadow(id,x,y,u,flip,ctx=base){
 const w=art[id].w*u;
 // Project the cap or trunk along the incoming sunlight. Samples fan
 // out with distance from the base, softening only the far edge.
 if(id==='wall'||id==='tree'){
  const wall=id==='wall',s=flip?-1:1;
  ctx.save();ctx.translate(x,y);ctx.scale(u,u);
  ctx.fillStyle=wall?'rgba(34,37,19,.064)':'rgba(24,35,15,.081)';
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
const boughs=[
 [.222,.512,.04,[
  [.082,.52,.048,.123,.078],[.1,.363,.061,.125,.113],[.158,.296,.05,.117,.088]]],
 [.337,.448,-.082,[
  [.47,.557,-.139,.164,.09],[.658,.484,-.153,.174,.091],
  [.758,.344,-.13,.175,.125],[.918,.293,-.11,.117,.087]]],
 [.501,.351,-.064,[
  [.732,.191,-.11,.13,.114],[.641,.116,-.062,.149,.114],
  [.466,.066,-.066,.132,.096],[.334,.108,-.083,.147,.125]]],
 [.279,.375,.031,[
  [.195,.199,.023,.147,.091],[.275,.16,.058,.142,.084],
  [.252,.251,.065,.104,.095],[.379,.173,.073,.115,.078]]],
 [.415,.315,.048,[
  [.434,.12,.067,.143,.114],[.56,.202,.051,.131,.112],
  [.645,.276,.051,.134,.116],[.804,.251,.088,.129,.102]]],
 [.531,.441,.128,[
  [.705,.375,.126,.139,.09],[.915,.466,.11,.128,.116],
  [.813,.507,.139,.148,.096],[.559,.357,.17,.176,.103],[.419,.411,.168,.084,.059]]]
];
const mapleBoughs=[
 [.332,.642,.06,[[.123,.619,.07,.119,.102],[.096,.475,.041,.132,.112],[.228,.575,.094,.127,.107]]],
 [.413,.554,-.11,[[.536,.614,-.142,.171,.093],[.68,.637,-.114,.137,.116],[.83,.513,-.087,.159,.101]]],
 [.568,.308,-.06,[[.693,.165,-.07,.16,.109],[.575,.094,-.056,.131,.117],[.425,.202,-.043,.146,.107]]],
 [.308,.424,.028,[[.139,.286,.028,.142,.121],[.217,.192,.056,.117,.119],[.327,.13,.023,.116,.104]]],
 [.439,.421,.072,[[.339,.336,.054,.116,.114],[.479,.316,.082,.125,.11],[.606,.226,.079,.147,.115]]],
 [.56,.426,.106,[[.633,.411,.136,.114,.105],[.787,.315,.122,.153,.086],[.916,.382,.09,.113,.079],[.784,.519,.08,.125,.101]]]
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
  const image=a.image;
  this.px=px;this.py=py;this.boughs=joints;
  this.trees=new Map();
  this.clusters=[];
  const n=image.naturalWidth,h=image.naturalHeight;
  this.footX=a.x;this.footY=a.a*h/n;
  // The fine leaves average to a single grey value at village scale.
  // Use the meadow's upper-left sun and a cooler shaded underside
  // before separating branches, so highlights move with the leaves.
  const foliage=sheet(n,h),light=foliage.getContext('2d');
  light.drawImage(image,0,0);
  const crown=light.getImageData(0,0,n,h),rgb=crown.data;
  for(let y=0,k=0;y<h;y++)for(let x=0;x<n;x++,k+=4){
   if(!rgb[k+3])continue;
   // Preserve fine leaf silhouettes as subpixel colours mix with the field.
   // Sunlit edges take on meadow-gold, inner foliage receives cool skylight.
   const sun=ramp(1.08-1.7*y/h-.47*x/n);
   const leaf=ramp((rgb[k+1]-rgb[k]+10)/18)*ramp((.82-y/h)*6);
   const energy=.73+.69*sun;
   rgb[k]=(rgb[k]*1.16-15)*energy*(1-.20*leaf)+sun*10;
   rgb[k+1]=(rgb[k+1]*1.14-16)*energy;
   rgb[k+2]=(rgb[k+2]*1.06-8)*(.72+.23*sun)+leaf*5;
   const a=rgb[k+3]/255;
   rgb[k+3]=255*(1-(1-a)*(1-a)*(1-a));
  }
  light.putImageData(crown,0,0);
  const bark=this.bark=sheet(n,h),k=bark.getContext('2d');
  k.drawImage(foliage,0,0);
  // Keep all exposed roots, then darken the bark nearest the soil.
  k.globalCompositeOperation='source-atop';
  const bounce=k.createLinearGradient(0,(this.footY-.14)*n,0,this.footY*n);
  bounce.addColorStop(0,'rgba(60,68,19,0)');bounce.addColorStop(1,'rgba(44,48,16,.53)');
  k.fillStyle=bounce;k.fillRect(0,0,n,h);
  this.shadows=[this.shadeMap(1),this.shadeMap(-1)];
  this.base=sheet(n,h-Math.floor(n*(py-.041)));
  const foot=this.base.getContext('2d');
  foot.drawImage(bark,0,-Math.floor(n*(py-.041)));
  foot.globalCompositeOperation='destination-in';
  let g=foot.createLinearGradient(0,0,0,.045*n);
  g.addColorStop(0,'#0000');g.addColorStop(1,'black');
  foot.fillStyle=g;foot.fillRect(0,0,n,h);
  k.globalCompositeOperation='destination-in';
  g=k.createLinearGradient(0,n*(py+.004),0,n*(py+.046));
  g.addColorStop(0,'black');g.addColorStop(1,'#0000');
  k.fillStyle=g;k.fillRect(0,0,n,h);
  k.globalCompositeOperation='destination-out';
  // Build the cluster atlas once. Overlap the inner twig ends so that
  // the silhouettes stay full even as neighbouring boughs separate.
  // Pre-filter the small canopy once. The same independently moving
  // branches remain visible without resampling a 1300px tree each frame.
  const small=source=>{
   const pic=sheet(source.width*384/n,source.height*384/n),c=pic.getContext('2d');
   c.imageSmoothingQuality='high';
   c.drawImage(source,0,0,pic.width,pic.height);
   return pic;
  };
  const rng=randomStream(90);
  for(const [ax,ay,az,sprays] of this.boughs){
   const group=[];
   for(const [x,y,z,r,s] of sprays){
    const leaf=sheet(2*r*n,2*s*n),c=leaf.getContext('2d');
    c.drawImage(foliage,(r-x)*n,(s-y)*n);
    c.globalCompositeOperation='destination-in';
    c.scale(r*n,s*n);
    const fade=c.createRadialGradient(1,1,.52,1,1,1);
    fade.addColorStop(0,'black');fade.addColorStop(.35,'#000e');fade.addColorStop(1,'#0000');
    c.fillStyle=fade;c.fillRect(0,0,2,2);
    k.save();k.translate(x*n,y*n);k.scale(r*n,s*n);
    const inner=k.createRadialGradient(0,0,.12,0,0,.49);
    inner.addColorStop(0,'black');inner.addColorStop(1,'#0000');
    k.fillStyle=inner;k.fillRect(-1,-1,2,2);k.restore();
    group.push({x,y,z,r,s,leaf,small:small(leaf),phase:rng()*Math.PI*2,soft:.048+rng()*.036});
   }
   this.clusters.push({ax,ay,az,group});
  }
  this.aspect=h/n;
  this.smallBase=small(this.base);
  this.smallBark=small(this.bark);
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
 update(seed,x,y,w,sign,air,time){
  let o=this.trees.get(seed);
  if(!o||o.sign!==sign||time<o.time){

   o={sign,trunk:new Joint(6.85,5.1),joints:this.boughs.map((_,i)=>new Joint(9+i*.91,6+.5*i)),time:time-1};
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
    const [wx,wz]=windAt(air,x+sign*(tip.x-this.footX)*w,y+(tip.y-this.footY)*w);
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
  ctx.drawImage(this.shadows[Number(o.sign<0)],x+(-122/128+.078*o.sign*o.trunk.x)*w,
    y+(-30/128+.041*o.trunk.z)*w,w*336/128,w*125/128);
  ctx.restore();
 }
 draw(ctx,o,w,t,seed){
  const f=o.trunk,compact=w*dpr<365;
  ctx.save();
  ctx.scale(w,w);
  ctx.translate(-this.footX,-this.footY);
  ctx.drawImage(compact?this.smallBase:this.base,0,this.aspect-this.base.height/this.bark.width,1,this.base.height/this.bark.width);
  ctx.translate(this.px,this.py);
  ctx.rotate(.053*f.x);
  ctx.translate(-this.px,-this.py);
  ctx.drawImage(compact?this.smallBark:this.bark,0,0,1,this.aspect);
  const phase=seed*1.919;
  for(let i=0;i<this.clusters.length;i++){
   const {ax,ay,az,group}=this.clusters[i],joint=o.joints[i];
   const drift=flex(ax-this.px,ay-this.py,az,0,.060*f.z);
   const speed=Math.min(1,Math.hypot(joint.x,joint.z));
   for(const tip of group){
    const {x,y,z,r,s,leaf,soft}=tip;
    const wave=phase+tip.phase+t*(3.2+soft*17);
    const flutter= Math.sin(wave)*(.003+speed*.02)+Math.sin(wave*2.47)*(.002+speed*.009);
    const [a,b]=flex(x-ax,y-ay,z-az,soft*joint.x+flutter,soft*joint.z+.36*flutter);
    ctx.save();
    ctx.translate(x+drift[0]+a,y+drift[1]+b);
    ctx.rotate(.042*joint.x+.061*joint.z+flutter*1.35);
    ctx.drawImage(compact?tip.small:leaf,-r,-s,r*2,s*2);
    ctx.restore();
   }
  }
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
class PondSurface {
  constructor(){
    this.states=new Map();
    this.cos=Float32Array.from({length:2048},(_,i)=>Math.cos(i*Math.PI/1024));
    // Wave period in world units, direction toward the far bank, steepness.
    this.waves=[[102,-.37,.43],[62,.42,.57],[41,.215,.83],[31,-.17,.66],
                [29,.67,.44],[21,.21,.58],[16,-.52,.34],[13,.39,.27]]
      .map(([lambda,a,s])=>({k:2048/lambda,x:Math.sin(a),z:-Math.cos(a),s,
        speed:2048*Math.sqrt(286/lambda)}));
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
    // Hand traced bank in the asset's local coordinates. Let the sunken
    // shore show through in the shallows and beneath the three lily pads.
    const bank=[[48,158,178],[65,141,187],[91,116,202],[130,101,212],
      [183,90,225],[248,80,248],[294,86,278],[374,104,307],[455,119,353],
      [522,128,318],[571,140,296],[618,147,312],[679,161,294],[729,183,267],
      [755,194,249],[781,208,211]];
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

// The village and the grass share a depth buffer. Red is height up the
// nearest face, green is the amount of worn ground under a blade, and
// blue identifies material that picks up reflected green light at its foot.
class Contacts {
 constructor(){
  this.canvas=sheet(1,1);
  this.c=this.canvas.getContext('2d');
  this.tiles=new Map();
 }
 clear(){
  this.d=Math.min(1.55,Math.max(1,dpr),Math.sqrt(1260000/Math.max(1,width*height)),1600/Math.max(width,height));
  const w=Math.ceil(width*this.d),h=Math.ceil(height*this.d);
  if(this.canvas.width!==w||this.canvas.height!==h){
   this.canvas.width=w;this.canvas.height=h;
  }
  this.c.setTransform(this.d,0,0,this.d,0,0);
  this.c.fillStyle='#ff0000';this.c.fillRect(0,0,w/this.d,h/this.d);
 }
 texture(style,size,lift){
  const a=art[style],road=style.startsWith('path')||style.startsWith('trail');
  const wall=style.startsWith('wall'),house=style==='house',tree=style==='tree'||style==='maple',pool=style==='pond';
  if(tree){
   size=Math.round(size*12)/12;
   lift=Math.round(lift*64)/64;
  }
  const key=style+':'+size+':'+lift;
  if(this.tiles.has(key))return this.tiles.get(key);
  const n=road?160:256,h=Math.round(a.ratio*n);
  const pic=sheet(n,h),c=pic.getContext('2d',{willReadFrequently:true});
  c.drawImage(a.image,0,0,n,h);
  const tex=c.getImageData(0,0,n,h),rgba=tex.data;
  for(let i=0;i<n;i++){
   let foot=h-1;
   while(foot>0 && rgba[(n*foot+i)*4+3]<139)foot--;
   const x=(i+.5)/n;
   if(tree)foot=Math.floor(a.a*h);
   // The left facade meets the path at the centre of its step.
   const step=house?ramp((.125-Math.abs(x-.25))/.047):0;
   for(let j=0;j<h;j++){
    const p=(n*j+i)*4;
    if(road){
     const coverage=rgba[p+3]/255;
     rgba[p]=Math.round(255*(.008+.064*coverage));
     rgba[p+1]=Math.round(255*coverage);
     rgba[p+2]=0;
     rgba[p+3]=Math.round(255*ramp(coverage*5));
    }else{
     const rise=(foot-j)*a.w*size/(n*.8660254);
     const offset=tree ? .011 : pool ? .044 : house ? .020 : wall ? .008 : .017;
     const altitude=rise+offset+.072*step;
     rgba[p]=Math.round(255*Math.max(.006,Math.min(1,(altitude+lift)/.82)));
     rgba[p+1]=0;
     const tint=house||wall?232:pool?78:194;
     rgba[p+2]=tint*(1-ramp((altitude-.025)/(wall?.177:.134)));
     rgba[p+3]=Math.min(255,rgba[p+3]*2.4);
    }
   }
  }
  c.putImageData(tex,0,0);
  if(this.tiles.size>=160)this.tiles.delete(this.tiles.keys().next().value);
  this.tiles.set(key,pic);
  return pic;
 }
 stamp(style,x,y,size,sign,extra=0,lift=0){
  const a=art[style],c=this.c,im=this.texture(style,size,lift);
  const w=tileSize()*size*a.w+extra,h=w*a.ratio;
  c.save();c.translate(x,y);c.scale(sign,1);
  c.drawImage(im,-a.x*w,-a.a*h,w,h);
  c.restore();
 }
}
const contacts=new Contacts();
const elevations=new Float32Array(tiles.length);
const shadeMat=sheet(1,1),occlusion=shadeMat.getContext("2d");

// Paths and contact shadows stay on the ground. The foreground follows
// the air simulation and the original back-to-front drawing order.
let trees,pond,actors=[],flowing=false,lastPaint=-1,lastBrush=null;
const floor=$('lanes'),base=floor.getContext('2d');
function terrainPatches(state){
 const patches=[];
 for(const t of order){
  const c=state[t.k];
  if(c.stamps)for(const [x,z,weight] of c.stamps)patches.push({x,y:z*.5,id:'grass',flip:false,weight});
  if(c.path||c.id&&!(c.id==='grass'&&c.stamps))patches.push({x:t.x,y:t.y,id:c.id||(c.trail?'trail':'path'),flip:c.flip,links:c.path?roadLinks(t,state):0});
  if(c.bend)patches.push({x:t.x,y:t.y,id:'wall',flip:true});
 }
 return patches;
}
function paint(){
 dirty=false;
 const brush=gesture?.brush||(lastBrush?.next===cells?lastBrush:null);
 lastBrush=null;
 const state=brush?.next||cells,old=breeze.scene;
 const patches=terrainPatches(state);
 if(brush?.layer&&old?.layer===brush.layer&&breeze.renderer.gl&&
    old.u===tileSize()&&old.px===centerX+dx&&old.py===centerY+dy&&
    old.width===width&&old.height===height&&old.dpr===dpr&&old.hills===hills&&!keyboardCursor){
  if(!brush.area){breeze.view(old);return;}
  const next={...old,patches,dirt:brush.area,prior:old.patches};
  brush.area=null;
  const land=breeze.renderer.ground(next);
  // Rebuild the sprite layer only if the brush moved a trunk. Keep the
  // updated terrain either way, so a tree never forces a full field rebuild.
  if(!actors.some(({id,t})=>id==='tree'&&Math.abs(.8660254*land.elevation(t.x,2*t.y)-elevations[t.k])>1e-5)){
   breeze.view(next);return;
  }
 }
 if(floor.width!==map.width||floor.height!==map.height){
  floor.width=map.width;floor.height=map.height;
 }
 base.setTransform(dpr,0,0,dpr,0,0);
 base.clearRect(0,0,width,height);
 base.imageSmoothingEnabled=true;base.imageSmoothingQuality='high';
 const u=tileSize(),px=centerX+dx,py=centerY+dy;
 const focus=keyboardCursor&&hover>=0&&!pointers.size;
 const layered=!!breeze.renderer.gl;
 root.classList.toggle("layered",layered);
 if(layered){
  contacts.clear();
  // Shadows belong to each receiving blade. Do not cut out the shadow
  // at the sprite silhouette, which leaves a light rim at the ground.
  const sc=Math.min(1,1440/Math.max(width,height));
  const w=Math.ceil(width*sc),h=Math.ceil(height*sc);
  if(shadeMat.width!==w||shadeMat.height!==h){shadeMat.width=w;shadeMat.height=h;}
  occlusion.setTransform(w/width,0,0,h/height,0,0);
  occlusion.clearRect(0,0,width,height);
 }
 const alive=new Set();
 let pools=0;
 actors=[];flowing=false;
 for(const t of order){
  const c=state[t.k];
  if(!c.id&&!c.path&&!(focus&&t.k===hover))continue;
  const x=px+t.x*u,y=py+t.y*u;
  if(x<-2.4*u||x>width+2.4*u||y<-u*1.15||y>height+2*u)continue;
  const a=state[t.k],id=a.id;
  const target=focus&&t.k===hover;
  if(a.path){
   const key=pathID(t,state),extra=art.path0?Math.max(1.4,2.2/dpr):2;
   draw(key,x,y,u,false,1,extra,base);
   if(layered)contacts.stamp(key,x,y,1,1,extra);
  }
  if((!id||id==='grass')&&!target)continue;
  const style=styleID(id,t,state),sign=a.flip?-1:1;
  const size=u*variation(id,t),w=id?size*art[style].w:0;
  const seed=t.k+scene*n*n;
  const alpha=1;
  if(id==='pond')pools++;
  alive.add(seed);
  actors.push({x,y,id,w,size,style,sign,seed,alpha,target,t});
 }
 // Remove only the objects that left the view. Dense groves retain
 // all of their spring history, even at the widest camera setting.
 for(const cache of [trees.tree.trees,trees.maple.trees,pond.states]){
  for(const key of cache.keys())if(!alive.has(key))cache.delete(key);
 }
 const skip=actors.length>140?12:actors.length>65?6:actors.length>30?3:1;
 pond.limit=pools>155?44:pools>70?66:pools>30?94:pools>10?130:pools>4?174:442;
 const view={width,height,dpr,px,py,u,patches,hills,layer:{},shade:shadeMat,village:layered?map:null,contacts:layered?contacts.canvas:null};
 if(brush?.tool==='grass'){brush.layer=view.layer;brush.area=null;}
 const ground=breeze.renderer.ground(view);
 elevations.fill(0);
 for(const item of actors){
  const {x,id,size,sign,seed,t}=item;
  const lift=id==='tree'?ground.elevation(t.x,2*t.y):0;
  const flatY=item.y;
  elevations[t.k]=.8660254*lift;
  const y=item.y=flatY-u*elevations[t.k];
  if(layered){
   if(id&&id!=='grass')contacts.stamp(item.style,x,y,variation(id,t),sign,0,lift);
   if(id==='tree')trees[item.style].shade(occlusion,x,flatY,item.w,{sign,trunk:{x:0,z:0}},.50*item.alpha);
  }else if(["tree","rock","wall","house"].includes(id))item.verge=new Verge(id,seed,sign<0,skip);
  if(id==="pond"||id==="tree"||item.verge)flowing=true;
  if(id&&id!=='grass')shadow(id,x,layered?flatY:y,size,sign<0,layered?occlusion:base);
 }
 if(layered){
  base.save();
  base.globalCompositeOperation='source-atop';
  base.drawImage(shadeMat,0,0,width,height);
  base.restore();
 }
 updates=null;
 breeze.view(view);
}
// Keep the complete village on the GPU. Between edits, small canvases
// replay just the areas where foliage and water can change. Replaying
// nearby objects in depth order preserves walls in front of tree trunks.
const buffers=[];
let updates=null;
function movingAreas(){
 const list=[],W=map.width,H=map.height;
 const intersects=(a,b)=>a.x<b.r&&b.x<a.r&&a.y<b.b&&b.y<a.b;
 const bounds=actors.map(p=>{
  const a=art[p.style];
  if(!a||p.target)return {x:0,y:0,r:W,b:H};
  const x=p.x-(p.sign>0?a.x:1-a.x)*p.w,h=p.w*a.ratio,y=p.y-a.a*h;
  const pad=p.id==='tree'?p.w*.14+2:2;
  return {x:Math.max(0,Math.floor((x-pad)*dpr)),r:Math.min(W,Math.ceil((x+p.w+pad)*dpr)),
          y:Math.max(0,Math.floor((y-pad)*dpr)),b:Math.min(H,Math.ceil((y+h+pad)*dpr))};
 });
 for(let i=0;i<actors.length;i++){
  const p=actors[i];
  if(p.id!=='tree'&&p.id!=='pond')continue;
  const box={...bounds[i]};
  if(box.x>=box.r||box.y>=box.b)continue;
  for(let j=0;j<list.length;){
   const a=list[j];
   if(!intersects(a,box)){j++;continue;}
   box.x=Math.min(a.x,box.x);box.r=Math.max(a.r,box.r);
   box.y=Math.min(a.y,box.y);box.b=Math.max(a.b,box.b);
   list.splice(j,1);j=0;
  }
  list.push(box);
  if(list.length>12)return false;
 }
 if(list.reduce((n,a)=>n+(a.r-a.x)*(a.b-a.y),0)>W*H*.64)return false;
 for(let i=0;i<list.length;i++){
  const box=list[i],w=box.r-box.x,h=box.b-box.y;
  const canvas=box.canvas=buffers[i]??=sheet(w,h);
  if(canvas.width!==w)canvas.width=w;
  if(canvas.height!==h)canvas.height=h;
  box.items=actors.filter((p,j)=>intersects(bounds[j],box));
 }
 return list;
}
function renderVillage(wind,t,edit){
 if(!edit&&(!flowing||dirty||t-lastPaint<(actors.length>48?1/23:1/32)))return;
 lastPaint=t;
 for(const p of actors){
  if(p.id!=='tree')continue;
  p.motion=trees[p.style].update(p.seed,p.x,p.y,p.w,p.sign,wind,t);
 }
 if(!edit&&breeze.renderer.gl){
  updates??=movingAreas();
  if(updates){
   for(const box of updates)renderRegion(box.canvas.getContext('2d'),box.items,wind,t,box.x,box.y);
   return updates;
  }
 }
 renderRegion(ctx,actors,wind,t,0,0);
 return true;
}
function renderRegion(ctx,items,wind,t,x0,y0){
 ctx.setTransform(dpr,0,0,dpr,-x0,-y0);
 ctx.clearRect(0,0,width,height);
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';
 if(breeze.renderer.gl)ctx.drawImage(floor,0,0,map.width/dpr,map.height/dpr);
 else for(const p of items)if(p.id==='tree')trees[p.style].shade(ctx,p.x,p.y,p.w,p.motion,p.alpha*.44);
 const u=tileSize(),poolDPR=Math.min(dpr,pond.limit<442 ? .9 : 1.6);
 for(const p of items){
  const {x,y,id,style,size,sign,seed,w,alpha,target,verge}=p;
  if(target){
   diamond(x,y,u*.97,ctx);
   ctx.fillStyle=choice==='erase'?'rgba(181,70,34,.32)':'rgba(255,255,240,.24)';ctx.fill();
   ctx.strokeStyle=choice==='erase'?'#ffe9db':'#fffef3';ctx.lineWidth=Math.max(1.5,Math.min(3,u*.02));ctx.stroke();
  }
  if(!id||id==='grass')continue;
  if(id==='tree'){
   ctx.save();ctx.globalAlpha=alpha;ctx.translate(x,y);ctx.scale(sign,1);
   trees[style].draw(ctx,p.motion,w,t,seed);
   ctx.restore();
  }else{
   draw(style,x,y,size,sign<0,alpha,0,ctx);
   if(id==='pond'){
    const a=art.pond,h=w*a.ratio;
    const [wx,wz]=windAt(wind,x,y);
    ctx.save();ctx.translate(x,y);ctx.scale(sign,1);ctx.translate(-a.x*w,-a.a*h);
    ctx.globalAlpha=alpha;
    pond.draw(ctx,w,h,t,wx*sign,wz,seed,poolDPR,(s,r)=>{
     const [vx,vz]=windAt(wind,x+sign*(s-a.x)*w,y+(r-a.a)*h);
     return [vx*sign,vz];
    });
    ctx.restore();
   }
  }
  if(verge){
   ctx.globalAlpha=alpha;
   verge.draw(ctx,x,y,size,wind);
   ctx.globalAlpha=1;
  }
 }
}

function hit(x,y){
 const X=(x-centerX-dx)/tileSize(),Y=(y-centerY-dy)/tileSize();
 if(choice==='erase'){
  for(let i=order.length-1;i>=0;i--){
   const t=order[i],c=cells[t.k]; if(!c.id||c.id==='grass')continue;
   const a=art[styleID(c.id,t)];
   const w=variation(c.id,t)*a.w,fx=(X-t.x)*(c.flip?-1:1)/w+a.x,fy=(Y-t.y+elevations[t.k])/(w*a.ratio)+a.a;
   if(fx<0||fy<0||fx>=1||fy>=1) continue;
   if(!a.alpha||a.alpha[(Math.floor(fy*80)*80+Math.floor(fx*80))*4+3]>48) return t.k;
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
function startStroke(){
 if(!gesture||gesture.moved||pointers.size!==1) return;
 gesture.moved=true;
 gesture.brush={tool:choice,flip:flipped,next:cells.slice(),visited:new Set(),point:gesture.start,last:-1,links:new Map()};
 map.classList.add('placing');
 if(choice==='grass'){
  const b=gesture.brush;
  if(!dirty&&!actors.some(p=>p.target))b.layer=breeze.scene.layer;
  b.surface=breeze.renderer.ground(breeze.scene).brushSurface();
  b.carry=0;
 }
 strokeTo(gesture.start);
}

// Grass strokes are sampled in meadow coordinates at a constant spacing,
// independent of zoom, frame rate or the number of events from a stylus.
// Each plot owns its part of the stroke for erasing and undo.
function paintGrass(b,p,end){
 const u=tileSize(),x=(p.x-centerX-dx)/u,y=(p.y-centerY-dy)/u,z=b.surface(x,y);
 function stamp(x,z,strength){
  const k=idx(Math.round(z+x+4),Math.round(z-x+4));
  if(k<0)return;
  const t=tiles[k],z0=2*t.y;
  // Include every stamp owned by this plot, the old tuft and the
  // influence radius of the brush, even when the pointer moves fast.
  const box=b.area??={x0:t.x,x1:t.x,z0,z1:z0};
  box.x0=Math.min(box.x0,t.x-1);box.x1=Math.max(box.x1,t.x+1);
  box.z0=Math.min(box.z0,z0-1);box.z1=Math.max(box.z1,z0+1);
  let c=b.next[k];
  if(!b.visited.has(k)){
   b.visited.add(k);
   const base=c.id||c.path?c:plotCell(null,'grass',false);
   c=b.next[k]={...base,stamps:(c.stamps||[]).slice()};
   // Keep an existing, hand-planted tuft under the new pass.
   if(c.id==='grass'&&!c.stamps.length&&cells[k].id==='grass'){
    c.stamps.push([tiles[k].x,tiles[k].y*2,1]);
   }
  }
  const samples=c.stamps;
  let at=-1,best=Infinity;
  for(let i=0;i<samples.length;i++){
   const v=samples[i],d=(x-v[0])**2+(z-v[1])**2;
   if(d<best){best=d;at=i;}
  }
  if(best<.0064||samples.length>=96){
   const [a,d,w]=samples[at];
   samples[at]=[a,d,Math.min(1.78,Math.round((w+strength)*100)/100)];
  }else samples.push([Math.round(x*128)/128,Math.round(z*128)/128,strength]);
  b.changed=true;invalidate();
 }
 if(!b.tip){
  stamp(x,z,.96);
 }else{
  const vx=x-b.tip.x,vz=z-b.tip.z,len=Math.hypot(vx,vz),spacing=.14;
  for(let s=spacing-b.carry;s<=len&&len>0;s+=spacing){
   stamp(b.tip.x+vx*s/len,b.tip.z+vz*s/len,.39);
  }
  b.carry=(b.carry+len)%spacing;
  if(end&&b.carry>.052)stamp(x,z,.32);
 }
 b.tip={x,z};b.point=p;
}
function strokeTo(p,end=false){
 const b=gesture.brush,deltaX=p.x-b.point.x,deltaY=p.y-b.point.y;
 if(b.tool==='grass'){
  // Trace the terrain between input events too. A straight chord in
  // world space would otherwise cut across a crest on fast swipes.
  const start=b.point;
  const hops=Math.ceil(Math.hypot(deltaX,2*deltaY)/(.05*tileSize()));
  for(let s=1;s<hops;s++)paintGrass(b,{x:start.x+deltaX*s/hops,y:start.y+deltaY*s/hops},false);
  paintGrass(b,p,end);return;
 }
 const count=Math.max(1,Math.ceil(Math.hypot(deltaX,deltaY)/(tileSize()*.1)));
 function dab(k){
  if(k<0||k===b.last)return;
  if(!b.visited.has(k)){b.visited.add(k);place(k,b);}
  if(b.tool==='wall'&&!gesture.straight&&b.last>=0){
   const a=tiles[b.last],t=tiles[k];
   const d=t.i>a.i?1:t.i<a.i?3:t.j>a.j?2:0;
   function link(at,edge){
    const mask=(b.links.get(at)||0)|(1<<edge);
    b.links.set(at,mask);
    const turn=(mask&5)&&(mask&10);
    const cell=plotCell(null,'wall',!turn&&!!(mask&5));
    if(turn)cell.bend=mask;
    b.next[at]=cell;b.changed=true;
   }
   link(b.last,d);link(k,(d+2)%4);invalidate();
  }
  b.last=k;
 }
 if(b.tool==='wall'&&gesture.straight){
  // A drag follows a single isometric axis, with an exact, reversible endpoint.
  if(b.origin===undefined) b.origin=hit(gesture.start.x,gesture.start.y);
  if(b.origin<0) b.origin=hit(p.x,p.y);
  if(b.origin<0) return;
  const t=tiles[b.origin],X=(p.x-centerX-dx)/tileSize(),Y=(p.y-centerY-dy)/tileSize();
  const i=2*Y+X+4,j=2*Y-X+4;
  const offset=b.flip?j-t.j:i-t.i;
  const steps=Math.min(n-1,Math.abs(Math.round(offset)));
  b.next=cells.slice(); b.visited.clear(); b.changed=false;b.last=-1;
  for(let s=0;s<=steps;s++){
   const d=Math.sign(offset)*s;
   dab(idx(t.i+(b.flip?0:d),t.j+(b.flip?d:0)));
  }
  invalidate(); return;
 }
 for(let i=1;i<=count;i++){
  const k=hit(b.point.x+deltaX*i/count,b.point.y+deltaY*i/count);
  if(k===b.last)continue;
  if((b.tool==='trail'||b.tool==='path'||b.tool==='wall')&&k>=0&&b.last>=0){
   const t=tiles[k],prev=tiles[b.last];
   if(t.i!==prev.i&&t.j!==prev.j) dab(idx(t.i,prev.j));
  }
  dab(k); b.last=k;
 }
 b.point=p;
}
let chord=null, armed=false, windOnly=false, chosen=false;
function arm(){
 armed=true;windOnly=false;
}
map.addEventListener('pointerdown',e=>{
 if(!ready||e.button>1)return;
 if(e.isTrusted)map.setPointerCapture(e.pointerId);
 const p=point(e);
 pointers.set(e.pointerId,p);hover=-1;keyboardCursor=false;
 if(pointers.size===1){
  const pan=e.button===1||space||hit(p.x,p.y)<0;
  const sweep=!pan&&windOnly&&!opened;
  gesture={start:p,dx,dy,moved:pan,pan,sweep,straight:e.shiftKey};
  if(sweep)breeze.air(p.x,p.y);
  else if(!pan){
   arm();
   if(e.pointerType!=='touch'||e.shiftKey)startStroke();
  }
  // A stationary touch opens tools without planting a tile. Tap still
  // places immediately on release, and dragging starts a stroke.
  if(!pan&&e.pointerType==='touch'&&!e.shiftKey)gesture.timer=setTimeout(()=>{
   if(!gesture||gesture.moved||pointers.size!==1)return;
   gesture.moved=true;gesture.sweep=false;breeze.leave();
   tools(true,opened&&$('actions').hidden);
  },460);
  chord=null;
 }else{
  clearTimeout(gesture.timer);gesture.brush=null;gesture.moved=true;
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
   for(const sample of e.getCoalescedEvents?.()||[])strokeTo(point(sample));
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
     for(const sample of e.getCoalescedEvents?.()||[])strokeTo(point(sample));
     strokeTo(p);
    }
   }
  }
 }else if(!pointers.size&&e.pointerType!=='touch'){
   // Track Delete's target silently. Only arrow navigation needs a marker.
   hover=armed&&!space?hit(p.x,p.y):-1;
   if(keyboardCursor){keyboardCursor=false;invalidate();}
 }
 if(!pointers.size||gesture?.brush||(gesture?.sweep&&pointers.size===1))breeze.air(p.x,p.y);
});
map.addEventListener('pointerleave',()=>{hover=-1;breeze?.leave();invalidate();});
function release(e){
 if(!pointers.has(e.pointerId))return;
 const up=e.type==='pointerup';
 if(!up)chord=null;
 // A fast touch can begin and end between two animation frames.
 if(up&&pointers.size===1&&gesture&&!gesture.moved&&!gesture.sweep)startStroke();
 pointers.delete(e.pointerId);
 if(!pointers.size){
  clearTimeout(gesture?.timer);
  if(up && gesture){
   if(gesture.brush){
    strokeTo(point(e),true);
    if(gesture.brush.changed){
     if(gesture.brush.tool==='grass')lastBrush=gesture.brush;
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
 else if(k==='a')tools(true,$('actions').hidden);
 else if(k==='h'){hills=!hills;invalidate();}
 else if(k==='escape'){tools(false);armed=chosen=false;windOnly=true;hover=-1;map.focus({preventScroll:true});invalidate();}
 else if(k==='0'||(e.code==='Digit0'&&e.shiftKey))cycle(e.shiftKey?-1:1);
 else if(/^[1-6]$/.test(k))selectGroup(Number(k)-1);
 else if(k==='r')flip();
 else if(k==='f')fit();
 else if(k==='e')select('erase');
 else if(k==='b')toggleWind();
 else if(k==='+'||k==='=')changeZoom(1.25);
 else if(k==='-')changeZoom(.8);
 else if(k===' '&&e.target.tagName!=='BUTTON'){
  space=true;hover=-1;map.classList.add('pan');invalidate();
 }else if(k.startsWith('arrow')){
  map.focus({preventScroll:true});arm();keyboardCursor=true;
  const t=tiles[hover]||tiles[idx(4,4)],i=t.i+Number(k==='arrowright')-Number(k==='arrowleft');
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
  if(id==='field')return;
  const image=new Image(); a.image=image; image.src=a.src;
  if(image.decode) await image.decode();
  else if(!image.complete) await new Promise((resolve,reject)=>{ image.onload=resolve; image.onerror=reject; });
  a.ratio=image.naturalHeight/image.naturalWidth;
  a.x??=.5; a.a??=.5; a.w??=1;
  if(id!=='grass'&&!id.startsWith('path')&&!id.startsWith('trail')){
   try{
    const m=document.createElement('canvas'); m.width=80; m.height=80;
    const c=m.getContext('2d'); c.drawImage(image,0,0,80,80); a.alpha=c.getImageData(0,0,80,80).data;
   }catch{}
  }
 }));
 makePalette();
 breeze=new window.MeadowBreeze($('wind'));
 trees={tree:new Tree(art.tree,boughs,.2434,.715),maple:new Tree(art.maple,mapleBoughs,.3369,.8054)};
 pond=new PondSurface();
 breeze.onFrame=renderVillage;
 breeze.editPending=()=>dirty;
 breeze.onPause=windButton;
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
