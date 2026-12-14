// An emulated GPU can spend several frames rasterizing the cloud. Use
// the same simulation with the direct pixel renderer on those drivers.
function chooseSurface() {
  const canvas=document.querySelector('canvas');
  const gl=canvas.getContext('webgl2',{antialias:false,alpha:false,depth:false,
                                      stencil:false,failIfMajorPerformanceCaveat:true});
  const info=gl && gl.getExtension('WEBGL_debug_renderer_info');
  if(info && /SwiftShader|llvmpipe|softpipe|basic render driver/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) {
    // A canvas can only have one context type. Switch before the first
    // frame and before installing any input handlers.
    const replacement=canvas.cloneNode(false);
    canvas.replaceWith(replacement);
    return {canvas:replacement,gl:null};
  }
  return {canvas,gl};
}
const {canvas,gl}=chooseSurface();
let draw=gl ? gpuRenderer(gl) : softwareRenderer(canvas.getContext('2d',{alpha:false}));
const media=matchMedia('(prefers-reduced-motion: reduce)');
let view, t=0, previous=0, raf=0, paused=media.matches, lost=false;
let hideTimer;
const playback=document.getElementById('playback');
const screenButton=document.getElementById('screen');
const root=document.documentElement;
const fullElement=()=>document.fullscreenElement || document.webkitFullscreenElement;
const enter=root.requestFullscreen||root.webkitRequestFullscreen;
const exit=document.exitFullscreen||document.webkitExitFullscreen;
screenButton.hidden=!(enter && exit) || document.fullscreenEnabled===false;

