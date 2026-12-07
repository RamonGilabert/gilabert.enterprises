/* Each letter has its own padded blur cache. Letter densities overlap before a
   final threshold, so there are no screen-space letter boundaries to cut ink. */
class InkRenderer {
  constructor(canvas,title,onFailure,footer=false){
    this.canvas=canvas;this.title=title;this.onFailure=onFailure;this.footer=footer;
    this.gl=canvas.getContext('webgl',{alpha:true,antialias:false,depth:false,stencil:false,premultipliedAlpha:true,preserveDrawingBuffer:false,powerPreference:'low-power'});
    if(!this.gl)throw new Error('WebGL unavailable');
    this.levels=[0,.6,1.2,2.2,3.8,6];this.hotspotMoving=false;
    this.init();
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();this.lost=true;onFailure();});
    canvas.addEventListener('webglcontextrestored',()=>{
      try{this.lost=false;this.key=null;this.init();this.resize(this.settings);this.canvas.hidden=false;window.dispatchEvent(new Event('ink-ready'));}
      catch(error){this.lost=true;onFailure();console.error('Ink restore:',error);}
    });
  }
  shader(type,source){
    const gl=this.gl,shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  program(fragment,vertex){
    const gl=this.gl,program=gl.createProgram();
    const vs=this.shader(gl.VERTEX_SHADER,vertex||'attribute vec2 position;varying vec2 uv;void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}');
    const fs=this.shader(gl.FRAGMENT_SHADER,fragment);
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    return program;
  }
  location(program,name){return this.gl.getUniformLocation(program,name);}
  use(program){
    const gl=this.gl;gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,this.screenBuffer);
    const position=gl.getAttribLocation(program,'position');gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
  }
  init(){
    const gl=this.gl;this.atlasTextures=[];this.fieldTexture=null;this.originalTexture=null;
    this.screenBuffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.screenBuffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    this.glyphBuffer=gl.createBuffer();this.framebuffer=gl.createFramebuffer();
    this.blurProgram=this.program(`precision highp float;
      varying vec2 uv;uniform sampler2D source;uniform vec2 stepSize;
      void main(){float value=0.;float total=0.;
        for(int i=-12;i<=12;i++){float x=float(i);float weight=exp(-x*x/32.);
          value+=texture2D(source,uv+stepSize*x).a*weight;total+=weight;}
        gl_FragColor=vec4(1.,1.,1.,value/total);}`);
    this.downsampleProgram=this.program(`precision highp float;
      varying vec2 uv;uniform sampler2D source;uniform vec2 halfTexel;
      void main(){float value=texture2D(source,uv+vec2(-halfTexel.x,-halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(halfTexel.x,-halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(-halfTexel.x,halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(halfTexel.x,halfTexel.y)).a;
        gl_FragColor=vec4(1.,1.,1.,value*.25);}`);
    this.glyphProgram=this.program(`precision highp float;
      varying vec2 uv,localGlyph;varying vec4 params;uniform sampler2D t0,t1,t2,t3,t4,t5;
      float sampleBlur(float r){
        if(r<.6)return mix(texture2D(t0,uv).a,texture2D(t1,uv).a,r/.6);
        if(r<1.2)return mix(texture2D(t1,uv).a,texture2D(t2,uv).a,(r-.6)/.6);
        if(r<2.2)return mix(texture2D(t2,uv).a,texture2D(t3,uv).a,r-1.2);
        if(r<3.8)return mix(texture2D(t3,uv).a,texture2D(t4,uv).a,(r-2.2)/1.6);
        return mix(texture2D(t4,uv).a,texture2D(t5,uv).a,clamp((r-3.8)/2.2,0.,1.));
      }
      float revealCoverage(vec2 point,float gain){
        if(gain<=0.)return 0.;
        float radius=gain*.85;
        float d=length((point-vec2(.45,.5))*vec2(.7,1.));
        float front=1.-smoothstep(radius-.02,radius+.02,d);
        return mix(front,1.,smoothstep(.85,1.,gain));
      }
      void main(){
        // A sharp ink front grows inside the letter; its geometry never moves.
        float coverage=revealCoverage(localGlyph,params.w);
        float density=sampleBlur(params.x)*coverage*.5/params.y;
        float spread=max(0.,(.5/(1.+params.x*.38)-params.y)*4.);
        float effect=smoothstep(0.,.25,params.x+spread);
        gl_FragColor=vec4(density,texture2D(t0,uv).a*coverage,density*params.z,density*effect);
      }`, 'attribute vec2 position;attribute vec2 atlasUV;attribute vec4 inkParams;attribute vec2 glyphUV;varying vec2 uv,localGlyph;varying vec4 params;void main(){uv=atlasUV;params=inkParams;localGlyph=glyphUV;gl_Position=vec4(position,0.,1.);}');
    const derivatives=gl.getExtension('OES_standard_derivatives');
    this.finalProgram=this.program(`${derivatives?'#extension GL_OES_standard_derivatives : enable\n':''}precision highp float;
      varying vec2 uv;uniform sampler2D fieldMap,originalMap;uniform vec3 ink;uniform float original,completed;
      void main(){
        float alpha;
        if(original>.5)alpha=texture2D(originalMap,uv).a;
        else{
          vec4 field=texture2D(fieldMap,uv);
          float feather=clamp(field.b/max(field.r,.0001),.003,.475);
          ${derivatives?'feather=max(feather,min(.475,fwidth(field.r)*.7));':''}
          float shaped=smoothstep(.5-feather,.5+feather,field.r);
          // Resting ink uses the full-resolution whole-line mask. During the
          // intro the raw field must remain gated by each letter's reveal gain.
          float raw=completed>.5?texture2D(originalMap,uv).a:field.g;
          alpha=mix(raw,shaped,clamp(field.a/max(field.r,.0001),0.,1.));
        }
        gl_FragColor=vec4(ink*alpha,alpha);
      }`);
    this.glyphAttributes=['position','atlasUV','inkParams','glyphUV'].map(name=>gl.getAttribLocation(this.glyphProgram,name));
    this.finalUniforms={field:this.location(this.finalProgram,'fieldMap'),originalMap:this.location(this.finalProgram,'originalMap'),ink:this.location(this.finalProgram,'ink'),original:this.location(this.finalProgram,'original'),completed:this.location(this.finalProgram,'completed')};
    this.glyphSamplers=this.levels.map((_,i)=>this.location(this.glyphProgram,'t'+i));
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
  }
  texture(width,height,source){
    const gl=this.gl,texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    if(source){gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);}
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    return texture;
  }
  packAtlas(tiles,scale,maxSize){
    const padding=Math.ceil(4*6*this.fontSize/48*scale+4);
    const items=tiles.map(tile=>({tile,width:Math.ceil(tile.width*scale)+padding*2,height:Math.ceil(tile.height*scale)+padding*2})).sort((a,b)=>b.height-a.height);
    const area=items.reduce((sum,item)=>sum+item.width*item.height,0),minimum=Math.max(...items.map(item=>item.width));
    const candidates=new Set([Math.min(maxSize,Math.ceil(Math.max(minimum,Math.sqrt(area))/64)*64),maxSize]);
    for(let width=128;width<=maxSize;width*=2)if(width>=minimum)candidates.add(width);
    let best;
    for(const width of candidates){
      if(width<minimum||width>maxSize)continue;
      let x=0,y=0,rowHeight=0;const placements=[];
      for(const item of items){if(x+item.width>width){x=0;y+=rowHeight;rowHeight=0;}placements.push({...item,x,y});x+=item.width;rowHeight=Math.max(rowHeight,item.height);}
      const height=y+rowHeight;
      if(height<=maxSize&&(!best||width*height<best.width*best.height))best={width,height,padding,placements};
    }
    return best;
  }
  resize(settings){
    this.settings=settings;if(this.lost||!settings)return;
    const gl=this.gl,rect=this.title.getBoundingClientRect(),style=getComputedStyle(this.title);
    const fontSize=parseFloat(style.fontSize),lineHeight=parseFloat(style.lineHeight),outerPad=fontSize*.5;
    const surfaceWidth=rect.width+outerPad*2,surfaceHeight=rect.height+outerPad*2;
    const dpr=Math.min(devicePixelRatio||1,2,Math.sqrt(2200000/(surfaceWidth*surfaceHeight)));
    const w=Math.max(1,Math.round(surfaceWidth*dpr)),h=Math.max(1,Math.round(surfaceHeight*dpr));
    this.originX=rect.left-outerPad;this.originY=rect.top-outerPad;
    const key=[w,h,fontSize,lineHeight,settings.tracking,rect.width,rect.height].join('/');
    if(this.key===key)return;this.key=key;
    this.fontSize=fontSize;this.surfaceWidth=surfaceWidth;this.surfaceHeight=surfaceHeight;
    this.width=w;this.height=h;this.canvas.width=w;this.canvas.height=h;
    const mask=document.createElement('canvas');mask.width=w;mask.height=h;const ctx=mask.getContext('2d');
    ctx.scale(dpr,dpr);ctx.fillStyle='#fff';ctx.textBaseline='alphabetic';
    const regular=`${this.footer?600:500} ${fontSize}px DaVinci`,italic=`italic 500 ${fontSize}px DaVinci`;
    ctx.font=regular;ctx.letterSpacing=`${settings.tracking*fontSize/48}px`;
    const metrics=ctx.measureText('Hg'),asc=metrics.fontBoundingBoxAscent||fontSize*.9,desc=metrics.fontBoundingBoxDescent||fontSize*.25;
    const base=(lineHeight-asc-desc)/2+asc,pad=outerPad+(this.footer?0:fontSize*.15);
    const lines=this.footer?[[{text:this.title.textContent,font:regular}]]:[
      [{text:'On the twelfth of',font:regular}],[{text:'December at half',font:regular}],
      [{text:'past six in the',font:regular}],[{text:'afternoon a new',font:regular}],
      [{text:'tradition',font:italic},{text:' begins.',font:regular}]
    ];
    const previous=this.glyphs||[],tiles=new Map();this.glyphs=[];
    lines.forEach((segments,line)=>{
      let segmentX=pad;const baseline=pad+base+line*lineHeight;
      for(const segment of segments){
        ctx.font=segment.font;ctx.fillText(segment.text,segmentX,baseline);
        Array.from(segment.text).forEach((char,index)=>{
          if(!/\S/.test(char))return;
          const metric=ctx.measureText(char),prefix=ctx.measureText(segment.text.slice(0,index+1)).width;
          const left=Number.isFinite(metric.actualBoundingBoxLeft)?metric.actualBoundingBoxLeft:0;
          const right=Number.isFinite(metric.actualBoundingBoxRight)?metric.actualBoundingBoxRight:metric.width;
          const ascent=Number.isFinite(metric.actualBoundingBoxAscent)?metric.actualBoundingBoxAscent:fontSize*.75;
          const descent=Number.isFinite(metric.actualBoundingBoxDescent)?metric.actualBoundingBoxDescent:fontSize*.2;
          const tileKey=segment.font+'\n'+char;
          if(!tiles.has(tileKey))tiles.set(tileKey,{char,font:segment.font,left,ascent,width:Math.max(.1,left+right),height:Math.max(.1,ascent+descent)});
          const tile=tiles.get(tileKey),x=segmentX+prefix-metric.width-left,y=baseline-ascent,indexInLayout=this.glyphs.length;
          const prior=previous[indexInLayout];
          this.glyphs.push({char,line,x,y,width:tile.width,height:tile.height,centerX:x+tile.width*.5,centerY:y+tile.height*.5,tile,seed:prior?.seed||[Math.random(),Math.random(),Math.random()],pressure:prior?.pressure||0,amount:0});
        });
        segmentX+=ctx.measureText(segment.text).width;
      }
    });
    if(this.footer&&!this.footerBlocks){
      this.footerBlocks=[{start:0,length:0,pulse:0},{start:0,length:0,pulse:0}];
      this.footerSeed=Math.random()*1000;
    }
    const maxSize=gl.getParameter(gl.MAX_TEXTURE_SIZE)||4096;let scale=dpr,packing;
    for(let attempt=0;attempt<20;attempt++){
      packing=this.packAtlas([...tiles.values()],scale,maxSize);
      if(packing&&packing.width*packing.height<=4000000)break;
      scale*=.8;
    }
    if(!packing)throw new Error('Unable to allocate letter atlas');
    this.atlasWidth=packing.width;this.atlasHeight=packing.height;this.atlasScale=scale;this.atlasPadding=packing.padding;
    const atlas=document.createElement('canvas');atlas.width=packing.width;atlas.height=packing.height;
    const atlasCtx=atlas.getContext('2d');atlasCtx.scale(scale,scale);atlasCtx.fillStyle='#fff';atlasCtx.textBaseline='alphabetic';atlasCtx.letterSpacing='0px';
    for(const item of packing.placements){
      const tile=item.tile;tile.atlasX=item.x+packing.padding;tile.atlasY=item.y+packing.padding;
      tile.pixelWidth=Math.ceil(tile.width*scale);tile.pixelHeight=Math.ceil(tile.height*scale);
      tile.slot={x:item.x,y:item.y,width:item.width,height:item.height};
      atlasCtx.font=tile.font;atlasCtx.fillText(tile.char,tile.atlasX/scale+tile.left,tile.atlasY/scale+tile.ascent);
    }
    this.atlasTextures.forEach(texture=>gl.deleteTexture(texture));
    if(this.fieldTexture)gl.deleteTexture(this.fieldTexture);if(this.originalTexture)gl.deleteTexture(this.originalTexture);
    gl.activeTexture(gl.TEXTURE0);gl.disable(gl.BLEND);
    this.originalTexture=this.texture(w,h,mask);this.fieldTexture=this.texture(w,h);
    this.atlasTextures=[this.texture(packing.width,packing.height,atlas)];
    this.buildBlurCache();
    this.glyphData=new Float32Array(this.glyphs.length*6*10);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.glyphBuffer);gl.bufferData(gl.ARRAY_BUFFER,this.glyphData.byteLength,gl.DYNAMIC_DRAW);
    this.title.classList.add('rendered');
  }
  buildBlurCache(){
    const gl=this.gl,w=this.atlasWidth,h=this.atlasHeight,maxSigma=6*this.fontSize/48*this.atlasScale;
    const sources=[{texture:this.atlasTextures[0],width:w,height:h}];
    gl.activeTexture(gl.TEXTURE0);gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);
    this.use(this.downsampleProgram);gl.uniform1i(this.location(this.downsampleProgram,'source'),0);
    const halfTexel=this.location(this.downsampleProgram,'halfTexel');
    while(maxSigma*Math.max(sources.at(-1).width/w,sources.at(-1).height/h)>4){
      const source=sources.at(-1),width=Math.max(1,Math.ceil(source.width/2)),height=Math.max(1,Math.ceil(source.height/2));
      if(width===source.width&&height===source.height)break;
      const texture=this.texture(width,height);gl.bindTexture(gl.TEXTURE_2D,source.texture);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);gl.viewport(0,0,width,height);
      gl.uniform2f(halfTexel,.5/source.width,.5/source.height);gl.drawArrays(gl.TRIANGLES,0,3);sources.push({texture,width,height});
    }
    this.use(this.blurProgram);gl.uniform1i(this.location(this.blurProgram,'source'),0);const step=this.location(this.blurProgram,'stepSize');
    for(const radius of this.levels.slice(1)){
      const sigma=radius*this.fontSize/48*this.atlasScale;
      const source=sources.find(item=>sigma*Math.max(item.width/w,item.height/h)<=4)||sources.at(-1);
      const {width,height}=source,temp=this.texture(width,height),target=this.texture(width,height);
      gl.viewport(0,0,width,height);gl.bindTexture(gl.TEXTURE_2D,source.texture);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,temp,0);
      gl.uniform2f(step,sigma/(4*w),0);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindTexture(gl.TEXTURE_2D,temp);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
      gl.uniform2f(step,0,sigma/(4*h));gl.drawArrays(gl.TRIANGLES,0,3);
      this.atlasTextures.push(target);gl.deleteTexture(temp);
    }
    sources.slice(1).forEach(source=>gl.deleteTexture(source.texture));gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
  updateMotion(phase,pointer,stagger=1){
    const dt=Math.max(0,Math.min(.05,pointer?.dt??1/60));this.hotspotMoving=false;
    if(this.footer){
      this.glyphs.forEach(glyph=>glyph.amount=0);
      for(let lane=0;lane<2;lane++){
        const time=phase/2.8+lane*.47,cycle=Math.floor(time),fraction=time-cycle;
        const hash=Math.sin((cycle+1)*127.1+lane*311.7+this.footerSeed)*43758.5453;
        const sizeHash=Math.sin((cycle+1)*83.7+lane*197.3+this.footerSeed)*19341.719;
        const length=Math.min(this.glyphs.length,5+Math.floor((sizeHash-Math.floor(sizeHash))*5));
        const start=Math.floor((hash-Math.floor(hash))*(this.glyphs.length-length+1));
        const pulse=fraction<=.1||fraction>=.82?0:Math.sin((fraction-.1)/.72*Math.PI)**2;
        const block=this.footerBlocks[lane];block.start=start;block.length=length;block.pulse=pulse;
        for(let i=0;i<length;i++){
          const strength=pulse*Math.sin((i+1)/(length+1)*Math.PI);
          this.glyphs[start+i].amount=Math.max(this.glyphs[start+i].amount,strength);
        }
      }
    }else for(const glyph of this.glyphs){
      const seed=glyph.seed,variation=Math.max(0,Math.min(1,stagger));
      const angle=phase*(1+variation*(.55+seed[0]*.9-1))+variation*(seed[1]*Math.PI*2+.6*Math.sin(phase*.19+seed[2]*Math.PI*2));
      // Every letter has a real resting interval. Variation changes phase and
      // frequency instead of averaging waves that rarely reach zero together.
      const wave=.5-.5*Math.cos(angle),pulse=Math.max(0,Math.min(1,(wave-.18)/.67));
      glyph.amount=pulse*pulse*(3-2*pulse);
    }
    for(const glyph of this.glyphs){
      const distance=pointer?Math.hypot(this.originX+glyph.centerX-pointer.x,this.originY+glyph.centerY-pointer.y):Infinity;
      const t=pointer?Math.min(1,distance/Math.max(1,pointer.radius)):1,target=(1-t*t*(3-2*t))*(pointer?.strength||0);
      const ease=pointer?.reduced?1:1-Math.exp(-dt*(target>glyph.pressure?14:2));glyph.pressure+=(target-glyph.pressure)*ease;
      if(Math.abs(target-glyph.pressure)<.001)glyph.pressure=target;else this.hotspotMoving=true;
    }
  }
  fillGlyphData(settings,phase,reveal=1){
    const data=this.glyphData,scale=this.atlasScale;let offset=0;
    for(const glyph of this.glyphs){
      const wave=glyph.amount;
      const delay=(this.footer ? .12 : glyph.line*.025)+glyph.seed[2]*.07;
      const progress=Math.max(0,Math.min(1,(reveal-delay)/(1-delay))),gain=progress*progress*(3-2*progress);
      const entering=Math.max(0,Math.min(1,(gain-.85)/.15)),bleedStart=entering*entering*(3-2*entering);
      const amount=(this.footer?wave*settings.depth:1-settings.depth+wave*settings.depth)*bleedStart;
      const pressure=glyph.pressure*bleedStart;
      const radius=Math.min(6,settings.blur*(this.footer?1.9:1)*amount+pressure*(this.footer?1.2:1.9));
      const spread=settings.merge*(this.footer?1.5:1)*amount+pressure*.38;
      const threshold=Math.max(.045,.5/(1+radius*.38)-spread*.25);
      const feather=Math.min(threshold*.95,.035+settings.softness*.22*amount)*.5/threshold;
      const upper=this.levels.find(level=>level>=radius)??6;
      const padPixels=Math.ceil(3*upper*this.fontSize/48*scale+2),pad=padPixels/scale,tile=glyph.tile;
      const left=glyph.x-pad,top=glyph.y-pad,right=glyph.x+tile.pixelWidth/scale+pad,bottom=glyph.y+tile.pixelHeight/scale+pad;
      const x0=left/this.surfaceWidth*2-1,x1=right/this.surfaceWidth*2-1,y0=1-top/this.surfaceHeight*2,y1=1-bottom/this.surfaceHeight*2;
      const u0=(tile.atlasX-padPixels)/this.atlasWidth,u1=(tile.atlasX+tile.pixelWidth+padPixels)/this.atlasWidth;
      const v0=1-(tile.atlasY-padPixels)/this.atlasHeight,v1=1-(tile.atlasY+tile.pixelHeight+padPixels)/this.atlasHeight;
      const localX0=-padPixels/tile.pixelWidth,localX1=1+padPixels/tile.pixelWidth;
      const localY0=-padPixels/tile.pixelHeight,localY1=1+padPixels/tile.pixelHeight;
      glyph.radius=radius;glyph.padPixels=padPixels;glyph.gain=gain;
      const quad=glyph.quad||(glyph.quad={});quad.left=left;quad.top=top;quad.right=right;quad.bottom=bottom;
      for(let vertex=0;vertex<6;vertex++){
        const rightSide=vertex===2||vertex===3||vertex===5,bottomSide=vertex===1||vertex===4||vertex===5;
        data[offset++]=rightSide?x1:x0;data[offset++]=bottomSide?y1:y0;
        data[offset++]=rightSide?u1:u0;data[offset++]=bottomSide?v1:v0;
        data[offset++]=radius;data[offset++]=threshold;data[offset++]=feather;data[offset++]=gain;
        data[offset++]=rightSide?localX1:localX0;data[offset++]=bottomSide?localY1:localY0;
      }
    }
  }
  draw(settings,phase,original,pointer,reveal=1){
    if(this.lost||!this.atlasTextures.length)return;
    this.updateMotion(phase,pointer,settings.stagger);const gl=this.gl;
    if(!original){
      this.fillGlyphData(settings,phase,reveal);
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.fieldTexture,0);
      gl.viewport(0,0,this.width,this.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.glyphProgram);gl.bindBuffer(gl.ARRAY_BUFFER,this.glyphBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,this.glyphData);
      const [position,atlasUV,inkParams,glyphUV]=this.glyphAttributes;
      gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,40,0);
      gl.enableVertexAttribArray(atlasUV);gl.vertexAttribPointer(atlasUV,2,gl.FLOAT,false,40,8);
      gl.enableVertexAttribArray(inkParams);gl.vertexAttribPointer(inkParams,4,gl.FLOAT,false,40,16);
      gl.enableVertexAttribArray(glyphUV);gl.vertexAttribPointer(glyphUV,2,gl.FLOAT,false,40,32);
      this.atlasTextures.forEach((texture,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);gl.uniform1i(this.glyphSamplers[i],i);});
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE);gl.drawArrays(gl.TRIANGLES,0,this.glyphs.length*6);gl.disable(gl.BLEND);
      // Other attribute arrays must not reference the small full-screen buffer.
      gl.disableVertexAttribArray(atlasUV);gl.disableVertexAttribArray(inkParams);gl.disableVertexAttribArray(glyphUV);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,this.width,this.height);this.use(this.finalProgram);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.fieldTexture);gl.uniform1i(this.finalUniforms.field,0);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.originalTexture);gl.uniform1i(this.finalUniforms.originalMap,1);
    const ink=settings.ink.match(/[a-f\d]{2}/gi).map(value=>parseInt(value,16)/255);gl.uniform3fv(this.finalUniforms.ink,ink);
    gl.uniform1f(this.finalUniforms.original,original?1:0);gl.uniform1f(this.finalUniforms.completed,reveal>=1?1:0);gl.drawArrays(gl.TRIANGLES,0,3);
  }
}
