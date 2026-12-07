/* Cached blur pyramid: expensive convolutions run only when the type size or
   tracking changes. Animation is a single full-screen triangle and 2–3 samples. */
class InkRenderer {
  constructor(canvas, title, onFailure, footer=false) {
    this.footer=footer; this.canvas = canvas; this.title = title; this.onFailure = onFailure;
    this.gl = canvas.getContext('webgl', { alpha:true, antialias:false,
      depth:false, stencil:false, premultipliedAlpha:true, preserveDrawingBuffer:false,
      powerPreference:'low-power' });
    if (!this.gl) throw new Error('WebGL unavailable');
    this.levels = [0, .6, 1.2, 2.2, 3.8, 6]; this.textures = [];
    this.init();
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost=true; onFailure(); });
    canvas.addEventListener('webglcontextrestored', () => { this.lost=false; this.key=null; this.init(); this.resize(this.settings); this.canvas.hidden=false; window.dispatchEvent(new Event('ink-ready')); });
  }
  shader(type, source) {
    const gl=this.gl, shader=gl.createShader(type);
    gl.shaderSource(shader,source); gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }
  program(fragment) {
    const gl=this.gl, p=gl.createProgram();
    const vs=this.shader(gl.VERTEX_SHADER, 'attribute vec2 position; varying vec2 uv; void main(){uv=position*.5+.5;gl_Position=vec4(position,0.,1.);}');
    const fs=this.shader(gl.FRAGMENT_SHADER,fragment);
    gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
    gl.deleteShader(vs);gl.deleteShader(fs);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  use(p){const gl=this.gl;gl.useProgram(p);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);const a=gl.getAttribLocation(p,'position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);}
  init(){
    const gl=this.gl;
    this.buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    this.blurProgram=this.program(`precision highp float;
      varying vec2 uv; uniform sampler2D source; uniform vec2 stepSize;
      void main(){float value=0.;float total=0.;
        for(int i=-12;i<=12;i++){float x=float(i);float weight=exp(-x*x/32.);
          value+=texture2D(source,uv+stepSize*x).a*weight;total+=weight;}
        gl_FragColor=vec4(1.,1.,1.,value/total);}`);
    this.downsampleProgram=this.program(`precision highp float;
      varying vec2 uv; uniform sampler2D source; uniform vec2 halfTexel;
      void main(){float value=texture2D(source,uv+vec2(-halfTexel.x,-halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(halfTexel.x,-halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(-halfTexel.x,halfTexel.y)).a;
        value+=texture2D(source,uv+vec2(halfTexel.x,halfTexel.y)).a;
        gl_FragColor=vec4(1.,1.,1.,value*.25);}`);
    const derivatives=gl.getExtension('OES_standard_derivatives');
    this.drawProgram=this.program(`${derivatives?'#extension GL_OES_standard_derivatives : enable\n':''}precision highp float;
      varying vec2 uv;
      uniform sampler2D t0,t1,t2,t3,t4,t5,motionMap,grainMap;
      uniform float phase,blur,spread,softness,depth,delay,original;
      uniform float motionRows,motionTop,motionHeight,motionWidth;uniform vec4 paperCMYK,inkCMYK;
      uniform vec2 logicalSize;uniform vec3 ink,paper;uniform float hardMix;uniform vec4 posterRect;
      float sampleBlur(vec2 p,float r){
        if(r<.6)return mix(texture2D(t0,p).a,texture2D(t1,p).a,r/.6);
        if(r<1.2)return mix(texture2D(t1,p).a,texture2D(t2,p).a,(r-.6)/.6);
        if(r<2.2)return mix(texture2D(t2,p).a,texture2D(t3,p).a,(r-1.2));
        if(r<3.8)return mix(texture2D(t3,p).a,texture2D(t4,p).a,(r-2.2)/1.6);
        return mix(texture2D(t4,p).a,texture2D(t5,p).a,clamp((r-3.8)/2.2,0.,1.));
      }
      void main(){
        // The map stores current amplitudes, not frequencies or phase offsets.
        // Mixing neighboring amplitudes can never accumulate spatial phase waves.
        float line=(1.-uv.y-motionTop)/motionHeight;
        float fraction=fract(line);
        // Keep the body of a line constant, but blend overlapping halos at the
        // line boundary. A hard row switch would cut a descending blur in half.
        float row=floor(line)+.5+.5*smoothstep(.84,1.,fraction)-.5*(1.-smoothstep(0.,.16,fraction));
        row=clamp(row,.5,motionRows-.5);
        vec2 motion=texture2D(motionMap,vec2(uv.x,row/(motionRows+1.))).rg;
        float localWave=motion.r;
        float wave=${this.footer?'localWave':'mix(.5-.5*cos(phase),localWave,delay)'};
        float amount=${this.footer?'wave*depth':'mix(1.,wave,depth)'}*(1.-original);
        vec2 point=uv;
        // A single pressure per glyph: the cursor never slices through a letter.
        float hot=motion.g*(1.-original);
        float r=min(6.,blur*amount+hot*${this.footer?'1.2':'1.9'});
        float inkSpread=spread*amount+hot*.38;
        float field=sampleBlur(point,r);
        // Lowering the isocontour expands the ink and bridges adjacent glyphs.
        float threshold=max(.045,.5/(1.+r*.38)-inkSpread*.25);
        float feather=min(threshold*.95,.035+softness*.22*amount);
        ${derivatives?'feather=max(feather,min(threshold*.95,fwidth(field)*.7));':''}
        float shaped=smoothstep(threshold-feather,threshold+feather,field);
        float raw=texture2D(t0,uv).a;
        float alpha=mix(raw,shaped,smoothstep(0.,.25,r+inkSpread));
        if(hardMix>.5){
          vec2 p=vec2(posterRect.x+uv.x*posterRect.z,1.-posterRect.y-(1.-uv.y)*posterRect.w);
          float gray=texture2D(grainMap,p).r;
          float tableY=(motionRows+.5)/(motionRows+1.);
          vec4 grain=texture2D(motionMap,vec2((gray*255.+.5)/motionWidth,tableY));
          // Photoshop Hard Mix in the reference document's inverted CMYK.
          vec4 base=mix(paperCMYK,inkCMYK,alpha);
          vec4 mixed=step(vec4(1.),base+grain);
          float index=dot(mixed,vec4(8.,4.,2.,1.));
          vec3 result=texture2D(motionMap,vec2((256.+index+.5)/motionWidth,tableY)).rgb;
          // Keep texture inside the original ink coverage, including its soft bleed.
          gl_FragColor=vec4(result*alpha,alpha);
        }else gl_FragColor=vec4(ink*alpha,alpha);
      }`);
    this.uniforms={}; for(const name of ['phase','blur','spread','softness','depth','delay','original','motionRows','motionTop','motionHeight','motionWidth','paperCMYK','inkCMYK','logicalSize','ink','paper','hardMix','posterRect'])this.uniforms[name]=gl.getUniformLocation(this.drawProgram,name);
    this.framebuffer=gl.createFramebuffer();
    gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
  }
  texture(width,height,source){
    const gl=this.gl,t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    if(source){gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);}
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    return t;
  }
  resize(settings){
    this.settings=settings;if(this.lost)return;
    const gl=this.gl, rect=this.title.getBoundingClientRect();
    const style=getComputedStyle(this.title),fontSize=parseFloat(style.fontSize),lineHeight=parseFloat(style.lineHeight);
    // Bound GPU work independently of display DPR; retain full resolution on phones.
    const outerPad=fontSize*.5, surfaceWidth=rect.width+outerPad*2, surfaceHeight=rect.height+outerPad*2;
    const dpr=Math.min(devicePixelRatio||1,2,Math.sqrt(2200000/(surfaceWidth*surfaceHeight)));
    const w=Math.max(1,Math.round(surfaceWidth*dpr)),h=Math.max(1,Math.round(surfaceHeight*dpr));
    this.originX=rect.left-outerPad;this.originY=rect.top-outerPad;
    this.posterRect=[(rect.left-outerPad)/innerWidth,(rect.top-outerPad)/innerHeight,surfaceWidth/innerWidth,surfaceHeight/innerHeight];
    if(this.key===`${w}/${h}/${fontSize}/${settings.tracking}`)return;
    this.key=`${w}/${h}/${fontSize}/${settings.tracking}`;
    this.canvas.width=w;this.canvas.height=h;this.width=w;this.height=h;
    this.logicalSize=[surfaceWidth/fontSize*48,surfaceHeight/fontSize*48];
    const mask=document.createElement('canvas');mask.width=w;mask.height=h;const ctx=mask.getContext('2d');
    ctx.scale(dpr,dpr);ctx.fillStyle='#fff';ctx.textBaseline='alphabetic';
    ctx.font=`${this.footer?600:500} ${fontSize}px DaVinci`;ctx.letterSpacing=`${settings.tracking*fontSize/48}px`;
    const metrics=ctx.measureText('Hg');
    const asc=metrics.fontBoundingBoxAscent||fontSize*.9,desc=metrics.fontBoundingBoxDescent||fontSize*.25;
    const base=(lineHeight-asc-desc)/2+asc;
    const lines=this.footer?[this.title.textContent]:['On the twelfth of','December at half','past six in the','afternoon a new'];
    const pad=(this.footer?0:fontSize*.15)+outerPad;
    lines.forEach((line,i)=>ctx.fillText(line,pad,pad+base+i*lineHeight));
    if(!this.footer){ctx.font=`italic 500 ${fontSize}px DaVinci`;ctx.fillText('tradition',pad,pad+base+4*lineHeight);
    const italicWidth=ctx.measureText('tradition').width;
    ctx.font=`500 ${fontSize}px DaVinci`;ctx.fillText(' begins.',pad+italicWidth,pad+base+4*lineHeight);}
    this.textures.forEach(t=>gl.deleteTexture(t));if(this.motionTexture)gl.deleteTexture(this.motionTexture);
    this.motionTexture=this.makeMotionMap(ctx,fontSize,lineHeight,pad,outerPad,base,w,h,dpr);
    this.textures=[this.texture(w,h,mask)];
    // Large glyphs need an antialiased mask pyramid before convolution. Spacing
    // Gaussian taps several pixels apart skips thin strokes and produces combs.
    const sources=[{texture:this.textures[0],width:w,height:h}];
    const maxSigma=this.levels.at(-1)*fontSize/48*dpr;
    gl.activeTexture(gl.TEXTURE0);gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);
    this.use(this.downsampleProgram);
    gl.uniform1i(gl.getUniformLocation(this.downsampleProgram,'source'),0);
    const halfTexel=gl.getUniformLocation(this.downsampleProgram,'halfTexel');
    while(maxSigma*Math.max(sources.at(-1).width/w,sources.at(-1).height/h)>4){
      const source=sources.at(-1),width=Math.max(1,Math.ceil(source.width/2)),height=Math.max(1,Math.ceil(source.height/2));
      if(width===source.width&&height===source.height)break;
      const texture=this.texture(width,height);
      gl.bindTexture(gl.TEXTURE_2D,source.texture);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
      gl.viewport(0,0,width,height);
      gl.uniform2f(halfTexel,.5/source.width,.5/source.height);gl.drawArrays(gl.TRIANGLES,0,3);
      sources.push({texture,width,height});
    }
    this.use(this.blurProgram);gl.uniform1i(gl.getUniformLocation(this.blurProgram,'source'),0);
    const step=gl.getUniformLocation(this.blurProgram,'stepSize');
    for(const radius of this.levels.slice(1)){
      const sigma=radius*fontSize/48*dpr;
      const source=sources.find(s=>sigma*Math.max(s.width/w,s.height/h)<=4)||sources.at(-1);
      const {width,height}=source,scaleX=width/w,scaleY=height/h;
      const temp=this.texture(width,height),target=this.texture(width,height);
      gl.viewport(0,0,width,height);gl.bindTexture(gl.TEXTURE_2D,source.texture);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,temp,0);
      // At most one texel between taps, including odd-sized pyramid levels.
      gl.uniform2f(step,sigma*scaleX/(4*width),0);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindTexture(gl.TEXTURE_2D,temp);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
      gl.uniform2f(step,0,sigma*scaleY/(4*height));gl.drawArrays(gl.TRIANGLES,0,3);
      this.textures.push(target);gl.deleteTexture(temp);
    }
    sources.slice(1).forEach(source=>gl.deleteTexture(source.texture));
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.use(this.drawProgram);
    this.textures.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'t'+i),i);});
    gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,this.motionTexture);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'motionMap'),6);
    this.originX=rect.left-outerPad;this.originY=rect.top-outerPad;
    this.posterRect=[(rect.left-outerPad)/innerWidth,(rect.top-outerPad)/innerHeight,surfaceWidth/innerWidth,surfaceHeight/innerHeight];
    if(this.grainTexture){gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,this.grainTexture);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'grainMap'),7);}
    this.title.classList.add('rendered');
  }
  makeMotionMap(ctx,fontSize,lineHeight,pad,outerPad,base,w,h,dpr){
    const gl=this.gl,surfaceWidth=w/dpr,surfaceHeight=h/dpr;
    const strings=this.footer?[this.title.textContent]:['On the twelfth of','December at half','past six in the','afternoon a new','tradition begins.'];
    // One small texture row per line. Glyph interiors have a constant amplitude;
    // only the narrow gaps between glyphs blend, preserving the letter shapes.
    const width=Math.max(272,Math.ceil(surfaceWidth/fontSize*96)),height=strings.length;
    this.motionData=new Uint8Array(width*(height+1)*4);
    for(let i=3;i<this.motionData.length;i+=4)this.motionData[i]=255;
    // Last row shares the sampler with the small print colour lookup tables.
    this.motionData.set(PrintColor.gray,width*height*4);
    for(let i=0;i<16;i++)this.motionData.set(PrintColor.palette.subarray(i*3,i*3+3),(width*height+256+i)*4);
    this.motionWidth=width;this.motionRows=height;
    this.motionTop=pad/surfaceHeight;this.motionHeight=lineHeight/surfaceHeight;
    this.seeds ||= strings.map(line=>Array.from(line,()=>Array.from({length:3},()=>Math.random())));
    this.motionLayout=strings.map((line,row)=>{
      const glyphs=[];ctx.font=`${this.footer?600:500} ${fontSize}px DaVinci`;
      for(let i=0;i<line.length;i++){
        let before=0,advance=0;
        if(!this.footer&&row===4&&i<9){ctx.font=`italic 500 ${fontSize}px DaVinci`;before=ctx.measureText(line.slice(0,i)).width;advance=ctx.measureText(line.slice(0,i+1)).width-before;}
        else if(!this.footer&&row===4){ctx.font=`italic 500 ${fontSize}px DaVinci`;const lead=ctx.measureText('tradition').width;ctx.font=`500 ${fontSize}px DaVinci`;before=lead+ctx.measureText(line.slice(9,i)).width;advance=ctx.measureText(line.slice(9,i+1)).width-(before-lead);}
        else{before=ctx.measureText(line.slice(0,i)).width;advance=ctx.measureText(line.slice(0,i+1)).width-before;}
        const metric=ctx.measureText(line[i]);
        const origin=pad+before+advance-metric.width;
        glyphs.push({left:(origin-metric.actualBoundingBoxLeft)/surfaceWidth*width,right:(origin+metric.actualBoundingBoxRight)/surfaceWidth*width});
      }
      const edges=[0],fades=[0];
      for(let i=1;i<glyphs.length;i++){
        edges.push(Math.max(edges.at(-1),(glyphs[i-1].right+glyphs[i].left)*.5));
        fades.push(Math.max(.75,Math.min(3,(glyphs[i].left-glyphs[i-1].right)*.5)));
      }
      edges.push(width);fades.push(0);
      const first=new Uint8Array(width),second=new Uint8Array(width),blend=new Float32Array(width);
      for(let x=0,j=0;x<width;x++){
        while(j<glyphs.length-1&&x+.5>=edges[j+1])j++;
        first[x]=second[x]=j;
        if(j>0&&x+.5<edges[j]+fades[j]){first[x]=j-1;blend[x]=(x+.5-edges[j]+fades[j])/(2*fades[j]);}
        else if(j<glyphs.length-1&&x+.5>edges[j+1]-fades[j+1]){second[x]=j+1;blend[x]=(x+.5-edges[j+1]+fades[j+1])/(2*fades[j+1]);}
      }
      return {centers:glyphs.map(g=>(g.left+g.right)*.5/width*surfaceWidth),centerY:pad+base+row*lineHeight-fontSize*.3,pressure:new Float32Array(line.length),first,second,blend,values:new Float32Array(line.length),letters:Array.from(line).flatMap((c,i)=>/\S/.test(c)?[i]:[])};
    });
    if(this.footer&&!this.footerGroups){
      const shuffled=this.motionLayout[0].letters.slice();
      for(let i=shuffled.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];}
      this.footerGroups=[[],[],[]];shuffled.forEach((index,i)=>this.footerGroups[i%3].push(index));
      this.footerSeed=Math.random()*1000;
    }
    gl.activeTexture(gl.TEXTURE6);const texture=this.texture(width,height+1);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,width,height+1,0,gl.RGBA,gl.UNSIGNED_BYTE,this.motionData);
    return texture;
  }
  updateMotion(phase,pointer){
    const width=this.motionWidth,dt=pointer?.dt??1/60;
    this.hotspotMoving=false;
    this.motionLayout.forEach((line,row)=>{
      const values=line.values;
      if(this.footer){
        values.fill(0);
        // At most one letter in each of three shuffled groups is active.
        // Each pulse eases in and out, with a resting interval before relocation.
        for(let lane=0;lane<3;lane++){
          const time=phase/2.8+lane*.37,cycle=Math.floor(time),fraction=time-cycle;
          if(fraction<=.1||fraction>=.82)continue;
          const hash=Math.sin((cycle+1)*127.1+lane*311.7+this.footerSeed)*43758.5453;
          const group=this.footerGroups[lane],index=group[Math.floor((hash-Math.floor(hash))*group.length)];
          values[index]=Math.sin((fraction-.1)/.72*Math.PI)**2;
        }
      }else{
        for(let i=0;i<values.length;i++){
          const seed=this.seeds[row][i];
          const angle=phase*(.55+seed[0]*.9)+seed[1]*Math.PI*2+.6*Math.sin(phase*.19+seed[2]*Math.PI*2);
          values[i]=.5-.5*Math.cos(angle);
        }
      }
      const pressure=line.pressure;
      for(let i=0;i<pressure.length;i++){
        const distance=pointer?Math.hypot((this.originX||0)+line.centers[i]-pointer.x,(this.originY||0)+line.centerY-pointer.y):Infinity;
        const t=pointer?Math.min(1,distance/Math.max(1,pointer.radius)):1;
        const target=(1-t*t*(3-2*t))*(pointer?.strength||0);
        // Each glyph retains its own ink after the pointer moves away. Keeping
        // pressure uniform inside the glyph prevents a travelling distortion.
        const ease=pointer?.reduced?1:1-Math.exp(-dt*(target>pressure[i]?14:2));
        pressure[i]+=(target-pressure[i])*ease;
        if(Math.abs(target-pressure[i])<.001)pressure[i]=target;
        else this.hotspotMoving=true;
      }
      for(let x=0;x<width;x++){
        const a=values[line.first[x]],b=values[line.second[x]];
        this.motionData[(row*width+x)*4]=Math.round((a+(b-a)*line.blend[x])*255);
        const pa=pressure[line.first[x]],pb=pressure[line.second[x]];
        this.motionData[(row*width+x)*4+1]=Math.round((pa+(pb-pa)*line.blend[x])*255);
      }
    });
    const gl=this.gl;gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,this.motionTexture);
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,this.motionRows+1,gl.RGBA,gl.UNSIGNED_BYTE,this.motionData);
  }
  setGrain(image){
    this.grainImage=image;const gl=this.gl;if(this.grainTexture)gl.deleteTexture(this.grainTexture);
    gl.activeTexture(gl.TEXTURE7);this.grainTexture=this.texture(image.width,image.height,image);
    this.use(this.drawProgram);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'grainMap'),7);
  }
  draw(settings,phase,original,pointer){
    if(this.lost||!this.textures.length)return;
    this.updateMotion(phase,pointer);
    const gl=this.gl,u=this.uniforms;this.use(this.drawProgram);gl.viewport(0,0,this.width,this.height);
    for(const name of ['blur','softness','depth'])gl.uniform1f(u[name],this.footer&&name==='blur'?settings[name]*1.65:settings[name]);
    gl.uniform1f(u.spread,this.footer?settings.merge*1.35:settings.merge);gl.uniform1f(u.delay,settings.stagger);
    gl.uniform1f(u.phase,phase);gl.uniform1f(u.original,original?1:0);
    gl.uniform2fv(u.logicalSize,this.logicalSize);
    gl.uniform1f(u.motionWidth,this.motionWidth);
    gl.uniform4fv(u.paperCMYK,PrintColor.color(settings.paper).map(x=>x/255));
    gl.uniform4fv(u.inkCMYK,PrintColor.color(settings.ink).map(x=>x/255));
    gl.uniform1f(u.motionRows,this.motionRows);gl.uniform1f(u.motionTop,this.motionTop);gl.uniform1f(u.motionHeight,this.motionHeight);
    const rgb=settings.ink.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)/255);gl.uniform3fv(u.ink,rgb);
    gl.uniform1f(u.hardMix,settings.hardMix&&this.grainTexture?1:0);
    gl.uniform3fv(u.paper,settings.paper.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)/255));
    gl.uniform4fv(u.posterRect,this.posterRect);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
}
