const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/../christmas/renderer.js','utf8');
const close=(a,b,message)=>assert(Math.abs(a-b)<1e-5,message||`${a} != ${b}`);
// Stateful GL double checks ordering, feedback and buffers, not GLSL pixels.
function mockGL(){
 const calls=[],state={unit:0,textures:new Map(),enabled:new Set(),attributes:new Map(),blend:false},constants=new Map();let serial=1;
 const methods={
  createShader:()=>({id:serial++}),createProgram:()=>({id:serial++,shaders:[],uniforms:new Map()}),createBuffer:()=>({id:serial++}),createFramebuffer:()=>({id:serial++}),createTexture:()=>({id:serial++}),
  shaderSource:(s,text)=>s.source=text,attachShader:(p,s)=>p.shaders.push(s),getShaderParameter:()=>true,getProgramParameter:()=>true,
  getUniformLocation:(p,name)=>({p,name}),getAttribLocation:(p,name)=>({position:0,atlasUV:1,inkParams:2})[name],
  getExtension:()=>({}),getParameter:()=>4096,useProgram:p=>state.program=p,
  bindBuffer:(target,b)=>state.buffer=b,bufferData:(target,data)=>state.buffer.bytes=typeof data==='number'?data:data.byteLength,
  bufferSubData:(target,offset,data)=>{assert(offset+data.byteLength<=state.buffer.bytes);state.buffer.data=data.slice();},
  enableVertexAttribArray:i=>state.enabled.add(i),disableVertexAttribArray:i=>state.enabled.delete(i),
  vertexAttribPointer:(i,size,type,normalized,stride,offset)=>state.attributes.set(i,{buffer:state.buffer,size,stride,offset}),
  activeTexture:unit=>state.unit=unit-gl.TEXTURE0,bindTexture:(target,texture)=>state.textures.set(state.unit,texture),
  texImage2D:(...args)=>{const t=state.textures.get(state.unit),image=args[5];t.width=args.length===6?image.width:args[3];t.height=args.length===6?image.height:args[4];assert(t.width>0&&t.height>0);},
  bindFramebuffer:(target,fb)=>state.fb=fb,framebufferTexture2D:(target,attachment,kind,texture)=>state.fb.texture=texture,
  enable:flag=>{if(flag===gl.BLEND)state.blend=true;},disable:flag=>{if(flag===gl.BLEND)state.blend=false;},
  blendFunc:(a,b)=>state.blendFunc=[a,b],clear:()=>calls.push({type:'clear',fb:state.fb}),
  drawArrays:(mode,first,count)=>{
   for(const i of state.enabled){const a=state.attributes.get(i);assert(a,`Attribute ${i} has a buffer`);assert(a.offset+(first+count-1)*(a.stride||a.size*4)+a.size*4<=a.buffer.bytes,'No stale attribute reads outside fullscreen buffer');}
   const samplers=state.program.shaders.flatMap(s=>[...s.source.matchAll(/uniform sampler2D ([^;]+);/g)].flatMap(m=>m[1].split(',')));
   for(const name of samplers){const unit=state.program.uniforms.get(name)||0,t=state.textures.get(unit);assert(t,`Sampler ${name} is bound`);assert(!state.fb||t!==state.fb.texture,`Sampler ${name} must not read its framebuffer attachment`);}
   calls.push({type:'draw',program:state.program,fb:state.fb,attachment:state.fb?.texture,blend:state.blend,blendFunc:state.blendFunc?.slice(),count});
  }
 };
 for(const name of ['uniform1i','uniform1f','uniform2f','uniform2fv','uniform3fv'])methods[name]=(location,...values)=>location.p.uniforms.set(location.name,values.length===1?values[0]:values);
 const gl=new Proxy({calls,state},{get(target,key){if(key in target)return target[key];if(key in methods)return methods[key];if(/^[A-Z0-9_]+$/.test(key)){if(!constants.has(key))constants.set(key,key==='TEXTURE0'?1000:key==='TEXTURE1'?1001:serial++);return constants.get(key);}return ()=>{};}});return gl;
}
function textContext(){
 return {font:'500 48px DaVinci',letterSpacing:'0px',scale(){},fillText(){},measureText(text){
  const font=parseFloat(this.font.match(/([\d.]+)px/)[1]),scale=font/48,advance=c=>c===' '?12:/[iljt]/.test(c)?14:c==='O'?31:24;
  const width=[...text].reduce((sum,c)=>sum+advance(c)*scale,0),italic=this.font.startsWith('italic'),left=(text==='j'?-2:text==='f'?5:italic?3:0)*scale;
  return {width,actualBoundingBoxLeft:left,actualBoundingBoxRight:width+(italic?7:-2)*scale,actualBoundingBoxAscent:35*scale,actualBoundingBoxDescent:/[gjpqy]/.test(text)?11*scale:1*scale,fontBoundingBoxAscent:39*scale,fontBoundingBoxDescent:12*scale};
 }};
}
let randomSeed=123456;const math=Object.create(Math);math.random=()=>((randomSeed=(Math.imul(randomSeed,1664525)+1013904223)>>>0)/4294967296);
const context=vm.createContext({Math:math,Float32Array,devicePixelRatio:3,getComputedStyle:t=>t.computed,document:{createElement:()=>({getContext:()=>textContext()})},window:{dispatchEvent(){}},Event:class{},console});
vm.runInContext(source+'\nglobalThis.InkRenderer=InkRenderer;',context);
const settings={blur:1.45,merge:.28,softness:.18,speed:8,depth:1,stagger:.5,tracking:0,ink:'#000000',paper:'#cd2c20'};
function make(footer=false,fontSize=48){
 const gl=mockGL(),canvas={getContext:()=>gl,addEventListener(){}},lineHeight=fontSize*1.02;
 const title={textContent:'One Five Five Laguna Street San Francisco jfg',computed:{fontSize:`${fontSize}px`,lineHeight:`${lineHeight}px`},classList:{add(){}},getBoundingClientRect:()=>({left:143,top:81,width:footer?fontSize*23:fontSize*9,height:footer?lineHeight:lineHeight*5})};
 const r=new context.InkRenderer(canvas,title,()=>{},footer);r.resize(settings);return r;
}
function checkGeometry(r){
 for(const glyph of r.glyphs){glyph.pressure=1;glyph.amount=1;}r.fillGlyphData({...settings,blur:6,depth:1,stagger:1},1);
 const tiles=[...new Set(r.glyphs.map(g=>g.tile))];
 for(const [i,tile] of tiles.entries()){
  const slot=tile.slot;assert(slot.x>=0&&slot.y>=0&&slot.x+slot.width<=r.atlasWidth&&slot.y+slot.height<=r.atlasHeight,'Atlas slot is in bounds');
  assert(tile.atlasX>slot.x&&tile.atlasY>slot.y,'Ink has transparent atlas padding');
  for(const other of tiles.slice(i+1)){const b=other.slot;assert(slot.x+slot.width<=b.x||b.x+b.width<=slot.x||slot.y+slot.height<=b.y||b.y+b.height<=slot.y,'Distinct atlas tiles never overlap');}
 }
 for(const [i,glyph] of r.glyphs.entries()){
  const {tile,quad}=glyph,slot=tile.slot,pad=glyph.padPixels;
  assert(quad.left<glyph.x&&quad.top<glyph.y&&quad.right>glyph.x+glyph.width&&quad.bottom>glyph.y+glyph.height,'Every ink edge and descender has a padded drawing halo');
  assert(pad<r.atlasPadding,'Rendered halo stops inside its isolated atlas slot');
  assert(tile.atlasX-pad>=slot.x&&tile.atlasY-pad>=slot.y&&tile.atlasX+tile.pixelWidth+pad<=slot.x+slot.width&&tile.atlasY+tile.pixelHeight+pad<=slot.y+slot.height,'Sampling stays inside the glyph slot including overhangs');
  const rows=[];
  for(let vertex=0;vertex<6;vertex++){
   const offset=(i*6+vertex)*8,data=r.glyphData,u=data[offset+2],v=data[offset+3];assert(u>=0&&u<=1&&v>=0&&v<=1);close(data[offset+4],glyph.radius);rows.push([...data.slice(offset+4,offset+8)]);
  }
  assert(rows.every(row=>row.every((value,j)=>value===rows[0][j])),'One bleed pressure across all vertices of a glyph');
  const next=r.glyphs[i+1];
  if(next&&next.line===glyph.line){const middle=(glyph.x+glyph.width+next.x)/2;assert(quad.right>middle&&next.quad.left<middle,'Adjacent halos overlap across the old ownership boundary');assert(Math.min(quad.bottom,next.quad.bottom)>Math.max(quad.top,next.quad.top),'Adjacent halos also share vertical space');}
 }
}
const headline=make(),footer=make(true),large=make(false,176);
for(const r of [headline,footer,large]){
 assert.equal(r.atlasTextures.length,6);assert(r.width*r.height<2210000,'Canvas stays within pixel budget');checkGeometry(r);r.gl.calls.length=0;r.draw(settings,1,false);
 const draws=r.gl.calls.filter(c=>c.type==='draw');assert.equal(draws.length,2,'Each frame batches all letters then thresholds once');
 assert.equal(draws[0].program,r.glyphProgram);assert.equal(draws[0].attachment,r.fieldTexture);assert(draws[0].blend);assert.deepEqual(draws[0].blendFunc,[r.gl.ONE,r.gl.ONE]);assert.equal(draws[0].count,r.glyphs.length*6);
 assert.equal(draws[1].program,r.finalProgram);assert.equal(draws[1].fb,null);assert(!draws[1].blend);assert.equal(draws[1].count,3);
 assert.equal(r.gl.state.attributes.get(2).size,4);assert.equal(r.gl.state.attributes.get(2).stride,32,'Ink parameters share the compact vertex buffer without overrunning it');
 r.gl.calls.length=0;r.draw(settings,1,true);assert.equal(r.gl.calls.filter(c=>c.type==='draw').length,1,'Original uses the whole-line raster');assert.equal(r.finalProgram.uniforms.get('original'),1);
}
assert(footer.glyphs.some(g=>g.tile.left<0)&&footer.glyphs.some(g=>g.tile.left>0),'Coverage includes negative and positive side bearings');
assert(headline.glyphs.some(g=>g.tile.font.startsWith('italic')&&g.tile.width>24),'Coverage includes italic right overhang');
assert(footer.glyphs.find(g=>g.char==='g').height>footer.glyphs.find(g=>g.char==='e').height,'Coverage includes descenders');
const finalSource=headline.finalProgram.shaders.map(s=>s.source).join('\n');
assert(/clamp\(field\.b\/max\(field\.r,\.0001\),\.003,\.475\)/.test(finalSource),'Feather remains inside the half-density threshold');
assert(/float raw=completed>\.5\?texture2D\(originalMap,uv\)\.a:field\.g;/.test(finalSource),'Completed resting type uses the original full-resolution raster; introduction keeps the gain-masked field');
assert(/alpha=mix\(raw,shaped,/.test(finalSource),'The unmodified original coverage reaches the output when effect weight is zero');
const smoothstep=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
assert.equal(smoothstep(.5-.475,.5+.475,1),1,'Saturated interiors stay opaque');assert(smoothstep(.5-.01,.5+.01,.31+.31)>.99,'Overlapping subthreshold halos can merge into ink');
assert(!/PrintColor|grainMap|hardMix|motionMap/.test(source),'No image or print-colour shader path remains');
const chosen=new Set(),blockLengths=new Set();let max=0;
for(let phase=0;phase<1200;phase+=.11){
 footer.updateMotion(phase);const active=footer.glyphs.flatMap((g,i)=>g.amount>0?[i]:[]),expected=new Set();
 assert.equal(footer.footerBlocks.length,2);
 for(const block of footer.footerBlocks){
  assert(Number.isInteger(block.start)&&block.start>=0);assert(block.length>=5&&block.length<=9);assert(block.start+block.length<=footer.glyphs.length);assert(block.pulse>=0&&block.pulse<=1);
  blockLengths.add(block.length);if(block.pulse>0)for(let i=block.start;i<block.start+block.length;i++)expected.add(i);
 }
 assert.deepEqual([...active],[...expected].sort((a,b)=>a-b),'Footer motion follows contiguous letter blocks with no isolated ownership cells');
 max=Math.max(max,active.length);assert(active.length<=18);if(active.length)assert(active.length>=5);active.forEach(i=>chosen.add(i));for(const g of footer.glyphs)assert(g.amount>=0&&g.amount<=1);
}
assert(max>9);assert(chosen.size>25);assert(blockLengths.size>1,'Block lengths vary over the animation');
headline.updateMotion(10000);const amounts=headline.glyphs.map(g=>g.amount);assert(Math.max(...amounts)-Math.min(...amounts)>.7);
// Every headline letter must actually return to an unmodified shape, including
// at intermediate variation values where averaging two waves prevented rest.
for(const stagger of [0,.5,1]){
 const r=make(),rests=r.glyphs.map(()=>0),peaks=r.glyphs.map(()=>0);let mixed=false;
 for(let phase=0;phase<40;phase+=.05){
  r.updateMotion(phase,undefined,stagger);r.fillGlyphData({...settings,stagger},phase,1);
  let active=0,resting=0;
  for(const [i,g] of r.glyphs.entries()){
   peaks[i]=Math.max(peaks[i],g.amount);
   if(g.amount===0){
    rests[i]++;resting++;assert.equal(g.radius,0,'A resting letter has exactly zero blur');
    for(let vertex=0;vertex<6;vertex++){const offset=(i*6+vertex)*8;assert.equal(r.glyphData[offset+4],0);assert.equal(r.glyphData[offset+5],.5,'A resting letter has no ink spread');assert.equal(r.glyphData[offset+7],1);}
   }else active++;
  }
  if(active&&resting)mixed=true;
 }
 assert(rests.every(count=>count>5),'Every letter rests across multiple frames');assert(peaks.every(value=>value>.98),'Every letter still reaches its bleeding phase');
 if(stagger>0)assert(mixed,'Independent letters can bleed while their neighbours are fully sharp');
}
// Reveal progresses independently per glyph while retaining the batched path.
for(const r of [make(),make(true)]){
 r.draw(settings,1,false);const baseline=r.glyphData.slice();
 r.draw(settings,1,false,undefined,1);assert.deepEqual(r.glyphData,baseline,'Explicit completed reveal matches the existing default appearance');
 let previous=r.glyphs.map(()=>0),sawStagger=false,sawPartial=false;
 for(const progress of [0,.1,.25,.5,.75,.9,.999999,1]){
  r.draw(settings,1,false,undefined,progress);
  assert.equal(r.finalProgram.uniforms.get('completed'),progress===1?1:0,'Original coverage cannot bypass the ink appearance before completion');
  const gains=r.glyphs.map(g=>g.gain);
  for(let i=0;i<gains.length;i++){
   const gain=gains[i];assert(Number.isFinite(gain)&&gain>=0&&gain<=1);assert(gain>=previous[i],'Letters gain ink monotonically during reveal');
   if(progress===0)assert.equal(gain,0,'Ink is absent before reveal');if(progress===1)assert.equal(gain,1,'Reveal finishes at full coverage');
   for(let vertex=0;vertex<6;vertex++)close(r.glyphData[(i*6+vertex)*8+7],gain,'One reveal progress across every vertex of a glyph');
   if(gain>0&&gain<1)sawPartial=true;
  }
  if(Math.max(...gains)-Math.min(...gains)>.01)sawStagger=true;previous=gains;
 }
 assert(sawPartial,'Appearance grows continuously instead of switching on');assert(sawStagger,'Ink appears with letter variation');assert.deepEqual(r.glyphData,baseline,'The reveal leaves no residual effect once complete');
}
for(const r of [make(),make(true)]){
 const first=r.glyphs[0],near=r.glyphs[1],last=r.glyphs.at(-1),pointer={x:r.originX+first.centerX,y:r.originY+first.centerY,radius:60,strength:1,dt:1/60,reduced:false};
 r.updateMotion(1,pointer);assert(first.pressure>0&&first.pressure<.3);assert(near.pressure>0&&near.pressure<first.pressure);assert.equal(last.pressure,0);assert(r.hotspotMoving);
 for(let frame=0;frame<90;frame++)r.updateMotion(1,pointer);assert.equal(first.pressure,1);
 pointer.x=r.originX+last.centerX;pointer.y=r.originY+last.centerY;r.updateMotion(1,pointer);assert(first.pressure>.95&&first.pressure<1,'Old letters release slowly');assert(last.pressure>0&&last.pressure<.3);assert(r.hotspotMoving);
 for(let frame=0;frame<420;frame++)r.updateMotion(1,pointer);assert.equal(first.pressure,0);assert.equal(last.pressure,1);assert(!r.hotspotMoving);
 pointer.strength=0;r.updateMotion(1,pointer);assert(last.pressure>.95);assert(r.hotspotMoving);for(let frame=0;frame<420;frame++)r.updateMotion(1,pointer);assert(r.glyphs.every(g=>g.pressure===0));assert(!r.hotspotMoving);
 pointer.reduced=true;pointer.strength=1;r.updateMotion(1,pointer);assert.equal(last.pressure,1);assert(!r.hotspotMoving);pointer.x=r.originX+first.centerX;pointer.y=r.originY+first.centerY;r.updateMotion(1,pointer);assert.equal(last.pressure,0);assert.equal(first.pressure,1);assert(!r.hotspotMoving);
}
// Appearance advances the contour through the actual glyph mask, without a
// geometric reveal window or multiplication by a uniform opacity gain.
const glyphSource=headline.glyphProgram.shaders.map(s=>s.source).join('\n');
assert(!/glyphUV|localGlyph|revealCoverage/.test(source),'No spatial wipe coordinates or geometric reveal mask remain');
assert(!/\*\s*params\.w|params\.w\s*\*/.test(glyphSource),'Appearance never multiplies glyph opacity by its progress');
assert(/if\(params\.w<=0\.\)\{gl_FragColor=vec4\(0\.\);return;\}/.test(glyphSource.replace(/\s+/g,'')),'Zero appearance emits no ink');
let sawGrowingStroke=false;
for(const r of [make(),make(true,16)]){
 for(const g of r.glyphs){g.amount=0;g.pressure=0;g.seed=[0,0,0];}
 r.fillGlyphData(settings,0,1);const complete=r.glyphData.slice();
 let previousThreshold=Infinity,previousWidth=0,fixedRadius;
 for(let frame=0;frame<=100;frame++){
  r.fillGlyphData(settings,0,frame/100);const d=r.glyphData,g=r.glyphs[0],threshold=d[5],feather=d[6];
  assert(threshold<=previousThreshold+1e-6,'The ink contour advances continuously toward the completed stroke');previousThreshold=threshold;
  if(frame===0){assert.equal(g.gain,0);assert(threshold>1,'Initial threshold excludes even fully opaque mask samples');fixedRadius=g.radius;}
  if(g.gain<=.72){
   close(g.radius,fixedRadius,'The growing contour uses a fixed blur mask before its final handoff');assert(feather<=.01,'The visible contour has a narrow antialiased edge');
   // A synthetic stroke profile tests thickness, using the renderer’s actual
   // threshold/feather rather than a second implementation of reveal timing.
   const coverage=Array.from({length:201},(_,i)=>{const x=(i-100)/35,mask=Math.exp(-x*x/2);return smoothstep(.5-feather,.5+feather,mask*.5/threshold);});
   const width=coverage.filter(value=>value>=.5).length;assert(width>=previousWidth,'The stroke thickens instead of appearing through a moving window');
   if(width>previousWidth&&previousWidth>0)sawGrowingStroke=true;previousWidth=width;
   if(threshold<.95)assert(coverage[100]>.99,'The filled stroke core is opaque');assert(coverage[0]<.01,'The exterior remains clear');
  }
 }
 assert.deepEqual(r.glyphData,complete,'The completed appearance exactly matches the ordinary sharp state');
}
assert(sawGrowingStroke,'Multiple intermediate stroke widths exist during appearance');
// Mobile attenuation applies to both natural bleed and pointer ink, with no
// dependency on whether a letter is currently in an automatic pulse.
for(const r of [make(),make(true,16)])for(const [automatic,pointer] of [[.6,0],[0,.4],[.6,.4]]){
 for(const g of r.glyphs){g.amount=automatic;g.pressure=pointer;}
 const tuned={...settings,blur:.7,merge:.12};
 r.fillGlyphData(tuned,0,1);const desktop=r.glyphData.slice();
 r.fillGlyphData({...tuned,bleedScale:1},0,1);assert.deepEqual(r.glyphData,desktop,'Omitting the scale preserves full desktop bleed');
 r.fillGlyphData({...tuned,bleedScale:.72},0,1);const mobile=r.glyphData;
 const spread=data=>(.5/(1+data[4]*.38)-data[5])*4;
 close(mobile[4],desktop[4]*.72,'Mobile reduces blur for autonomous and pointer ink');close(spread(mobile),spread(desktop)*.72,'Mobile also reduces ink spread');
 assert(mobile[5]>desktop[5],'Reduced bleed leaves more open letter detail');
}
console.log(JSON.stringify({paddedGlyphs:headline.glyphs.length+footer.glyphs.length+large.glyphs.length,largeAtlas:[large.atlasWidth,large.atlasHeight],drawsPerFrame:2,additiveOverlap:true,framebufferFeedback:false,maxSimultaneousFooterLetters:max,distinctFooterLetters:chosen.size,hotspotRelease:true,contourGrowth:true,mobileBleedScale:.72}));
