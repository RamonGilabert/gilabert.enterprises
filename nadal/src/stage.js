// An emulated GPU can spend several frames rasterizing the cloud. Use
// the same simulation with the direct pixel renderer on those drivers.
function chooseSurface() {
  const canvas=document.querySelector('#fir');
  const gl=canvas.getContext('webgl2',{antialias:false,alpha:false,depth:false,
                                      stencil:false,failIfMajorPerformanceCaveat:true});
  const info=gl && gl.getExtension('WEBGL_debug_renderer_info');
  const emulated=info && /SwiftShader|llvmpipe|softpipe|basic render driver/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  if(gl && !emulated) {
    try { return {canvas,gl,render:gpuRenderer(gl)} }
    catch(error) { console.warn('Using Canvas 2D:',error) }
  }
  if(gl) {
    // A canvas can only have one context type. Switch before the first
    // frame and before installing any input handlers.
    const replacement=canvas.cloneNode(false);
    canvas.replaceWith(replacement);
    return {canvas:replacement,gl:null};
  }
  return {canvas,gl};
}
const invitation=document.querySelector('.invitation');
const paired=invitation?.innerHTML;
const {canvas,gl,render}=chooseSurface();
let draw=render || softwareRenderer(canvas.getContext('2d',{alpha:false}));
const media=matchMedia('(prefers-reduced-motion: reduce)');
let layout=4, compact=1;
let view, t=0, previous=0, raf=0, paused=media.matches, lost=false;
let intro=media.matches ? duration : 0;
let guiding=!media.matches, guideTime=0;
function guideTurn(elapsed=0) {
  if(!guiding) return;
  guideTime=min(turnEnd,guideTime+elapsed);
  turn.angle=turn.previous=turn.target=openingAngle(guideTime);
  if(guideTime>=turnEnd) guiding=false;
}
let letters=null, dust=null, planted=false, dotted=false, zoom=0, ink=0;
const motionAllowed=()=>!media.matches && !paused;
const root=document.documentElement;
const fullElement=()=>document.fullscreenElement || document.webkitFullscreenElement;
const enter=root.requestFullscreen||root.webkitRequestFullscreen;
const exit=document.exitFullscreen||document.webkitExitFullscreen;
function fullscreen(){
  if(!enter || !exit || document.fullscreenEnabled===false) return;
  const action=fullElement()?exit.call(document):enter.call(root);
  if(action) action.catch(()=>{});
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
let mouseX=0,mouseY=0;
function move(e) {
  if(paused || !view || e.isPrimary===false) return;
  if(turn.id!==null && e.pointerId===turn.id) {
    const scale=view.px/view.unit;
    const samples=e.getCoalescedEvents?.();
    if(samples) for(const sample of samples) rotateTo(sample,scale);
    rotateTo(e,scale);
  }
  mouseX=e.clientX; mouseY=e.clientY;
  projectPointer();
  if(!pointer.inside) {
    pointer.x=pointer.tx; pointer.y=pointer.ty;
  }
  pointer.inside=true;
}
// Move the camera, never rescale the canvas. The same coordinate transform
// is used for the pointer, including while the framing is changing.
function projectPointer() {
  pointer.tx=(mouseX-view.centerX)*view.px/view.unit+view.midX;
  pointer.ty=(view.centerY-mouseY)*view.py/view.unit+view.midY;
}
function frameTree() {
  const {frameWidth:width,frameHeight:height}=view;
  const scale=smooth(0,1,zoom);
  // The vertical composition makes room for type by reducing the fir.
  // Preserve the full sky's projection and particle scale.
  const skyUnit=mix(min(height*.854,width*1.15),min(height*.946,width*1.34),scale)/1000;
  const composition=smooth(0,1,compact);
  // Short landscape screens need to keep space for the title and date.
  const factor=width>height ? min(1.03,view.phoneScale) : view.phoneScale;
  const unit=skyUnit*(1-.225*composition)*factor;
  view.skyUnit=skyUnit;
  view.skyRadius=skyUnit**.91*.86;
  view.skyPower=1.49*(skyUnit/view.skyRadius)**2;
  view.midY=mix(478,.504*height/unit,scale);
  view.unit=unit;
  view.radius=unit**.91*.86;
  view.power=1.49*(unit/view.radius)**2;
  if(pointer.inside) projectPointer();
}
function centerDocument() {
  const page=document.scrollingElement;
  const frame=canvas.parentElement;
  if(!page || !frame || !frame.offsetTop) return;
  if(abs(page.scrollTop-frame.offsetTop)>1) page.scrollTop=frame.offsetTop;
}
function resize(){
  centerDocument();
  const w=max(1,canvas.clientWidth),h=max(1,canvas.clientHeight);
  const dpr=min(devicePixelRatio||1,gl?2.5:1.5,sqrt((gl?9600000:2900000)/(w*h)));
  const width=max(1,Math.round(w*dpr)), height=max(1,Math.round(h*dpr));
  // Keep the visible framing independent of the extra sky behind the insets.
  const frame=canvas.parentElement || canvas;
  const centerX=frame.clientWidth*.5,centerY=frame.clientHeight*.5;
  const phoneScale=window.getComputedStyle ?
    parseFloat(getComputedStyle(frame).getPropertyValue('--tree-scale')) || 1 : 1;
  if(view && view.width===width && view.height===height && view.dpr===dpr &&
     view.centerX===centerX && view.centerY===centerY && view.phoneScale===phoneScale) return;
  canvas.width=width; canvas.height=height;
  const px=width/w,py=height/h;
  const frameWidth=max(1,2*centerX*px),frameHeight=max(1,2*centerY*py);
  const unit=min(frameHeight*.854,frameWidth*1.15)/1000;
  const count=tree.N+min(airLimit,Math.ceil((width/unit+370)*(height/unit+370)*.00444));
  view={width,height,frameWidth,frameHeight,centerX,centerY,px,py,phoneScale,
        count,unit,radius:1,power:1,midX:0,midY:478,dpr,intro};
  leave();
  frameTree();
  if(dust) dust.sample();
  redraw();
}
function redraw(){
  if(lost || !view) return;
  view.intro=intro;
  guideTurn();
  animate(t,0);
  draw(view);
  if(ink>0) dust.draw(t,smooth(0,1,ink));
}
function approach(from,on,step) {
  return on ? min(1,from+step) : max(0,from-step);
}
function frame(now) {
  const elapsed=previous ? (now-previous)*.001 : 0;
  previous=now;
  if(elapsed>0) {
    const dt=min(elapsed,.04);
    t+=dt;
    intro=min(duration,intro+elapsed);
    view.intro=intro;
    guideTurn(elapsed);
    if(zoom!==Number(planted) || compact!==Number(layout===4)) {
      compact=approach(compact,layout===4,elapsed/.72);
      zoom=approach(zoom,planted,elapsed/.86);
      frameTree();
    }
    if(ink!==Number(dotted)) {
      ink=approach(ink,dotted,elapsed/.48);
      dust.blend(smooth(0,1,ink));
    }
    animate(t,dt);
    draw(view);
    if(ink>0) dust.draw(t,smooth(0,1,ink));
  }
  raf=requestAnimationFrame(frame);
}
function sync(){
  cancelAnimationFrame(raf);
  previous=0;
  leave();
  if(!paused && !document.hidden && !lost) {
    raf=requestAnimationFrame(frame);
    letters?.play();
  } else {
    letters?.pause();
  }
}
function togglePlanted() {
  planted=!planted;
  if(!motionAllowed()) {
    zoom=Number(planted);
    frameTree();
    redraw();
  }
}
function toggleLetters() {
  if(!dust) {
    dust=particleLetters();
    dust.sample();
    if(document.fonts.status==='loading') document.fonts.ready.then(()=>{
      dust.sample();
      if(ink>0) dust.draw(t,smooth(0,1,ink));
    });
  }
  dotted=!dotted;
  if(!motionAllowed()) {
    ink=Number(dotted);
    dust.blend(ink);
    if(ink) dust.draw(t,ink);
  }
}
canvas.addEventListener('pointermove',move);
function grabTurn(e) {
  // Hand off the current pose permanently, even on a tap mid-entrance.
  guiding=false;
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
window.addEventListener('resize',resize);
window.addEventListener('pageshow',centerDocument);
document.addEventListener('scrollend',centerDocument);
if(window.ResizeObserver) {
  const observer=new ResizeObserver(resize);
  observer.observe(canvas.parentElement);
  observer.observe(canvas);
}
document.addEventListener('visibilitychange',sync);
window.addEventListener('keydown',e=>{
  if(e.repeat || e.metaKey || e.altKey || e.ctrlKey || e.isComposing) return;
  switch(e.key.toLowerCase()) {
    case ' ': e.preventDefault(); paused=!paused; sync(); break;
    case 'f': fullscreen(); break;
    case 't': togglePlanted(); break;
    case 'p': toggleLetters(); break;
    case '1': case '2': case '3': case '4': showLayout(Number(e.key)); break;
  }
});
media.addEventListener('change',e=>{
  paused=e.matches;
  if(paused) {
    intro=duration;
    guiding=false;
    letters?.finish();
    letters=null;
    zoom=Number(planted); ink=Number(dotted); compact=Number(layout===4);
    dust?.blend(ink);
    frameTree();
    redraw();
  }
  sync();
});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true;sync()});
canvas.addEventListener('webglcontextrestored',()=>{
  draw=gpuRenderer(gl);
  lost=false;
  redraw();
  sync();
});
setLabels();
resize();
if(!media.matches) letters=revealLetters();
invitation?.classList.remove('entering');
sync();
