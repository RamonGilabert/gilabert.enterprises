import {cloud} from './cloud.js';
import {renderer} from './render.js';
import {software} from './software.js';
import {framing, pose} from './view.js';
import {wake} from './wake.js';

let canvas = document.getElementById('scene');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const compact = Math.min(innerWidth, innerHeight) < 680;
const glOptions = {antialias:false, alpha:false, depth:false, stencil:false};
let gl = canvas.getContext('webgl', glOptions);
let particles = cloud(compact, !gl);
let draw;
if (gl) {
  try {
    draw = renderer(gl, particles);
  } catch (error) {
    // A canvas with a WebGL context cannot provide a 2D context.
    console.warn('Using 2D particle rendering', error);
    const copy = canvas.cloneNode(true);
    canvas.replaceWith(copy);
    canvas = copy;
    gl = null;
    particles = cloud(compact, true);
  }
}
if (!gl) draw = software(canvas, particles);

const currents=wake(particles);
const fingers=new Map();
let elapsed=0, frameId=0, previous=null;
let playing=!reduced.matches, paused=false, lost=false;
let view, lastMove=0, lastTouch=-Infinity, slowTime=0, detail=gl?1:0;
let yaw=0, pitch=0, targetYaw=0, targetPitch=0;

function requestDraw() {
  if(!frameId && !lost && !document.hidden) frameId=requestAnimationFrame(frame);
}

function resize() {
  const w=Math.max(1,canvas.clientWidth), h=Math.max(1,canvas.clientHeight);
  const ratio=Math.min(devicePixelRatio||1,2,Math.sqrt((gl ? 3200000 : 860000)/(w*h)));
  const width=Math.max(1,Math.round(w*ratio)), height=Math.max(1,Math.round(h*ratio));
  // Size the number to the visible area. Only the particle surface
  // extends past the screen edges, including around a phone cutout.
  const box=canvas.parentElement;
  const next=framing(width,height,particles.density,
    width*(box?.clientWidth||w)/w,height*(box?.clientHeight||h)/h);
  if(view && width===canvas.width && height===canvas.height && view.pixelUnit===next.pixelUnit) return;
  canvas.width=width;
  canvas.height=height;
  view=next;
  fingers.clear();
  currents.resize(view);
  requestDraw();
}

function setPlaying(value) {
  playing=value;
  paused=!playing;
  canvas.setAttribute('aria-label',playing ? 'Pause animation' : 'Play animation');
  canvas.classList.remove('quiet');
  lastMove=performance.now();
  previous=null;
  requestDraw();
}

function frame(ms) {
  frameId=0;
  if(lost || document.hidden) return;
  const dt=previous===null || paused ? 0 : Math.min(.09,Math.max(0,(ms-previous)/1000));
  previous=ms;
  if(!fingers.size) {
    targetYaw*=Math.exp(-dt*2.7);
    targetPitch*=Math.exp(-dt*2.7);
  }
  yaw+=(targetYaw-yaw)*(1-Math.exp(-dt*12));
  pitch+=(targetPitch-pitch)*(1-Math.exp(-dt*12));
  if(playing && ms-lastMove>1700 && !fingers.size && !canvas.classList.contains('quiet')) {
    canvas.classList.add('quiet');
  }
  if(playing && detail>0) {
    if(detail===1) slowTime=Math.max(0,slowTime+(dt>.039 ? dt : -dt*2));
    if(slowTime>.73) detail=Math.max(0,detail-dt*1.9);
  }
  if(playing) elapsed+=dt;
  const wake=currents.frame(dt);
  const animate=playing || (currents.active && !paused);
  draw({elapsed,wake,detail:!gl && !animate ? 1 : detail,...view,...pose(yaw,pitch)});
  if(animate) requestDraw();
  else previous=null;
}

function position(e,bounds) {
  return {
    x:((e.clientX-bounds.left)/bounds.width*2-1)/view.scale[0],
    y:(1-2*(e.clientY-bounds.top)/bounds.height-view.center)/view.scale[1]
  };
}

function showCursor() {
  lastMove=performance.now();
  canvas.classList.remove('quiet');
}

function pull(e,bounds) {
  const finger=fingers.get(e.pointerId);
  if(!finger) return;
  const {x,y}=position(e,bounds);
  currents.move(e.pointerId,x,y);
  if(e.isPrimary && playing) {
    targetYaw=Math.max(-.18,Math.min(.18,finger.yaw-(x-finger.x)*.18));
    targetPitch=Math.max(-.06,Math.min(.11,finger.pitch-(y-finger.y)*.13));
  }
}

canvas.addEventListener('pointerdown',e=>{
  if(e.button!==0 || fingers.size>=5) return;
  const {x,y}=position(e,canvas.getBoundingClientRect());
  showCursor();
  paused=false;
  fingers.set(e.pointerId,{x,y,yaw,pitch});
  currents.start(e.pointerId,x,y);
  canvas.setPointerCapture(e.pointerId);
  requestDraw();
});

canvas.addEventListener('pointermove',e=>{
  showCursor();
  const bounds=canvas.getBoundingClientRect();
  if(fingers.has(e.pointerId)) {
    const samples=e.getCoalescedEvents?.();
    if(samples) for(const sample of samples) pull(sample,bounds);
    pull(e,bounds);
    requestDraw();
  } else if(playing && e.pointerType==='mouse' && !fingers.size) {
    const {x,y}=position(e,bounds);
    currents.hover(x,y,lastMove);
  }
});

function finish(e) {
  if(!fingers.has(e.pointerId)) return;
  if(e.type==='pointerup') {
    if(e.pointerType==='touch') lastTouch=performance.now();
    pull(e,canvas.getBoundingClientRect());
  }
  currents.end(e.pointerId);
  fingers.delete(e.pointerId);
  requestDraw();
}
for(const type of ['pointerup','pointercancel','lostpointercapture']) {
  canvas.addEventListener(type,finish);
}
canvas.addEventListener('contextmenu',e=>e.preventDefault());
// Pointer taps belong to the artwork. Keyboard and assistive button
// activation retain the ability to pause without visible controls.
canvas.addEventListener('click',e=>{
  if(e.detail===0 && !e.pointerType && !e.sourceCapabilities?.firesTouchEvents &&
      performance.now()-lastTouch>450) setPlaying(!playing);
});

document.addEventListener('keydown', e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
  if (e.code==='Space'||e.key==='Enter') {
    e.preventDefault();
    setPlaying(!playing);
  }
  if (e.key==='f' && document.fullscreenEnabled) {
    const action=document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    action.catch(()=>{});
  }
});
reduced.addEventListener('change', e => {
  if (e.matches) {
    elapsed=0;
    yaw=pitch=targetYaw=targetPitch=0;
    fingers.clear();
    currents.resize(view);
    setPlaying(false);
  }
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden) {
    for(const id of fingers.keys()) currents.end(id);
    fingers.clear();
  }
  previous=null;
  requestDraw();
});
window.addEventListener('resize',resize);
window.visualViewport?.addEventListener('resize',resize);
canvas.addEventListener('webglcontextlost', e=>{e.preventDefault();lost=true});
canvas.addEventListener('webglcontextrestored',()=>{
  draw=renderer(gl,particles);
  lost=false;
  previous=null;
  resize();
  requestDraw();
});
resize();
setPlaying(playing);
