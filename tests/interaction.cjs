const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const files=n=>fs.readFileSync(__dirname+'/../christmas/'+n,'utf8');
vm.runInThisContext(files('interaction.js')+'\nglobalThis.InkPointer=InkPointer;');
const p=new InkPointer();p.move(300,240,'touch',390);assert(p.radius>=65&&p.radius<=120);
p.step(1/60);assert.equal(p.dt,1/60);assert(p.strength>0&&p.strength<1);p.move(360,270);p.step(.05);assert(p.x>300&&p.x<360);
p.clear();const releaseStart=p.strength;p.step(1/60);assert(p.strength<releaseStart&&p.strength>releaseStart*.95,'Pointer pressure releases gradually');
for(let i=0;i<420;i++)p.step(1/60);assert.equal(p.strength,0);assert(!p.moving);
p.step(10);assert.equal(p.dt,.05,'A resumed frame cannot instantly consume the release');p.step(-1);assert.equal(p.dt,0);p.step(NaN);assert.equal(p.dt,1/60);
const reduced=new InkPointer(true);reduced.move(20,30);reduced.step(1/60);assert.equal(reduced.strength,1);assert(!reduced.moving);reduced.clear();reduced.step(1/60);assert.equal(reduced.strength,0);
const events={},winEvents={},elements=new Map(),classes=new Set(['clean']);let frame,draws=0;
function element(id){if(!elements.has(id))elements.set(id,{id,style:{setProperty(){}},dataset:{},hidden:false,checked:false,value:0,isContentEditable:false,events:{},matches(){return false;},closest(){return null;},setPointerCapture(i){this.captured=i},addEventListener(n,f){this.events[n]=f},setAttribute(){},append(){}});return elements.get(id);}
const rootStyles=new Map();
const measure={font:'500 48px DaVinci',letterSpacing:'0px',measureText(text){const size=parseFloat(this.font.match(/([\d.]+)px/)[1]);return {width:[...text].reduce((sum,c)=>sum+(c===' '?.22:.51)*size+parseFloat(this.letterSpacing),0)};}};
const doc={hidden:false,fonts:{load:()=>new Promise(()=>{})},body:{classList:{contains:c=>classes.has(c),toggle(c,on){if(on===undefined)on=!classes.has(c);on?classes.add(c):classes.delete(c)}}},documentElement:{style:{setProperty:(k,v)=>rootStyles.set(k,v)},addEventListener(n,f){events['html:'+n]=f}},querySelector:element,querySelectorAll:()=>[],createElement:tag=>tag==='canvas'?{getContext:()=>measure}:element('new'),addEventListener(n,f){events[n]=f}};
// Deliberately omit Image/fetch: loading the page must not request texture assets.
const ctx=vm.createContext({document:doc,window:{addEventListener(n,f){winEvents[n]=f}},localStorage:{getItem:()=>null,setItem(){}},matchMedia:()=>({matches:false}),innerWidth:1000,innerHeight:800,devicePixelRatio:2,getComputedStyle:el=>el.computed,setTimeout:()=>1,clearTimeout(){},requestAnimationFrame(f){frame=f;return 1},cancelAnimationFrame(){frame=null},console});
vm.runInContext(files('interaction.js')+'\n'+files('app.js'),ctx);
assert.equal(vm.runInContext('state.paper',ctx),'#cd2c20');
vm.runInContext('renderer={draw(){},lost:false};addressRenderer={draw(){}};',ctx);
const key=(extra={})=>({code:'KeyC',target:element('main'),preventDefault(){},...extra});
events.keydown(key());assert(!classes.has('clean'));events.keydown(key({ctrlKey:true}));assert(!classes.has('clean'));events.keydown(key({repeat:true}));assert(!classes.has('clean'));events.keydown(key());assert(classes.has('clean'));
events.keydown(key({target:{isContentEditable:true}}));assert(classes.has('clean'));
const event=(extra={})=>({isPrimary:true,pointerType:'touch',pointerId:7,clientX:100,clientY:200,target:element('main'),currentTarget:element('main'),...extra});
element('main').events.pointerdown(event());assert.equal(element('main').captured,7);assert.equal(vm.runInContext('pointer.targetStrength',ctx),1);
events.pointermove(event({clientX:180}));assert.equal(vm.runInContext('pointer.targetX',ctx),180);
events.pointermove(event({pointerId:8,isPrimary:false,clientX:900}));assert.equal(vm.runInContext('pointer.targetX',ctx),180);
events.pointercancel(event({pointerId:8,isPrimary:false}));assert.equal(vm.runInContext('pointer.targetStrength',ctx),1);
events.pointercancel(event());assert.equal(vm.runInContext('pointer.targetStrength',ctx),0);
events.pointermove(event({pointerType:'mouse',clientX:500}));assert.equal(vm.runInContext('pointer.targetStrength',ctx),1);
for(let i=0;i<100&&frame;i++){const f=frame;frame=null;f(100+i*16.7);draws++;}assert(draws>1);assert(!frame,'Paused animation stops after hotspot settles');
winEvents.blur();for(let i=0;i<420&&frame;i++){const f=frame;frame=null;f(2000+i*16.7);}assert.equal(vm.runInContext('pointer.strength',ctx),0);assert(!frame);
// The pointer can already be still while old letters are releasing their ink.
vm.runInContext('renderer={frames:0,hotspotMoving:true,draw(){this.hotspotMoving=++this.frames<30;},lost:false};requestDraw();',ctx);
for(let i=0;i<100&&frame;i++){const f=frame;frame=null;f(10000+i*16.7);}
assert.equal(vm.runInContext('renderer.frames',ctx),30,'Paused rendering continues until every glyph settles');assert(!frame);
vm.runInContext('addressRenderer={frames:0,hotspotMoving:true,draw(){this.hotspotMoving=++this.frames<30;}};requestDraw();',ctx);
for(let i=0;i<100&&frame;i++){const f=frame;frame=null;f(12000+i*16.7);}
assert.equal(vm.runInContext('addressRenderer.frames',ctx),30,'Footer release also keeps paused rendering alive');assert(!frame);
// The ink reveal completes while steady-state motion is paused.
vm.runInContext('renderer={seen:[],draw(s,p,c,h,r){this.seen.push(r)},lost:false};addressRenderer={draw(){}};reveal=0;previous=0;requestDraw();',ctx);
for(let i=0;i<200&&frame;i++){const f=frame;frame=null;f(15000+i*16.7);}
const progress=vm.runInContext('renderer.seen',ctx);assert.equal(progress[0],0);assert.equal(progress.at(-1),1);assert(progress.length>150&&progress.length<170);assert(progress.every((v,i)=>i===0||v>=progress[i-1]));assert(!frame,'Intro stops requesting frames once fully revealed');
// Portrait layouts fit the longest real text measurement to the inner width.
const main=element('main');element('#address').textContent='One Five Five Laguna Street San Francisco';
for(const width of [320,390,430,700,1200]){
 main.clientWidth=width;main.clientHeight=900;main.computed={paddingLeft:'12px',paddingRight:'12px',paddingTop:'12px',paddingBottom:'12px'};ctx.innerWidth=width;
 vm.runInContext('fitType()',ctx);assert.equal(vm.runInContext('state.bleedScale',ctx),width<=700?.72:1,'Only mobile reduces ink and pointer strength');
 const headlineWidth=parseFloat(rootStyles.get('--headline-width')),size=parseFloat(rootStyles.get('--type-size')),footer=parseFloat(rootStyles.get('--footer-size'));
 assert(headlineWidth<=width-24,'Headline never overflows the page');
 if(width<=700)assert(headlineWidth>=(width-24)*.98,'Portrait phone headline uses essentially the full inner width');
 else{assert.equal(size,Math.min(width*.09,450/5.525,176));assert.equal(footer,Math.min(30,Math.max(13,width*.0255)),'Desktop retains its previous type sizes');}
 assert(footer>=15&&footer<=36,'Footer is larger while respecting available space');
 assert(5.3*size+footer*1.2<876,'Both text blocks fit vertically');
}
assert.equal(vm.runInContext('reveal',ctx),1,'Resizing never replays the opening reveal');
const html=files('index.html');assert(!/id="(?:show|hide)"/.test(html));assert(html.includes('class="clean ink-loading"'));assert(html.includes('interaction.js'));
assert(!/textures\/|print-color\.js/.test(html),'Page has no image texture or print-colour dependencies');
console.log('Passed: C-only controls, touch capture/cancel, ignored secondary touches, capped frame intervals, slow pointer release, paused glyph/footer release, cleanup, reduced motion, ink reveal timing, and responsive phone fitting.');
