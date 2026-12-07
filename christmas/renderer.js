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
    const derivatives=gl.getExtension('OES_standard_derivatives');
    this.drawProgram=this.program(`${derivatives?'#extension GL_OES_standard_derivatives : enable\n':''}precision highp float;
      varying vec2 uv;
      uniform sampler2D t0,t1,t2,t3,t4,t5,motionMap,grainMap;
      uniform float phase,blur,spread,softness,depth,delay,original;
      uniform vec2 logicalSize;uniform vec3 ink,paper;uniform float hardMix;uniform vec4 posterRect;
      float sampleBlur(vec2 p,float r){
        if(r<.6)return mix(texture2D(t0,p).a,texture2D(t1,p).a,r/.6);
        if(r<1.2)return mix(texture2D(t1,p).a,texture2D(t2,p).a,(r-.6)/.6);
        if(r<2.2)return mix(texture2D(t2,p).a,texture2D(t3,p).a,(r-1.2));
        if(r<3.8)return mix(texture2D(t3,p).a,texture2D(t4,p).a,(r-2.2)/1.6);
        return mix(texture2D(t4,p).a,texture2D(t5,p).a,clamp((r-3.8)/2.2,0.,1.));
      }
      void main(){
        vec2 pos=vec2(uv.x,1.-uv.y)*logicalSize-vec2(24.);
        vec3 seed=texture2D(motionMap,uv).rgb;
        // Blend bounded time signals, never interpolate temporal frequencies.
        // Frequency gradients multiplied by elapsed time produced tearing waves.
        float a=.5-.5*cos(phase);
        float b=.5-.5*cos(phase*.731+2.1);
        float c=.5-.5*cos(phase*1.137+4.3);
        float localWave=mix(mix(a,b,seed.r),c,seed.g*.75);
        float wave=mix(.5-.5*cos(phase),localWave,delay);
        float amount=mix(1.,wave,depth)*(1.-original);
        vec2 point=uv;
        float r=blur*amount;
        float field=sampleBlur(point,r);
        // Lowering the isocontour expands the ink and bridges adjacent glyphs.
        float threshold=max(.045,.5/(1.+r*.38)-spread*.25*amount);
        float feather=min(threshold*.95,.035+softness*.22*amount);
        ${derivatives?'feather=max(feather,min(threshold*.95,fwidth(field)*.7));':''}
        float shaped=smoothstep(threshold-feather,threshold+feather,field);
        float raw=texture2D(t0,uv).a;
        float alpha=mix(raw,shaped,smoothstep(0.,.25,r+spread*amount));
        if(hardMix>.5){
          vec2 p=vec2(posterRect.x+uv.x*posterRect.z,1.-posterRect.y-(1.-uv.y)*posterRect.w);
          vec3 grain=texture2D(grainMap,p).rgb;
          vec3 base=mix(paper,ink,alpha);
          gl_FragColor=vec4(step(vec3(1.),base+grain),1.);
        }else gl_FragColor=vec4(ink*alpha,alpha);
      }`);
    this.uniforms={}; for(const name of ['phase','blur','spread','softness','depth','delay','original','logicalSize','ink','paper','hardMix','posterRect'])this.uniforms[name]=gl.getUniformLocation(this.drawProgram,name);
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
    const temp=this.texture(w,h);this.use(this.blurProgram);
    gl.uniform1i(gl.getUniformLocation(this.blurProgram,'source'),0);
    gl.viewport(0,0,w,h);gl.bindFramebuffer(gl.FRAMEBUFFER,this.framebuffer);
    const step=gl.getUniformLocation(this.blurProgram,'stepSize');
    for(const radius of this.levels.slice(1)){
      const target=this.texture(w,h);const sigma=radius*fontSize/48*dpr;
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.textures[0]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,temp,0);
      gl.uniform2f(step,sigma/(4*w),0);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.bindTexture(gl.TEXTURE_2D,temp);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0);
      gl.uniform2f(step,0,sigma/(4*h));gl.drawArrays(gl.TRIANGLES,0,3);this.textures.push(target);
    }
    gl.deleteTexture(temp);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.use(this.drawProgram);
    this.textures.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'t'+i),i);});
    gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,this.motionTexture);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'motionMap'),6);
    this.posterRect=[(rect.left-outerPad)/innerWidth,(rect.top-outerPad)/innerHeight,surfaceWidth/innerWidth,surfaceHeight/innerHeight];
    if(this.grainImage)this.setGrain(this.grainImage);
    this.title.classList.add('rendered');
  }
  makeMotionMap(ctx,fontSize,lineHeight,pad,outerPad,base,w,h,dpr){
    const map=document.createElement('canvas');map.width=Math.ceil(w/dpr/fontSize*48);map.height=Math.ceil(h/dpr/fontSize*48);
    const m=map.getContext('2d');const ratio=48/fontSize;
    m.fillStyle='rgb(128,128,128)';m.fillRect(0,0,map.width,map.height);
    const strings=this.footer?[this.title.textContent]:['On the twelfth of','December at half','past six in the','afternoon a new','tradition begins.'];
    this.seeds ||= strings.map(line=>Array.from(line,()=>Array.from({length:3},()=>Math.floor(255*Math.random()))));
    strings.forEach((line,row)=>{
      const centers=[];ctx.font=`${this.footer?600:500} ${fontSize}px DaVinci`;
      for(let i=0;i<line.length;i++){
        let before=0,advance=0;
        if(!this.footer&&row===4&&i<9){ctx.font=`italic 500 ${fontSize}px DaVinci`;before=ctx.measureText(line.slice(0,i)).width;advance=ctx.measureText(line.slice(0,i+1)).width-before;}
        else if(!this.footer&&row===4){ctx.font=`italic 500 ${fontSize}px DaVinci`;const lead=ctx.measureText('tradition').width;ctx.font=`500 ${fontSize}px DaVinci`;before=lead+ctx.measureText(line.slice(9,i)).width;advance=ctx.measureText(line.slice(9,i+1)).width-(before-lead);}
        else{before=ctx.measureText(line.slice(0,i)).width;advance=ctx.measureText(line.slice(0,i+1)).width-before;}
        centers.push((pad+before+advance*.5)*ratio);
      }
      const y=(pad+row*lineHeight)*ratio,height=lineHeight*ratio;
      const color=i=>`rgb(${this.seeds[row][i].join(',')})`;
      m.fillStyle=color(0);m.fillRect(0,y,centers[0],height+1);
      for(let i=0;i<centers.length-1;i++){
        const gradient=m.createLinearGradient(centers[i],0,centers[i+1],0);
        gradient.addColorStop(0,color(i));gradient.addColorStop(1,color(i+1));
        m.fillStyle=gradient;m.fillRect(centers[i],y,centers[i+1]-centers[i]+1,height+1);
      }
      m.fillStyle=color(centers.length-1);m.fillRect(centers.at(-1),y,map.width-centers.at(-1),height+1);
    });
    return this.texture(map.width,map.height,map);
  }
  setGrain(image){
    this.grainImage=image;const gl=this.gl;if(this.grainTexture)gl.deleteTexture(this.grainTexture);
    gl.activeTexture(gl.TEXTURE7);this.grainTexture=this.texture(image.width,image.height,image);
    this.use(this.drawProgram);gl.uniform1i(gl.getUniformLocation(this.drawProgram,'grainMap'),7);
  }
  draw(settings,phase,original){
    if(this.lost||!this.textures.length)return;
    const gl=this.gl,u=this.uniforms;this.use(this.drawProgram);gl.viewport(0,0,this.width,this.height);
    for(const name of ['blur','softness','depth'])gl.uniform1f(u[name],this.footer&&name==='blur'?Math.min(6,settings[name]*2.4):settings[name]);
    gl.uniform1f(u.spread,this.footer?Math.min(1,settings.merge*1.6):settings.merge);gl.uniform1f(u.delay,settings.stagger);
    gl.uniform1f(u.phase,phase);gl.uniform1f(u.original,original?1:0);
    gl.uniform2fv(u.logicalSize,this.logicalSize);
    const rgb=settings.ink.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)/255);gl.uniform3fv(u.ink,rgb);
    gl.uniform1f(u.hardMix,settings.hardMix&&this.grainTexture?1:0);
    gl.uniform3fv(u.paper,settings.paper.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)/255));
    gl.uniform4fv(u.posterRect,this.posterRect);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
}
