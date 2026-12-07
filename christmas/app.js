'use strict';
const $ = selector => document.querySelector(selector);
const defaults = Object.freeze({blur:1.45,merge:.28,softness:.18,speed:8,depth:1,stagger:.5,tracking:0,hardMix:false,overlayStrength:1,paper:'#f0161d',ink:'#000000'});
const specs = [
 ['blur','Blur radius',0,6,.05,'ink',' px'],
 ['merge','Ink spread',0,1,.01,'ink',''],
 ['softness','Edge softness',0,1.5,.01,'ink',''],
 ['speed','Motion pace',2,20,.5,'motion',' s'],
 ['depth','Animation depth',0,1,.01,'motion',''],
 ['stagger','Letter variation',0,1,.01,'motion',''],
 ['overlayStrength','Overlay strength',0,1,.01,'texture',''],
 ['tracking','Letter spacing',-1,1,.05,'type',' px']
];
let state={...defaults},phase=0,previous=0,frameId=0,renderer,addressRenderer,compare=false,resizeTimer,typeVisible=true;
const controls=new Map(),animate=$('#animate'),phaseInput=$('#phase');
const pointer=new InkPointer(matchMedia('(prefers-reduced-motion:reduce)').matches);
const presets={subtle:{blur:.7,merge:.22,softness:.12,speed:10,depth:1,stagger:.3},bleed:{blur:1.45,merge:.28,softness:.18,speed:8,depth:1,stagger:.5},melt:{blur:3.8,merge:.7,softness:.45,speed:10,depth:1,stagger:.7}};
try{const saved=JSON.parse(localStorage.getItem('christmas-ink-v3'));if(saved){state.hardMix=saved.hardMix===true;for(const [key,,min,max]of specs)if(Number.isFinite(saved[key]))state[key]=Math.max(min,Math.min(max,saved[key]));for(const key of ['paper','ink'])if(/^#[0-9a-f]{6}$/i.test(saved[key]))state[key]=saved[key];}}catch{}
const persist=()=>{try{localStorage.setItem('christmas-ink-v3',JSON.stringify(state));}catch{}};
for(const [key,label,min,max,step,section,unit]of specs){
 const row=document.createElement('div');row.className='row';
 row.innerHTML=`<label for="${key}">${label}<output id="${key}-value"></output></label><input id="${key}" type="range" min="${min}" max="${max}" step="${step}">`;
 $(`#${section}-controls`).append(row);const input=$(`#${key}`),output=$(`#${key}-value`);controls.set(key,{input,output,unit});
 input.addEventListener('input',()=>{state[key]=Number(input.value);sync();if(key==='tracking')queueResize();requestDraw();document.querySelectorAll('[data-preset]').forEach(b=>b.classList.remove('active'));});
 input.addEventListener('change',persist);input.addEventListener('dblclick',()=>{state[key]=defaults[key];sync();queueResize();requestDraw();persist();});
}
function sync(){
 for(const [key,{input,output,unit}]of controls){input.value=state[key];output.textContent=Number(state[key].toFixed(2))+unit;}
 $('#hard-mix').checked=state.hardMix;document.body.classList.toggle('hard-mix',state.hardMix);paintGrainBackground();
 const style=document.documentElement.style;
 style.setProperty('--overlay-strength',state.overlayStrength);paintOverlay();
 style.setProperty('--paper',state.paper);style.setProperty('--ink',state.ink);
 style.setProperty('--tracking',`${state.tracking/48}em`);
 $('#paper-color').value=state.paper;$('#ink-color').value=state.ink;
 $('meta[name="theme-color"]').content=state.paper;
}
$('#hard-mix').addEventListener('change',e=>{state.hardMix=e.target.checked;sync();persist();requestDraw();});
function tick(now){
 frameId=0;const dt=previous?Math.min((now-previous)/1000,.05):0;previous=now;
 if(animate.checked&&!compare)phase+=dt*Math.PI*2/state.speed;
 pointer.step(dt||1/60);
 renderer?.draw(state,phase,compare,pointer);addressRenderer?.draw(state,phase+1.7,compare,pointer);
 // The panel is only updated at 5 Hz, never on every animation frame.
 if(now-(tick.uiTime||0)>200){const p=(phase%(Math.PI*2))/(Math.PI*2)*100;phaseInput.value=p;$('#phase-value').textContent=Math.round(p)+'%';tick.uiTime=now;}
 if((animate.checked||pointer.moving||renderer?.hotspotMoving||addressRenderer?.hotspotMoving)&&!document.hidden&&typeVisible&&!compare&&renderer&&!renderer.lost)frameId=requestAnimationFrame(tick);
}
function requestDraw(){if(!frameId&&!document.hidden)frameId=requestAnimationFrame(tick);}
function queueResize(){clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{paintGrainBackground();paintOverlay();renderer?.resize(state);addressRenderer?.resize(state);requestDraw();},100);}
function toggleMotion(){previous=0;requestDraw();}
animate.addEventListener('change',toggleMotion);
phaseInput.addEventListener('input',()=>{animate.checked=false;phase=Number(phaseInput.value)/100*Math.PI*2;$('#phase-value').textContent=Math.round(Number(phaseInput.value))+'%';requestDraw();});
document.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{Object.assign(state,presets[b.dataset.preset]);sync();requestDraw();persist();document.querySelectorAll('[data-preset]').forEach(x=>x.classList.toggle('active',x===b));});
for(const key of ['paper','ink'])$(`#${key}-color`).addEventListener('input',e=>{state[key]=e.target.value;sync();requestDraw();persist();});
$('#reset').onclick=()=>{state={...defaults};phase=0;animate.checked=true;sync();renderer?.resize(state);addressRenderer?.resize(state);requestDraw();persist();document.querySelectorAll('[data-preset]').forEach(b=>b.classList.toggle('active',b.dataset.preset==='bleed'));};
function comparison(value){compare=value;previous=0;requestDraw();}
$('#compare').onpointerdown=e=>{comparison(true);e.currentTarget.setPointerCapture(e.pointerId);};
$('#compare').onpointerup=$('#compare').onpointercancel=()=>comparison(false);
$('#compare').onkeydown=e=>{if(e.code==='Space'){e.preventDefault();comparison(true);}};
$('#compare').onkeyup=$('#compare').onblur=()=>comparison(false);
function collapse(value){$('#controls').hidden=value;$('#collapse').textContent=value?'+':'−';$('#collapse').setAttribute('aria-expanded',String(!value));$('#collapse').setAttribute('aria-label',value?'Expand controls':'Collapse controls');}
$('#collapse').onclick=()=>collapse(!$('#controls').hidden);
function toggleControls(){document.body.classList.toggle('clean');pointer.clear();requestDraw();}
$('#save').onclick=()=>{const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='christmas-ink-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
document.addEventListener('keydown',e=>{
 if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.target.isContentEditable||e.target.matches('textarea,input:not([type=range]):not([type=checkbox])'))return;
 if(e.code==='KeyC'){e.preventDefault();toggleControls();return;}
 if(e.code==='Space'&&!e.target.matches('button,input')){e.preventDefault();animate.checked=!animate.checked;toggleMotion();}
});
// Capture a primary finger only on the poster. Pinch zoom remains native.
let touchId=null;
function movePointer(e){
 if(e.isPrimary===false)return;
 if(e.target.closest('#panel')){pointer.clear();requestDraw();return;}
 if(e.pointerType!=='mouse'&&e.pointerId!==touchId)return;
 pointer.move(e.clientX,e.clientY,e.pointerType,innerWidth);requestDraw();
}
$('main').addEventListener('pointerdown',e=>{
 if(e.isPrimary===false)return;
 if(e.pointerType!=='mouse'){touchId=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);}
 movePointer(e);
});
document.addEventListener('pointermove',movePointer,{passive:true});
function clearPointer(){touchId=null;pointer.clear();requestDraw();}
document.addEventListener('pointerup',e=>{if(e.pointerId===touchId)clearPointer();},{passive:true});
document.addEventListener('pointercancel',e=>{if(e.pointerId===touchId||(touchId===null&&e.pointerType==='mouse'))clearPointer();},{passive:true});
$('main').addEventListener('lostpointercapture',e=>{if(e.pointerId===touchId)clearPointer();});
document.documentElement.addEventListener('pointerleave',clearPointer);
window.addEventListener('blur',clearPointer);
document.addEventListener('visibilitychange',()=>{if(document.hidden){pointer.clear();pointer.strength=0;cancelAnimationFrame(frameId);frameId=0;previous=0;}else requestDraw();});
window.addEventListener('ink-ready',requestDraw);window.addEventListener('resize',queueResize);
// Dragging the panel changes a transform only; it never changes the type layout.
let drag;
$('#panel-handle').addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;const rect=$('#panel').getBoundingClientRect();drag={x:e.clientX,y:e.clientY,left:rect.left,top:rect.top};e.currentTarget.setPointerCapture(e.pointerId);});
$('#panel-handle').addEventListener('pointermove',e=>{if(!drag)return;const panel=$('#panel');const x=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,drag.left+e.clientX-drag.x));const y=Math.max(8,Math.min(innerHeight-60,drag.top+e.clientY-drag.y));panel.style.inset=`${y}px auto auto ${x}px`;panel.style.maxHeight=`calc(100svh - ${y+8}px)`;});
$('#panel-handle').onpointerup=$('#panel-handle').onpointercancel=()=>drag=null;
function fallback(){ $('#headline').classList.remove('rendered');$('#ink-canvas').hidden=true;cancelAnimationFrame(frameId);frameId=0; }
if(matchMedia('(prefers-reduced-motion:reduce)').matches)animate.checked=false;
if(innerWidth<700)collapse(true);
const grainImage=new Image();
grainImage.onload=()=>{renderer?.setGrain(grainImage);addressRenderer?.setGrain(grainImage);paintGrainBackground();requestDraw();};
// The separate Hard Mix image is fetched only when enabled.
function paintGrainBackground(){
 const canvas=$('#grain-background');canvas.hidden=!state.hardMix;
 if(state.hardMix&&!grainImage.src)grainImage.src='textures/paper-original.jpg';
 if(!state.hardMix||!grainImage.complete||!grainImage.naturalWidth)return;
 const w=Math.round(innerWidth*devicePixelRatio),h=Math.round(innerHeight*devicePixelRatio),key=w+'/'+h+'/'+state.paper;
 if(canvas.dataset.key===key)return;canvas.dataset.key=key;canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d');ctx.drawImage(grainImage,0,0,w,h);const pixels=ctx.getImageData(0,0,w,h),d=pixels.data;
 const base=PrintColor.color(state.paper),lookup=PrintColor.gray,palette=PrintColor.palette;
 // Same profile conversion and threshold as the text shader.
 for(let i=0;i<d.length;i+=4){
  const gray=d[i]*4;let index=0;
  for(let c=0;c<4;c++)index=index*2+(lookup[gray+c]+base[c]>=255?1:0);
  d[i]=palette[index*3];d[i+1]=palette[index*3+1];d[i+2]=palette[index*3+2];d[i+3]=255;
 }
 ctx.putImageData(pixels,0,0);
}
const overlayImage=new Image();
overlayImage.onload=paintOverlay;
overlayImage.src='textures/streaky-original.jpg';
function paintOverlay(){
 if(!overlayImage.complete||!overlayImage.naturalWidth)return;
 const canvas=$('#paper-grain'),w=Math.round(innerWidth*devicePixelRatio),h=Math.round(innerHeight*devicePixelRatio);
 const key=w+'/'+h+'/'+state.paper;if(canvas.dataset.key===key)return;
 canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d');ctx.drawImage(overlayImage,0,0,w,h);
 const pixels=ctx.getImageData(0,0,w,h),data=pixels.data;
 const base=state.paper.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)/255),total=base[0]+base[1]+base[2];
 const lookup=new Uint8Array(256*3);
 for(let gray=0;gray<256;gray++){
  const source=gray/255;
  for(let c=0;c<3;c++){
   // Darker Color selects the entire darker colour, then Color Burn blends
   // the same original image again. Store a multiply ratio so black ink stays
   // black and the grain is continuous across the text rendering surfaces.
   const dark=source*3<total?source:base[c];
   const burn=dark>=1?1:source<=0?0:Math.max(0,1-(1-dark)/source);
   lookup[gray*3+c]=Math.round((base[c]>0?Math.min(1,burn/base[c]):1)*255);
  }
 }
 for(let i=0;i<data.length;i+=4){const g=data[i]*3;data[i]=lookup[g];data[i+1]=lookup[g+1];data[i+2]=lookup[g+2];data[i+3]=255;}
 ctx.putImageData(pixels,0,0);canvas.dataset.key=key;
}
sync();
Promise.all([document.fonts.load('500 48px DaVinci'),document.fonts.load('italic 500 48px DaVinci'),document.fonts.load('600 14px DaVinci')]).then(()=>{
 try{renderer=new InkRenderer($('#ink-canvas'),$('#headline'),fallback);renderer.resize(state);addressRenderer=new InkRenderer($('#address-canvas'),$('#address'),()=>{$('#address').classList.remove('rendered');$('#address-canvas').hidden=true;},true);addressRenderer.resize(state);if(grainImage.complete&&grainImage.naturalWidth){renderer.setGrain(grainImage);addressRenderer.setGrain(grainImage);}new ResizeObserver(queueResize).observe($('#address'));requestDraw();new ResizeObserver(queueResize).observe($('#headline'));new IntersectionObserver(entries=>{typeVisible=entries[0].isIntersecting;if(!typeVisible){cancelAnimationFrame(frameId);frameId=0;previous=0;}else requestDraw();}).observe($('#headline'));}
 catch(error){console.error('Ink renderer:',error);fallback();}
});