function showControls() {
  clearTimeout(hideTimer);
  document.body.classList.remove('idle');
  document.body.classList.add('show');
  hideTimer=setTimeout(()=>{
    document.body.classList.remove('show');
    if(!paused) document.body.classList.add('idle');
  },1950);
}
function describe(button,label,key,path){
  button.title=label+' ('+key+')';
  button.setAttribute('aria-label',label);
  button.querySelector('path').setAttribute('d',path);
}
function updateControls() {
  document.body.classList.toggle('still',paused);
  describe(playback,paused?'Play':'Pause','Space',paused?'M8 5l11 7-11 7Z':'M8 5v14M16 5v14');
  const full=fullElement();
  describe(screenButton,full?'Exit full screen':'Full screen','F',
    full?'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5':'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5');
}
function fullscreen(){
  if(screenButton.hidden) return;
  const action=fullElement()?exit.call(document):enter.call(root);
  if(action) action.catch(updateControls);
}
// Measure the last part of the gesture directly from input timestamps.
// A flick can start and end between two frames on a busy display.
function recordTurn(time) {
  const a=turn.samples;
  turn.quiet=0;
  if(a.length>1 && time-a[a.length-1].time>=180) a.splice(0,a.length-1);
  a.push({time,angle:turn.hand});
  while(a.length>2 && a[1].time<time-290) a.shift();
}
function throwSpeed(time) {
  const a=turn.samples, end=a[a.length-1];
  if(a.length<2 || turn.travel<=5 || time-end.time>=170) return 0;
  function recent(ms) {
    const cutoff=end.time-ms;
    let i=a.length-2;
    while(i>0 && a[i].time>cutoff) --i;
    const p=a[i], q=a[i+1];
    // A pause before a new flick is outside the velocity sample.
    const begin=max(p.time,q.time-105);
    const part=clamp((cutoff-begin)/max(1,q.time-begin));
    const angle=mix(p.angle,q.angle,part);
    return 1000*(end.angle-angle)/max(24,min(ms,end.time-begin));
  }
  const slow=recent(108), fast=recent(46);
  let rate=slow*fast<0 ? fast*.88 : .72*slow+.28*fast;
  // A trackpad may deliver one small residual movement before lift-off.
  // Save part of a strong sweep, unless the hand has turned back.
  const sweep=recent(280);
  if(rate*sweep>=0 && abs(sweep)>2.2 && abs(rate)<.84*abs(sweep))
    rate=mix(rate,.84*sweep,smooth(2.2,6,abs(sweep)));
  const flick=smooth(5,18,turn.travel)*smooth(.32,1.75,abs(rate))*(1-smooth(68,170,time-end.time));
  // Each swipe contributes an impulse. Soften extreme input samples
  // individually, leaving the momentum already in the tree intact.
  const push=rate*1.32;
  return push*flick/sqrt(1+(push/38)**2);
}
function releaseTurn(event) {
  if(turn.id===null) return;
  const id=turn.id;
  const push=event ? throwSpeed(event.timeStamp) : 0;
  if(push) {
    turn.spin+=push/sqrt(1+(turn.spin/42)**2);
  } else {
    if(turn.spin && turn.travel<=5) turn.target=turn.previous=turn.angle;
    turn.spin=0;
    if(!event) turn.target=turn.previous;
  }
  turn.id=null;
  turn.samples.length=0;
  turn.tiltTarget=0;
  pointer.held=false;
  if(canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}
function leave(){
  pointer.inside=false;
  releaseTurn();
}
function rotateTo(e,scale) {
  const delta=(e.clientX-turn.lastX)*scale*.00465;
  turn.hand+=delta;
  turn.travel=max(turn.travel,abs(e.clientX-turn.origin));
  // Dragging against a moving tree dissipates the old spin as the hand
  // moves. A short counter-stroke checks the speed, a sweep reverses it.
  if(delta*turn.spin<0 && turn.travel>5) turn.spin*=exp(-1.1*abs(delta));
  // The grip can slip on a very fast swipe. Keep the full hand velocity
  // for the throw, but never queue a backlog of whole turns.
  turn.target=turn.previous+clamp(turn.target-turn.previous+delta,-.82,.82);
  if(delta!==0) recordTurn(e.timeStamp);
  turn.tiltTarget=clamp(turn.tiltTarget+(e.clientY-turn.lastY)*scale*.00057,-.095,.155);
  turn.lastX=e.clientX; turn.lastY=e.clientY;
}
function move(e) {
  if(paused || !view || e.isPrimary===false) return;
  if(turn.id!==null && e.pointerId===turn.id) {
    const scale=view.width/(canvas.clientWidth*view.unit);
    const samples=e.getCoalescedEvents?.();
    if(samples) for(const sample of samples) rotateTo(sample,scale);
    rotateTo(e,scale);
  }
  pointer.tx=(e.clientX-canvas.clientWidth*.5)*view.width/(canvas.clientWidth*view.unit)+view.midX;
  pointer.ty=(canvas.clientHeight*.5-e.clientY)*view.height/(canvas.clientHeight*view.unit)+view.midY;
  if(!pointer.inside) {
    pointer.x=pointer.tx; pointer.y=pointer.ty;
  }
  pointer.inside=true;
}
function resize(){
  const w=max(1,canvas.clientWidth), h=max(1,canvas.clientHeight);
  const dpr=min(devicePixelRatio||1,gl?2:1.5,sqrt((gl?9200000:2900000)/(w*h)));
  const width=max(1,Math.round(w*dpr)), height=max(1,Math.round(h*dpr));
  if(view && view.width===width && view.height===height) return;
  canvas.width=width; canvas.height=height;
  const unit=min(height*.839,width*1.12)/1000;
  const radius=unit**.91;
  const count=tree.N+min(airLimit,Math.ceil((width/unit+370)*(height/unit+370)*.00444));
  view={width,height,count,unit,radius,power:1.417*(unit/radius)**2,midX:0,midY:474,dpr};
  leave();
  animate(t,0);
  if(!lost) draw(view);
}
function frame(now) {
  const dt=previous ? clamp((now-previous)*.001,0,.04):0;
  previous=now;
  if(dt>0) {
    t+=dt;
    animate(t,dt);
    draw(view);
  }
  raf=requestAnimationFrame(frame);
}
function sync(){
  cancelAnimationFrame(raf);
  previous=0;
  leave();
  if(!paused && !document.hidden && !lost) raf=requestAnimationFrame(frame);
  updateControls();
}
function toggle() {
  paused=!paused;
  showControls();
  sync();
}
canvas.addEventListener('pointermove',move);
function grabTurn(e) {
  move(e);
  pointer.held=true;
  turn.id=e.pointerId;
  turn.lastX=e.clientX; turn.lastY=e.clientY;
  turn.origin=e.clientX; turn.hand=turn.travel=0;
  if(!turn.spin) turn.previous=turn.target=turn.angle;
  turn.tiltTarget=turn.tilt;
  recordTurn(e.timeStamp);
}
canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0 || !e.isPrimary || paused || turn.id!==null) return;
  grabTurn(e);
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup',e=>{
  if(e.pointerId!==turn.id) return;
  move(e);
  releaseTurn(e);
});
canvas.addEventListener('pointerleave',()=>{
  if(turn.id===null) pointer.inside=false;
});
canvas.addEventListener('pointercancel',leave);
canvas.addEventListener('lostpointercapture',e=>{
  if(e.pointerId===turn.id) leave();
});
window.addEventListener('blur',leave);
window.addEventListener('pointermove',showControls,{passive:true});
window.addEventListener('resize',resize);
document.addEventListener('visibilitychange',sync);
document.addEventListener('fullscreenchange',updateControls);
document.addEventListener('webkitfullscreenchange',updateControls);
playback.addEventListener('click',toggle);
screenButton.addEventListener('click',fullscreen);
window.addEventListener('keydown',e=>{
  if(e.repeat || e.metaKey || e.altKey || e.ctrlKey) return;
  if(e.code==='Space') {
    if(e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return;
    e.preventDefault();
    toggle();
  } else if(e.key.toLowerCase()==='f') {
    fullscreen();
  }
});
media.addEventListener('change',e=>{paused=e.matches;sync();showControls()});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;sync()});
canvas.addEventListener('webglcontextrestored',()=>{
  draw=gpuRenderer(gl);
  lost=false;
  draw(view);
  sync();
});
resize();
sync();
showControls();
