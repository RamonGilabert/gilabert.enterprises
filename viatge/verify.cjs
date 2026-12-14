// Exercise scheduling and pointer input without requiring a window or GPU.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname,'sky.js'),'utf8');
const markup = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
assert(!/<(?:button|footer|input)\b/i.test(markup), 'No visible controls');

function boot({reduced=false,coarse=false,width=1200,height=800,hz=60}={}) {
  let clock=0,id=0,programId=0,program=null,target=null,texture=null;
  const frames=new Map(), fields=new Map(), values=new Map(), draws=[];
  const constants=new Map();
  const gl=new Proxy({
    getShaderParameter:()=>true,getProgramParameter:()=>true,
    getShaderPrecisionFormat:()=>({precision:23}),
    createShader:()=>({}),createProgram:()=>({id:++programId}),createBuffer:()=>({}),
    createTexture:()=>({}),createFramebuffer:()=>({}),
    useProgram:p=>program=p,bindFramebuffer:(_,f)=>target=f,
    bindTexture:(_,t)=>texture=t,framebufferTexture2D:(_a,_b,_c,t)=>fields.set(target,t),
    checkFramebufferStatus:()=>gl.FRAMEBUFFER_COMPLETE,
    getUniformLocation:(p,name)=>({id:p.id,name}),
    uniform1f:(u,v)=>values.set(u.id+u.name,v),
    uniform1i:()=>{},uniform2f:(u,x,y)=>values.set(u.id+u.name,[x,y]),
    uniform4fv:(u,a)=>values.set(u.id+u.name,Array.from(a)),
    drawArrays:()=>{
      if(target) assert.notEqual(fields.get(target),texture,'No read/write feedback on one texture');
      draws.push({program:program.id,field:!!target,ink:values.get('2u_ink')?.slice(),time:values.get('1u_time')});
    },
  },{get(t,k){if(k in t)return t[k];if(k.toUpperCase()===k){if(!constants.has(k))constants.set(k,constants.size+1);return constants.get(k);}return ()=>{};}});
  const listeners={},capture=new Set();
  const canvas={listeners,dataset:{},hidden:false,
    addEventListener:(k,f)=>listeners[k]=f,getContext:()=>gl,
    getBoundingClientRect:()=>({left:0,top:0,width,height}),
    setPointerCapture:id=>capture.add(id),hasPointerCapture:id=>capture.has(id),releasePointerCapture:id=>capture.delete(id)};
  const doc={hidden:false,listeners:{},getElementById:id=>id==='sky'?canvas:null,addEventListener(k,f){this.listeners[k]=f;}};
  const c={console,Math,Float32Array,document:doc,devicePixelRatio:2,
    matchMedia:q=>({matches:q.includes('reduced')?reduced:coarse}),
    requestAnimationFrame:f=>{frames.set(++id,f);return id;},cancelAnimationFrame:id=>frames.delete(id),
    ResizeObserver:class{constructor(f){this.f=f;}observe(){this.f();}},
    IntersectionObserver:class{constructor(f){this.f=f;}observe(){this.f([{isIntersecting:true}]);}},};
  vm.runInNewContext(source,c);
  function step(n=1){for(let i=0;i<n;i++){clock+=1000/hz;const batch=[...frames.values()];frames.clear();batch.forEach(f=>f(clock));}}
  function event(name,x,y,type='mouse'){listeners[name]({isPrimary:true,pointerId:1,pointerType:type,clientX:x,clientY:y});}
  function pause(){listeners.keydown({code:'Space',key:' ',preventDefault(){}});}
  return {canvas,doc,values,draws,frames,step,event,pause};
}

const a=boot();a.step(60);
assert.equal(a.canvas.dataset.ready,'true');
assert(a.values.get('1u_time')>12.9 && a.values.get('1u_time')<13.1,'Default animation follows wall time');
assert(a.draws.every(d=>!d.field),'Idle rendering skips the feedback pass');
assert(a.canvas.width*a.canvas.height<953000,'Desktop render budget');
a.event('pointermove',300,450);a.step(2);
assert(a.draws.every(d=>!d.field),'First hover point does not start an empty trail');
a.event('pointermove',540,390);a.step(2);
assert(a.draws.some(d=>d.field && d.ink.some(v=>v>0)),'Mouse movement deposits visible light');
a.pause();const paused=a.values.get('1u_time');a.step(600);
assert.equal(a.values.get('1u_time'),paused,'Ambient pause');
assert.equal(a.frames.size,0,'Settled pause stops rendering');
a.event('pointerdown',100,600,'touch');a.step(2);a.event('pointermove',420,360,'touch');a.step(1);
assert(a.draws.at(-2).ink.some(v=>v>0),'Finger drag deposits light');
a.event('pointerup',420,360,'touch');assert(!a.canvas.hasPointerCapture(1));
a.doc.hidden=true;a.doc.listeners.visibilitychange();assert.equal(a.frames.size,0);
a.doc.hidden=false;a.doc.listeners.visibilitychange();a.step();assert(a.frames.size>0);
const fast=boot({hz:120});fast.step(120);
assert(fast.draws.length>=58 && fast.draws.length<=64,'High refresh displays stay near 60 draws per second');
assert(Math.abs(fast.values.get('1u_time')-13)<.04,'High refresh timing remains accurate');
const slow=boot({reduced:true,coarse:true,width:390,height:844});slow.step(60);
assert(slow.values.get('1u_time')>12.2 && slow.values.get('1u_time')<12.3,'Reduced-motion setting slows the explicitly requested default animation');
assert(slow.canvas.width*slow.canvas.height<523000,'Phone render budget');
console.log('PASS: default animation, timing at 60/120 Hz, no controls, idle pass count, pixel budgets, persistent mouse/touch trails, no framebuffer feedback, pause, visibility, reduced motion.');
