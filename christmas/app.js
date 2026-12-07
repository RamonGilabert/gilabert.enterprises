'use strict';
const $ = selector => document.querySelector(selector);
const defaults = Object.freeze({blur:1.45,merge:.28,softness:.18,speed:8,depth:1,stagger:.5,tracking:0,paper:'#cd2c20',ink:'#000000'});
const specs = [
 ['blur','Blur radius',0,6,.05,'ink',' px'],
 ['merge','Ink spread',0,1,.01,'ink',''],
 ['softness','Edge softness',0,1.5,.01,'ink',''],
 ['speed','Motion pace',2,20,.5,'motion',' s'],
 ['depth','Animation depth',0,1,.01,'motion',''],
 ['stagger','Letter variation',0,1,.01,'motion',''],
 ['tracking','Letter spacing',-1,1,.05,'type',' px']
];
let state={...defaults},phase=0,previous=0,frameId=0,renderer,addressRenderer,compare=false,resizeTimer,typeVisible=true,reveal=1;
const controls=new Map(),animate=$('#animate'),phaseInput=$('#phase');
const pointer=new InkPointer(matchMedia('(prefers-reduced-motion:reduce)').matches);
const presets={subtle:{blur:.7,merge:.22,softness:.12,speed:10,depth:1,stagger:.3},bleed:{blur:1.45,merge:.28,softness:.18,speed:8,depth:1,stagger:.5},melt:{blur:3.8,merge:.7,softness:.45,speed:10,depth:1,stagger:.7}};
try{const saved=JSON.parse(localStorage.getItem('christmas-ink-v3'));if(saved){for(const [key,,min,max]of specs)if(Number.isFinite(saved[key]))state[key]=Math.max(min,Math.min(max,saved[key]));for(const key of ['paper','ink'])if((key!=='paper'||saved.paperVersion===3)&&/^#[0-9a-f]{6}$/i.test(saved[key]))state[key]=saved[key];}}catch{}
const persist=()=>{try{localStorage.setItem('christmas-ink-v3',JSON.stringify({...state,paperVersion:3}));}catch{}};
for(const [key,label,min,max,step,section,unit]of specs){
 const row=document.createElement('div');row.className='row';
 row.innerHTML=`<label for="${key}">${label}<output id="${key}-value"></output></label><input id="${key}" type="range" min="${min}" max="${max}" step="${step}">`;
 $(`#${section}-controls`).append(row);const input=$(`#${key}`),output=$(`#${key}-value`);controls.set(key,{input,output,unit});
 input.addEventListener('input',()=>{state[key]=Number(input.value);sync();if(key==='tracking')queueResize();requestDraw();document.querySelectorAll('[data-preset]').forEach(b=>b.classList.remove('active'));});
 input.addEventListener('change',persist);input.addEventListener('dblclick',()=>{state[key]=defaults[key];sync();queueResize();requestDraw();persist();});
}
function sync(){
 for(const [key,{input,output,unit}]of controls){input.value=state[key];output.textContent=Number(state[key].toFixed(2))+unit;}
 const style=document.documentElement.style;
 style.setProperty('--paper',state.paper);style.setProperty('--ink',state.ink);
 style.setProperty('--tracking',`${state.tracking/48}em`);
 $('#paper-color').value=state.paper;$('#ink-color').value=state.ink;
 $('meta[name="theme-color"]').content=state.paper;
}
function tick(now){
 frameId=0;const dt=previous?Math.min((now-previous)/1000,.05):0;previous=now;
 if(animate.checked&&!compare)phase+=dt*Math.PI*2/state.speed;
 if(renderer&&!compare)reveal=Math.min(1,reveal+dt/2.6);
 pointer.step(dt||1/60);
 renderer?.draw(state,phase,compare,pointer,reveal);addressRenderer?.draw(state,phase+1.7,compare,pointer,reveal);
 // The panel is only updated at 5 Hz, never on every animation frame.
 if(now-(tick.uiTime||0)>200){const p=(phase%(Math.PI*2))/(Math.PI*2)*100;phaseInput.value=p;$('#phase-value').textContent=Math.round(p)+'%';tick.uiTime=now;}
 if((reveal<1||animate.checked||pointer.moving||renderer?.hotspotMoving||addressRenderer?.hotspotMoving)&&!document.hidden&&typeVisible&&!compare&&renderer&&!renderer.lost)frameId=requestAnimationFrame(tick);
}
function requestDraw(){if(!frameId&&!document.hidden)frameId=requestAnimationFrame(tick);}
function fitType(){
 const main=$('main'),style=getComputedStyle(main),width=main.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
 const height=main.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
 const root=document.documentElement.style;state.bleedScale=innerWidth<=700?.72:1;
 if(innerWidth>700){
  const size=Math.min(innerWidth*.09,main.clientHeight*.5/5.525,176);
  root.setProperty('--type-size',size+'px');root.setProperty('--headline-width',8.1*size+'px');
  root.setProperty('--footer-size',Math.min(30,Math.max(13,innerWidth*.0255))+'px');return;
 }
 const ctx=document.createElement('canvas').getContext('2d');
 ctx.font='500 48px DaVinci';ctx.letterSpacing=state.tracking+'px';
 let units=Math.max(...['On the twelfth of','December at half','past six in the','afternoon a new'].map(line=>ctx.measureText(line).width))/48;
 ctx.font='italic 500 48px DaVinci';const italic=ctx.measureText('tradition').width;
 ctx.font='500 48px DaVinci';units=Math.max(units,(italic+ctx.measureText(' begins.').width)/48);
 ctx.font='600 48px DaVinci';ctx.letterSpacing=state.tracking+'px';const footerUnits=ctx.measureText($('#address').textContent).width/48;
 const footer=Math.min(36,Math.max(16,innerWidth*.04),(width-2)/footerUnits);
 const vertical=(height-footer*1.2-32)/5.3;
 const size=Math.min((width-2)/units,vertical,176);
 root.setProperty('--type-size',size+'px');root.setProperty('--headline-width',units*size+'px');root.setProperty('--footer-size',footer+'px');
}
function queueResize(){clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{fitType();renderer?.resize(state);addressRenderer?.resize(state);requestDraw();},100);}
function toggleMotion(){previous=0;requestDraw();}
animate.addEventListener('change',toggleMotion);
phaseInput.addEventListener('input',()=>{animate.checked=false;phase=Number(phaseInput.value)/100*Math.PI*2;$('#phase-value').textContent=Math.round(Number(phaseInput.value))+'%';requestDraw();});
document.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{Object.assign(state,presets[b.dataset.preset]);sync();requestDraw();persist();document.querySelectorAll('[data-preset]').forEach(x=>x.classList.toggle('active',x===b));});
for(const key of ['paper','ink'])$(`#${key}-color`).addEventListener('input',e=>{state[key]=e.target.value;sync();requestDraw();persist();});
$('#reset').onclick=()=>{state={...defaults};phase=0;animate.checked=true;sync();fitType();renderer?.resize(state);addressRenderer?.resize(state);requestDraw();persist();document.querySelectorAll('[data-preset]').forEach(b=>b.classList.toggle('active',b.dataset.preset==='bleed'));};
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
function fallback(){ $('#headline').classList.remove('rendered');$('#ink-canvas').hidden=true;document.body.classList.toggle('ink-loading',false);cancelAnimationFrame(frameId);frameId=0; }
if(matchMedia('(prefers-reduced-motion:reduce)').matches)animate.checked=false;
if(innerWidth<700)collapse(true);
sync();
Promise.all([document.fonts.load('500 48px DaVinci'),document.fonts.load('italic 500 48px DaVinci'),document.fonts.load('600 14px DaVinci')]).then(()=>{
 try{
  fitType();reveal=pointer.reduced?1:0;previous=0;
  renderer=new InkRenderer($('#ink-canvas'),$('#headline'),fallback);renderer.resize(state);
  addressRenderer=new InkRenderer($('#address-canvas'),$('#address'),()=>{$('#address').classList.remove('rendered');$('#address-canvas').hidden=true;},true);addressRenderer.resize(state);
  document.body.classList.toggle('ink-loading',false);
  new ResizeObserver(queueResize).observe($('#address'));new ResizeObserver(queueResize).observe($('#headline'));
  requestDraw();
  new IntersectionObserver(entries=>{typeVisible=entries[0].isIntersecting;if(!typeVisible){cancelAnimationFrame(frameId);frameId=0;previous=0;}else requestDraw();}).observe($('#headline'));
 }catch(error){console.error('Ink renderer:',error);fallback();}
}).catch(error=>{console.error('Type loading:',error);fallback();});
