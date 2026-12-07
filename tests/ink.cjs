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
// Verify exact document layer values and texture effects on both solids.
assert.deepEqual(PrintColor.color('#f0161d'),[212,7,0,237]);assert.deepEqual(PrintColor.color('#000000'),[64,82,84,25]);
function mix(base,gray){let index=0;for(let c=0;c<4;c++)index=index*2+(base[c]+PrintColor.gray[gray*4+c]>=255?1:0);return [...PrintColor.palette.slice(index*3,index*3+3)];}
const paper=PrintColor.color('#f0161d'),ink=PrintColor.color('#000000');assert.deepEqual(mix(paper,0),[237,28,36]);assert.deepEqual(mix(ink,0),[0,0,0]);assert.notDeepEqual(mix(ink,200),[0,0,0]);assert.deepEqual(mix(ink,255),[255,255,255]);
console.log(JSON.stringify({maxSimultaneousFooterLetters:max,distinctFooterLetters:chosen.size,headlineAmplitudeRange:[Math.min(...vals),Math.max(...vals)],paperWithDarkTexture:mix(paper,0),inkWithBrightTexture:mix(ink,200),lookupUnchanged:true}));
