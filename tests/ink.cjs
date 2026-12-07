const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
vm.runInThisContext(fs.readFileSync(__dirname+'/../christmas/print-color.js','utf8')+'\nglobalThis.PrintColor=PrintColor;');
vm.runInThisContext(fs.readFileSync(__dirname+'/../christmas/renderer.js','utf8')+'\nglobalThis.InkRenderer=InkRenderer;');
const gl=new Proxy({},{get:(_,k)=>k==='createTexture'?()=>({}):()=>{}});
const ctx={measureText(s){return {width:s.length*24,actualBoundingBoxLeft:0,actualBoundingBoxRight:s===' '?0:s.length*24-3}}};
function mock(footer){const r=Object.create(InkRenderer.prototype);Object.assign(r,{gl,footer,title:{textContent:'One Five Five Laguna Street San Francisco'}});r.motionTexture=r.makeMotionMap(ctx,48,48,24,24,38,1200,footer?110:310,1);return r;}
const footer=mock(true),headline=mock(false),tail=footer.motionData.slice(footer.motionWidth*footer.motionRows*4);
const chosen=new Set();let max=0;
for(let p=0;p<1200;p+=.11){footer.updateMotion(p);const active=Array.from(footer.motionLayout[0].values).flatMap((v,i)=>v>0?[i]:[]);max=Math.max(max,active.length);assert(active.length<=3);active.forEach(i=>chosen.add(i));for(const v of footer.motionLayout[0].values)assert(v>=0&&v<=1);}
assert(max===3);assert(chosen.size>25);assert.deepEqual(footer.motionData.slice(footer.motionWidth*footer.motionRows*4),tail);
headline.updateMotion(10000);const vals=headline.motionLayout[0].values;assert(Math.max(...vals)-Math.min(...vals)>.7);
// Hotspot pressure belongs to each glyph and outlives the pointer leaving it.
for(const isFooter of [false,true]){
 const r=mock(isFooter),line=r.motionLayout[0],last=line.letters.at(-1);
 r.originX=143;r.originY=81;
 const pointer={x:r.originX+line.centers[0],y:r.originY+line.centerY,radius:60,strength:1,dt:1/60,reduced:false};
 const colorRow=r.motionData.slice(r.motionWidth*r.motionRows*4);
 r.updateMotion(1,pointer);
 assert(line.pressure[0]>0&&line.pressure[0]<.3,'Ink rises gradually at the hovered letter');
 assert(line.pressure[1]>0&&line.pressure[1]<line.pressure[0],'Nearby glyphs receive different pressures');
 assert.equal(line.pressure[last],0,'Distant glyphs are untouched');assert(r.hotspotMoving);
 for(let frame=0;frame<90;frame++)r.updateMotion(1,pointer);
 assert.equal(line.pressure[0],1);
 const glyphPixels=new Set();
 for(let x=0;x<r.motionWidth;x++)if(line.first[x]===0&&line.second[x]===0)glyphPixels.add(r.motionData[x*4+1]);
 assert.deepEqual([...glyphPixels],[255],'Hotspot stays uniform across a glyph instead of cutting a wave through it');
 pointer.x=r.originX+line.centers[last];r.updateMotion(1,pointer);
 assert(line.pressure[0]>.95&&line.pressure[0]<1,'Ink lingers after moving to a distant letter');
 assert(line.pressure[last]>0&&line.pressure[last]<.3);assert(r.hotspotMoving);
 for(let frame=0;frame<420;frame++)r.updateMotion(1,pointer);
 assert.equal(line.pressure[0],0);assert.equal(line.pressure[last],1);assert(!r.hotspotMoving,'Settled letters release the RAF loop');
 pointer.strength=0;r.updateMotion(1,pointer);assert(line.pressure[last]>.95);assert(r.hotspotMoving);
 for(let frame=0;frame<420;frame++)r.updateMotion(1,pointer);
 assert(line.pressure.every(v=>v===0));assert(!r.hotspotMoving);
 pointer.reduced=true;pointer.strength=1;r.updateMotion(1,pointer);assert.equal(line.pressure[last],1);assert(!r.hotspotMoving);
 pointer.x=r.originX+line.centers[0];r.updateMotion(1,pointer);assert.equal(line.pressure[last],0);assert.equal(line.pressure[0],1);assert(!r.hotspotMoving);
 assert.deepEqual(r.motionData.slice(r.motionWidth*r.motionRows*4),colorRow,'Interaction preserves the print colour lookup');
}
// Verify exact document layer values and texture effects on both solids.
assert.deepEqual(PrintColor.color('#f0161d'),[212,7,0,237]);assert.deepEqual(PrintColor.color('#000000'),[64,82,84,25]);
function mix(base,gray){let index=0;for(let c=0;c<4;c++)index=index*2+(base[c]+PrintColor.gray[gray*4+c]>=255?1:0);return [...PrintColor.palette.slice(index*3,index*3+3)];}
const paper=PrintColor.color('#f0161d'),ink=PrintColor.color('#000000');assert.deepEqual(mix(paper,0),[237,28,36]);assert.deepEqual(mix(ink,0),[0,0,0]);assert.notDeepEqual(mix(ink,200),[0,0,0]);assert.deepEqual(mix(ink,255),[255,255,255]);
console.log(JSON.stringify({maxSimultaneousFooterLetters:max,distinctFooterLetters:chosen.size,headlineAmplitudeRange:[Math.min(...vals),Math.max(...vals)],paperWithDarkTexture:mix(paper,0),inkWithBrightTexture:mix(ink,200),lookupUnchanged:true}));
