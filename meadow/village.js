// Retained village rendering. The art, the roads and the shadow map live
// in the meadow's coordinate system. A camera move changes only uniforms.
// Each drawing shares the grass depth buffer, including individual boughs.
(() => {
'use strict';
const projection=`#version 300 es
precision highp float;
precision highp int;
uniform vec4 camera;
uniform vec4 shadowBox;
uniform highp sampler2D shade;
vec2 screen(vec2 p){return (p+camera.xy)/camera.zw;}
vec4 clip(vec2 q){return vec4(q*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);}
float shadowAt(vec2 p){return texture(shade,(p-shadowBox.xy)/shadowBox.zw).a;}
float depthAt(float y,float h){
  float d=(y+camera.y-.5*camera.w)*1.73205+2.*h;
  return clamp(.5-.5*d/(camera.w+1.8),.001,.999);
}
`;
const vertex=projection+`
uniform vec4 rect;   // projected origin, signed width and height
uniform vec2 crop;   // the clipped horizontal range of a masonry return
out vec2 uv;
out vec2 world;
void main(){
  uv=vec2(gl_VertexID%2,gl_VertexID/2);
  if(crop.y>0.)uv.x=mix(crop.x,crop.y,uv.x);
  world=rect.xy+uv*rect.zw;
  gl_Position=clip(screen(world));
}`;
const surface=projection+`
in vec2 uv;
in vec2 world;
uniform highp sampler2D image;
uniform highp sampler2D profile;
uniform highp sampler2D air;
uniform vec4 material;
uniform vec4 pond;
out vec4 pixel;
vec3 daylight(vec3 rgb,float a,float edge){
  float grey=dot(rgb,vec3(.299,.587,.114));
  vec3 ink=mix(rgb,vec3(grey),.074)*.962+vec3(.019,.027,.021)*a;
  ink*=1.-.31*edge;
  return mix(ink,vec3(.20,.275,.075)*a,.24*edge);
}
`;

const paths=surface+`
void main(){
  vec4 ink=texture(image,uv);
  if(ink.a<.004)discard;
  float edge=1.-smoothstep(.22,.97,ink.a);
  ink.rgb=daylight(ink.rgb,ink.a,.63*edge);
  ink.rgb*=1.-vec3(.73,.68,.55)*shadowAt(world);
  gl_FragDepth=depthAt(world.y,.009+.064*ink.a);
  pixel=ink;
}`;

// The column profile measures the bottom silhouette. Consequently, grass
// can cross the foot of a wall without crossing the coping stones.
const stone=surface+`
void main(){
  vec4 ink=texture(image,uv);
  if(ink.a<.002)discard;
  float foot=texture(profile,vec2(uv.x,.5)).r;
  float stepUp=material.z*(1.-smoothstep(.075,.125,abs(uv.x-.25)));
  float h=max(.002,(foot-uv.y)*material.x*1.1547+material.y+stepUp);
  float edge=(1.-smoothstep(.018,.196,h))*.86;
  vec2 receiver=world-vec2(.76,.31)*h;
  float castAmount=shadowAt(receiver)*(1.-smoothstep(.045,.36,h));
  ink.rgb=daylight(ink.rgb,ink.a,edge)*(1.-.23*castAmount);
  if(material.z>.0){
    float side=smoothstep(.47,.52,uv.x)*smoothstep(.245,.59,uv.y);
    // Variation in the fired clay, confined to the pitched roof.
    float clay=smoothstep(.095,.245,(ink.r-ink.g)/ink.a);
    float roof=clay*(1.-smoothstep(.34,.41,uv.y-.54*uv.x))*
                    (1.-smoothstep(1.045,1.14,uv.y+.96*uv.x));
    ink.rgb*=1.-vec3(.136,.087,.046)*side;
    ink.rgb*=mix(vec3(1.),vec3(.91,.81,.78)+vec3(.105,.145,.124)*material.w,roof);
    ink.rgb+=vec3(.004,.009,.016)*side*ink.a;
  }
  float damp=(1.-smoothstep(.012,.134,h))*(.67+.33*sin(dot(world,vec2(36.,21.))));
  ink.rgb*=1.-vec3(.185,.096,.103)*damp;
  ink.rgb+=vec3(.039,.011,-.009)*material.w*ink.a;
  gl_FragDepth=depthAt(world.y,h);
  pixel=ink;
}`;

// In local coordinates the water surface is horizontal. Sum two crossing
// groups of deep-water waves. The instantaneous air field causes chop,
// while the slower current carries the reflection beyond a passing gust.
const ripples=surface+`
float fall(vec2 q){return exp(-dot(q,q));}
float pad(vec2 p,vec2 center,float radius){
  vec2 q=(p-center)*vec2(1.,2.)/radius;
  return smoothstep(1.,4.3,dot(q,q));
}
vec3 reflection(vec2 p){
  float t=pond.x;
  vec2 wind=texture(air,screen(world)).rg*vec2(material.w,1.);
  float rough=smoothstep(.045,.82,length(wind));
  float direction=(wind.x*wind.x+.001)/(dot(wind,wind)+.002);
  vec2 plane=p*vec2(1.,2.);
  vec2 q=plane-pond.yz;
  q+=vec2(1.8*cos(p.y*.047+p.x*.017),3.*sin(p.x*.018-p.y*.013));
  vec4 a=cos(vec4(-.02227,.04132,.03270,-.03429)*q.x+
             vec4(-.05743,-.09253,-.14973,-.19977)*q.y-
             t*vec4(10.52,13.50,16.59,19.09)+pond.w);
  vec4 b=cos(vec4(.13454,.06237,-.19512,.18376)*q.x+
             vec4(-.16981,-.29264,-.34079,-.44704)*q.y-
             t*vec4(19.73,23.19,26.56,29.47)-pond.w);
  float sx=dot(a,vec4(-.155,.232,.177,-.112))+dot(b,vec4(.273,.121,-.169,.103));
  float sz=dot(a,vec4(-.401,-.520,-.811,-.651))+dot(b,vec4(-.345,-.567,-.295,-.250));
  vec2 ripple=.071*(plane-2.48*pond.yz-10.*wind)+pond.w;
  float x=ripple.x-.12*ripple.y+.43*sin(.62*ripple.y+.23*ripple.x);
  float z=ripple.y+.17*ripple.x+.36*sin(.77*ripple.x-.27*ripple.y);
  float chopX=cos(x)+.61*cos(1.81*x-.23*z);
  float chopZ=cos(z)+.68*cos(1.67*z+.33*x);
  float chop=mix(chopZ,chopX,.1+.8*direction);
  float slope=(sz+.38*sx)*(.78+.66*rough)+rough*1.5*chop;
  float tilt=slope*.93-1.43;
  float side=sx+rough*chopX;
  float edge=max(slope,0.);
  float crest=edge*edge/(3.8+.9*edge*edge);
  float sky=fall((p-vec2(233.,155.))/vec2(215.,148.));
  float gold=fall(vec2((p.x-168.-.3*(p.y-142.))/116.,(p.y-125.)/70.));
  float green=fall((p-vec2(472.,127.))/vec2(135.,45.));
  float glint=fall(vec2((p.x-165.-.44*(p.y-141.))/57.,(p.y-140.)/48.));
  if(material.x>.5){
    // The ripples stay fixed to the water. The broad reflection of
    // the sun follows the viewing direction across the whole lake.
    vec2 ray=world+camera.xy-.5*camera.zw;
    float beam=ray.x-.42*ray.y+.43+.067*sin(4.1*world.y);
    sky=.36+.19*sin(world.x*1.31+world.y*2.8)+.108*cos(world.y*5.-world.x*1.62);
    gold=.82*fall(vec2((beam+.035)/.57,(ray.y+.065)/.57));
    green=.39+.22*sin(world.x*2.2-world.y*3.1);
    glint=1.07*fall(vec2(beam/.208,(ray.y+.074)/.35))+.036*sky;
  }
  float sun=(glint+.063*sky+.089*rough)/(1.+3.*tilt*tilt+1.25*side*side);
  float glitter=rough*max(0.,1.-2.5*abs(tilt)-abs(side));
  float light=(.36+.15*rough)*crest*crest+.96*sun+.36*glitter;
  float roll=.052*slope/(1.+.31*abs(slope))-.06*rough;
  vec3 deep=vec3(.273,.422,.419)+vec3(.21,.16,.143)*sky;
  return deep+vec3(.26,.11,-.058)*gold-vec3(.063,.067,.11)*green+
         vec3(1.,.96,.83)*light+roll;
}`;
const water=ripples+`
void main(){
  vec4 ink=texture(image,uv);
  if(ink.a<.002)discard;
  vec3 bounds=texture(profile,vec2(uv.x,.5)).rgb;
  vec2 p=uv*vec2(845.,398.);
  float weight=smoothstep(0.,35.,p.y-bounds.g*398.)*smoothstep(0.,51.,bounds.b*398.-p.y);
  if(weight>.001){
    weight*=pad(p,vec2(529.,139.),15.)*pad(p,vec2(547.,150.),12.)*pad(p,vec2(570.,147.),10.);
    weight*=1.-.91*fall(vec2((p.x-678.)/102.,(p.y-216.+.26*(p.x-651.))/15.));
    ink.rgb=mix(ink.rgb,reflection(p)*ink.a,.78*weight);
  }
  float h=.017+.036*smoothstep(.03,.17,bounds.r-uv.y)+.029*weight;
  float edge=1.-smoothstep(.0,.115,bounds.r-uv.y);
  ink.rgb=daylight(ink.rgb,ink.a,.56*edge)*(1.-.31*shadowAt(world));
  gl_FragDepth=depthAt(world.y,h);
  pixel=ink;
}`;

// The shoreline and tracks are rendered once in world space. No per-dab
// decals, texture seams, repeated shadows or independent ripple clocks.
const painted=ripples+`
uniform highp sampler2D paintMap;
uniform vec4 drop;
uniform vec4 wake;
uniform vec4 terrain;
float hash21(vec2 p){
  vec3 v=fract(p.xyx*vec3(.1031,.103,.0973));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float noise2(vec2 st){
  vec2 i=floor(st),f=fract(st);
  f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),
             mix(hash21(i+vec2(0,1)),hash21(i+1.),f.x),f.y);
}
vec3 track(vec2 p,float paving,float grit,float lichen){
  // Crop the hand-painted flagstones inside their original diamond.
  vec2 q=p+vec2(.047,.038)*(vec2(noise2(3.7*p),noise2(3.1*p+3.))-.5);
  q=mat2(.83,.56,-.56,.83)*q;
  vec2 st=.5+vec2(.44,.33)*(abs(fract(q*vec2(.95,1.27))*2.-1.)-.5);
  vec4 slab=texture(image,st);
  vec3 stone=mix(vec3(.54,.46,.37),slab.rgb/max(.09,slab.a),smoothstep(.48,.94,slab.a));
  float grain=grit*.10+.11*lichen-.1;
  vec3 earth=vec3(.704,.574,.423)+vec3(1.,.94,.76)*grain;
  return mix(earth,stone*1.07+grain*.48,paving);
}
// A pair of reflected crests spreads across the water without moving
// the shoreline. Keep the previous wave alive while a new one starts.
vec3 disturbance(vec2 p,vec4 source){
  float age=pond.x-source.z;
  if(source.w<=0.||age<0.||age>1.18)return vec3(0.);
  vec2 offset=p-source.xy;
  float d=length(offset),q=d-age*(.86-.16*age);
  float amplitude=source.w*smoothstep(.0,.07,age)*(1.-smoothstep(.10,1.18,age));
  float slope=cos(58.*q)*exp(-98.*q*q)*amplitude*smoothstep(.01,.083,d);
  return vec3(offset/max(.01,d)*slope,slope);
}
vec3 bank(vec2 p,float depth,float coarse,float grit){
  vec3 pulse=disturbance(p,drop)+disturbance(p,wake);
  vec3 water=reflection(world*420.+pulse.xy*vec2(6.,3.));
  // The side facing the sun catches more light than the far arc.
  water+=vec3(1.,.96,.79)*(.104*pulse.z-.058*pulse.y-.022*pulse.x);
  float bed=clamp(.35+.56*coarse+.22*grit,0.,1.);
  vec3 mud=mix(vec3(.34,.33,.166),vec3(.76,.636,.40),bed);
  float green=1.-smoothstep(.35,.58,depth);
  vec3 shore=mix(mud,vec3(.39,.485,.131)+vec3(.26,.23,.071)*(grit-.48),green);
  vec3 pool=mix(mud*.78,water,smoothstep(.453,.76,depth));
  pool+=vec3(.078,.064,.032)*(1.-smoothstep(.0,.085,abs(depth-.575)));
  pool*=.8+.2*smoothstep(.51,.67,depth);
  // Little groups of low, rounded pebbles at the water line.
  if(depth<.87){
    vec2 tile=floor(p*2.43),delta=fract(p*2.43)-.5;
    float seed=hash21(tile+27.);
    if(seed>.73){
      for(int i=0;i<3;i++){
        float n=float(i),s=hash21(tile+n+12.);
        vec2 center=.166*vec2(sin(n*2.18+seed*17.),cos(n*2.26+seed*13.));
        vec2 q=(delta-center)*vec2(.89,1.05)/(.054+.088*s);
        q.y+=q.x*(s-.4)*.46;
        q.x+=.087*sin(q.y*3.+n)+.079*(grit-.5);
        float f=dot(q,q),a=1.-smoothstep(.69,.89,depth);
        vec2 shadeOffset=q-vec2(.36,.41);
        pool*=1.-.36*a*(1.-smoothstep(.53,2.18,dot(shadeOffset,shadeOffset)));
        vec3 stone=mix(vec3(.481,.434,.353),vec3(.82,.739,.58),s);
        float light=.61-.24*(q.x+q.y)+.18*grit+.33*sqrt(max(.0,1.-f));
        pool=mix(pool,stone*light,a*(1.-smoothstep(.83,1.11,f)));
      }
    }
  }
  // Sparse floating pads, in little groups just inside the shallows.
  vec2 tile=floor(p*1.8);
  float seed=hash21(tile+9.);
  vec2 delta=fract(p*1.8)-.5;
  if(seed>.79&&depth>.64){
    for(int i=0;i<3;i++){
      float n=float(i);
      vec2 center=.17*vec2(sin(seed*43.+n*2.2),cos(seed*27.+n*1.8));
      vec2 d=(delta-center)/(.041+.038*hash21(tile+n));
      float r=length(d),inside=1.-smoothstep(.84,1.,r);
      float notch=step(abs(d.y-.36*d.x),.13*d.x);
      pool*=1.-.26*(1.-smoothstep(.8,1.32,length(d-vec2(.16,.29))));
      vec3 leaf=mix(vec3(.37,.46,.095),vec3(.76,.766,.247),.53-.32*d.y+.2*grit);
      pool=mix(pool,leaf,inside*(1.-notch)*smoothstep(.64,.82,depth));
    }
  }
  return mix(shore,pool,smoothstep(.46,.56,depth));
}
void main(){
  vec2 p=vec2(world.x,world.y*2.);
  vec4 coat=texture(paintMap,(p-terrain.xy)/terrain.zw);
  if(max(max(coat.g,coat.b),coat.r)<.30)discard;
  float coarse=noise2(p*6.5),fine=noise2(p*37.);
  float grit=hash21(floor(p*365.));
  float edge=.146*(coarse-.5)+.128*(fine-.5)+.103*(grit-.5);
  float road=max(coat.g,coat.b)+.41*edge;
  float depth=coat.r+.108*(coarse-.5)+.044*(fine-.5)+.028*(grit-.5);
  float lake=smoothstep(.385,.518,depth);
  float path=smoothstep(.405,.53,road);
  float opacity=max(path,lake);
  if(opacity<.006)discard;
  vec3 rgb=vec3(0.);
  if(path>.0){
    float paving=smoothstep(.445,.564,coat.g+.42*edge);
    rgb=track(p,paving,grit,coarse);
    float moss=1.-smoothstep(.417,.60,road);
    rgb=mix(rgb,vec3(.295,.334,.104),.54*moss);
  }
  if(lake>.0)rgb=mix(rgb,bank(p,depth,coarse,grit),path>.0?lake:1.);
  rgb*=1.-vec3(.71,.66,.54)*max(shadowAt(world),coat.a);
  gl_FragDepth=depthAt(world.y,.028+.027*opacity);
  pixel=vec4(rgb*opacity,opacity);
}`;

// A strip has a real top and two faces. The depth buffer resolves folds
// and enclosures, as well as individual blades in front of the masonry.
const wallVertex=projection+`
layout(location=0) in vec3 position;
layout(location=1) in vec2 tex;
layout(location=2) in float light;
uniform vec4 segment;
uniform vec4 landing;
out vec2 stoneUV;
out vec3 surfacePoint;
out float tone;
void main(){
  vec3 stone=position;
  tone=light;
  if(landing.y>0.){
    vec2 delta=position.xy-segment.xy;
    vec2 axis=segment.zw-segment.xy;
    float along=clamp(dot(delta,axis)/max(.0001,dot(axis,axis)),0.,1.);
    // Weight the new run only. Existing walls sharing this mesh stay
    // planted on the ground, including at a joined or closed corner.
    float weight=1.-smoothstep(.13,.26,length(delta-along*axis));
    float phase=clamp((landing.x-landing.z*along)/.26,0.,1.);
    float settle=sin(6.2831853*phase)*(1.-phase)*(1.-phase);
    float top=weight*smoothstep(.0,.36,position.z);
    stone.z+=landing.y*top*settle;
    tone+=.052*top*sin(3.14159265*phase);
  }
  vec2 p=vec2(stone.x,.5*stone.y-.8660254*stone.z);
  gl_Position=clip(screen(p));
  gl_Position.z=2.*depthAt(p.y,stone.z)-1.;
  stoneUV=tex;surfacePoint=stone;
}`;
const wallPixel=projection+`
in vec2 stoneUV;
in vec3 surfacePoint;
in float tone;
uniform highp sampler2D image;
out vec4 pixel;
void main(){
  // Undo the axonometric slope of the source painting, then wrap its
  // stone courses around the wall using distance along the centre line.
  float u=.153+.763*(1.-abs(mod(stoneUV.x,2.)-1.));
  u+=1.18*max(.0,.065-stoneUV.y);
  vec2 st=vec2(u,.393*u+stoneUV.y);
  vec4 paint=texture(image,st);
  vec3 rock=mix(vec3(.551,.487,.368),paint.rgb/max(.03,paint.a),smoothstep(.12,.72,paint.a));
  float shelter=shadowAt(surfacePoint.xy*vec2(1.,.5));
  float low=1.-smoothstep(.0,.149,surfacePoint.z);
  rock*=tone*(1.-.26*shelter);
  rock=mix(rock,vec3(.153,.201,.061),.42*low);
  pixel=vec4(rock,1.);
}`;

// A tree consists of a rooted base, a trunk, and separate leaf clusters
// attached to the moving 3D joints in meadow.js. Each is a projected
// quadrilateral with its own pivot. Consecutive trees share one draw,
// preserving their depth order even when two species are interleaved.
const branch=projection+`
layout(location=0) in vec4 pose;     // centre and projected local X axis
layout(location=1) in vec4 axis;     // projected Y axis, layer and light
layout(location=2) in vec4 boundsUV;
layout(location=3) in vec4 plot;     // position, signed span, scale
layout(location=4) in vec4 tree;     // root, elevation, warmth, signed pivot
out vec2 uv;
out vec2 world;
out vec2 local;
out float height;
flat out vec4 part;
void main(){
  local=2.*vec2(gl_VertexID%2,gl_VertexID/2)-1.;
  uv=boundsUV.xy+local*boundsUV.zw;
  part=vec4(axis.zw,tree.zw);
  vec2 p=pose.xy+pose.zw*local.x+axis.xy*local.y;
  world=plot.xy+p*plot.zw;
  height=(tree.x-world.y)*1.1547;
  gl_Position=clip(screen(world));
  gl_Position.z=2.*depthAt(world.y,height+tree.y+.016)-1.;
}`;
const leaves=surface+`
in vec2 local;
in float height;
flat in vec4 part;
uniform highp sampler2D maple;
uniform highp sampler2D mapleMask;
void main(){
  vec2 dx=dFdx(uv)*.75,dy=dFdy(uv)*.75;
  if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))discard;
  vec4 ink=part.w<0.?textureGrad(maple,uv,dx,dy):textureGrad(image,uv,dx,dy);
  float radius=dot(local,local);
  float pivot=abs(part.w);
  float blend=smoothstep(pivot-.025,pivot+.024,uv.y);
  if(part.x<-.5)ink*=1.-blend;
  else if(part.x<.5)ink*=blend;
  else if(part.x<1.5){
    float mask=part.w<0.?textureLod(mapleMask,uv,0.).r:textureLod(profile,uv,0.).r;
    ink*=(1.-blend)*mask;
  }else ink*=1.-smoothstep(.30,1.,radius);
  if(ink.a<.002)discard;
  float edge=1.-smoothstep(.0,.19,height);
  float backlight=smoothstep(.085,.52,height);
  vec3 tint=mix(vec3(.76,.85,.76),vec3(1.025,1.018,.995),backlight);
  tint+=backlight*part.z*vec3(.122,.024,-.069);
  ink.rgb=daylight(ink.rgb,ink.a,.67*edge)*tint*part.y;
  // Light catches leaves turned up toward the sun, while the shaded
  // interior picks up the same cooler skylight as the grass beneath.
  float sunlit=smoothstep(.32,.70,ink.g/max(.01,ink.a));
  ink.rgb+=mix(vec3(.002,.017,.032),vec3(.060,.055,.009),sunlit)*ink.a*backlight;
  pixel=ink;
}`;

const cursor=projection+`
in vec2 uv;
uniform vec4 material;
out vec4 pixel;
void main(){
  vec2 radius=abs(uv*2.-1.);
  float edge=radius.x+radius.y;
  float band=material.x;
  if(edge>1.)discard;
  float line=smoothstep(1.-band,1.-band*.6,edge);
  vec3 fill=mix(vec3(1.,1.,.94),vec3(.71,.275,.133),material.y);
  float a=mix(.24,1.,line);
  pixel=vec4(mix(fill,vec3(1.,.995,.95),line)*a,a);
}`;

// Precompute a 1-D silhouette once per piece. Green and blue store the
// two traced banks of the pond. The three lily pads remain stationary.
function silhouette(a,bank){
  const n=384,h=Math.round(n*a.ratio),c=document.createElement('canvas');
  c.width=n;c.height=h;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(a.bitmap||a.image,0,0,n,h);
  const rgba=ctx.getImageData(0,0,n,h).data;
  const line=new Uint8Array(4*n);
  let segment=0;
  for(let i=0;i<n;i++){
    let j=h-1;
    while(j>0&&rgba[(n*j+i)*4+3]<138)j--;
    line[4*i]=Math.round((j+.5)*255/h);
    line[4*i+3]=255;
    if(!bank)continue;
    const x=(i+.5)*845/n;
    if(x<bank[0][0]||x>bank[bank.length-1][0])continue;
    while(x>bank[segment+1][0])segment++;
    const left=bank[segment],right=bank[segment+1],f=(x-left[0])/(right[0]-left[0]);
    for(let k=1;k<=2;k++)line[4*i+k]=Math.round((left[k]+f*(right[k]-left[k]))*255/398);
  }
  return line;
}

window.MeadowVillage=class MeadowVillage {
  constructor(gl,link){
    this.gl=gl;
    this.materials=new Map();
    const pipeline=(vs,fs)=>link(vs,fs,['rect','material','pond','crop','drop']);
    this.road=pipeline(vertex,paths);
    this.ground=link(vertex,painted,['rect','material','pond','crop','drop','wake']);
    this.masonry=link(wallVertex,wallPixel,['segment','landing']);
    this.wall=gl.createVertexArray();
    gl.bindVertexArray(this.wall);
    this.stones=gl.createBuffer();
    this.wallRanges=[];this.capacity=0;
    gl.bindBuffer(gl.ARRAY_BUFFER,this.stones);
    for(const [i,size,offset] of [[0,3,0],[1,2,12],[2,1,20]]){
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,size,gl.FLOAT,false,24,offset);
    }
    this.solid=pipeline(vertex,stone);
    this.pond=pipeline(vertex,water);
    this.tree=pipeline(branch,leaves);
    this.cursor=pipeline(vertex,cursor);
    this.quad=gl.createVertexArray();
    this.crown=gl.createVertexArray();
    gl.bindVertexArray(this.crown);
    this.parts=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,this.parts);
    this.data=new Float32Array(20*2048);
    gl.bufferData(gl.ARRAY_BUFFER,this.data.byteLength,gl.DYNAMIC_DRAW);
    for(let i=0;i<5;i++){
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,4,gl.FLOAT,false,80,16*i);
      gl.vertexAttribDivisor(i,1);
    }
    gl.bindVertexArray(this.quad);
  }
  upload(unit,source,texture=null,mips=false,offset=null){
    const gl=this.gl;
    gl.activeTexture(gl.TEXTURE0+unit);
    const tex=texture||gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,tex);
    if(!texture){
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mips?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
    }
    if(source instanceof Uint8Array){
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,source.length/4,1,0,gl.RGBA,gl.UNSIGNED_BYTE,source);
    }else{
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      if(offset)gl.texSubImage2D(gl.TEXTURE_2D,0,...offset,gl.RGBA,gl.UNSIGNED_BYTE,source);
      else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    }
    if(mips)gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  }
  prepare(view){
    const {roads,shadows}=view;
    if(this.roads!==roads){
      this.roadMap=this.upload(3,roads.canvas,this.roadMap,true,roads.offset);
      roads.sent=true;
      this.roads=roads;
    }
    if(this.shadows!==shadows){
      this.shadowMap=this.upload(5,shadows.canvas,this.shadowMap,false,shadows.offset);
      shadows.sent=true;
      this.shadows=shadows;
    }
  }
  bind(p,unit=4,mask=6){
    const gl=this.gl,a=p.art;
    let m=this.materials.get(a);
    if(!m){
      const line=p.tree?p.tree.mask:silhouette(a,p.bank);
      m={image:this.upload(unit,a.bitmap||a.image,null,true),profile:this.upload(mask,line)};
      if(a.bitmap){a.bitmap.close();a.bitmap=null;}
      this.materials.set(a,m);
    }else{
      gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,m.image);
      gl.activeTexture(gl.TEXTURE0+mask);gl.bindTexture(gl.TEXTURE_2D,m.profile);
    }
  }
  // Lines are immutable for the life of a history entry. Keep completed
  // strips resident on the GPU and upload just the changing stroke.
  updateWalls(view){
    if(this.wallView===view)return;
    this.wallView=view;
    const {px,py,width,height,u,ink}=view,gl=this.gl;
    const left=-px/u-.24,back=-2*py/u-.24,right=(width-px)/u+.24,front=2*(height-py)/u+1.05;
    const ranges=[],old=this.wallRanges;
    let bytes=0;
    for(const line of ink.walls){
      if(!window.MeadowInk.intersects(line,left,back,right,front))continue;
      const prior=old[ranges.length];
      const data=prior?.line===line?prior.data:window.MeadowInk.mesh([line]);
      ranges.push({line,data,offset:bytes});
      bytes+=data.byteLength;
    }
    const fresh=bytes>this.capacity;
    gl.bindBuffer(gl.ARRAY_BUFFER,this.stones);
    if(fresh){
      this.capacity=Math.max(32768,2**Math.ceil(Math.log2(bytes)));
      gl.bufferData(gl.ARRAY_BUFFER,this.capacity,gl.DYNAMIC_DRAW);
    }
    for(let i=0;i<ranges.length;i++){
      const {line,offset,data}=ranges[i];
      if(fresh||line!==old[i]?.line||offset!==old[i].offset)gl.bufferSubData(gl.ARRAY_BUFFER,offset,data);
    }
    this.count=bytes/24;this.wallRanges=ranges;
  }
  draw(view,time,land){
    const gl=this.gl,{u,px,py,width,height,shadows,roads}=view;
    const {ink}=view;
    if(!view.actors.length&&!roads.count&&!view.focus&&!ink.material&&!ink.walls.length)return;
    // Back-to-front composition with depth **reads** against the blades.
    // A translucent leaf must not hide a neighbouring leaf or its branch.
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.quad);
    let current;
    const use=p=>{
      if(current===p)return;
      gl.useProgram(p.p);current=p;
      gl.uniform4f(p.camera,px/u,py/u,width/u,height/u);
      gl.uniform4f(p.shadowBox,...shadows.box);
    };
    if(roads.count){
      use(this.road);
      gl.uniform4f(current.rect,...roads.box);
      gl.activeTexture(gl.TEXTURE0+4);
      gl.bindTexture(gl.TEXTURE_2D,this.roadMap);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
    if(ink.material){
      use(this.ground);
      gl.uniform4f(current.terrain,land.x,land.z,land.w/land.step,land.h/land.step);
      gl.uniform4f(current.rect,-px/u,-py/u,width/u,height/u);
      gl.uniform4f(current.pond,time,0,0,0);
      if(view.drop)gl.uniform4f(current.drop,...view.drop);
      else gl.uniform4f(current.drop,0,0,0,0);
      if(view.wake)gl.uniform4f(current.wake,...view.wake);
      else gl.uniform4f(current.wake,0,0,0,0);
      gl.uniform4f(current.material,1,0,0,1);
      this.bind({art:window.MeadowPieces.art.path15});
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
    if(ink.walls.length){
      use(this.masonry);
      this.bind({art:window.MeadowPieces.art.wallFill});
      gl.bindVertexArray(this.wall);
      this.updateWalls(view);
      gl.depthMask(true);
      const last=this.wallRanges.at(-1),landed=view.landing;
      const moving=landed&&time-landed.time<.41&&last?.line===landed.line;
      const fixed=moving?last.offset/24:this.count;
      if(fixed){
        gl.uniform4f(current.landing,0,0,0,0);
        gl.drawArrays(gl.TRIANGLES,0,fixed);
      }
      if(moving){
        const {from,to}=landed;
        const delay=Math.min(.15,.052*Math.hypot(to[0]-from[0],to[1]-from[1]));
        gl.uniform4f(current.segment,...from,...to);
        gl.uniform4f(current.landing,time-landed.time,Math.min(.062,13/u),delay,0);
        gl.drawArrays(gl.TRIANGLES,fixed,this.count-fixed);
      }
      gl.depthMask(false);gl.bindVertexArray(this.quad);
    }
    if(view.focus){
      use(this.cursor);
      const {x,y,erase}=view.focus;
      gl.uniform4f(current.rect,x-.485,y-.2425,.97,.485);
      gl.uniform4f(current.material,Math.max(.016,Math.min(.26,7/u)),+erase,0,0);
      gl.disable(gl.DEPTH_TEST);gl.drawArrays(gl.TRIANGLE_STRIP,0,4);gl.enable(gl.DEPTH_TEST);
    }
    let at=0,oak,maple;
    const forest=()=>{
      if(!at)return;
      use(this.tree);
      this.bind(oak||maple);
      this.bind(maple||oak,7,8);
      gl.bindVertexArray(this.crown);
      gl.bindBuffer(gl.ARRAY_BUFFER,this.parts);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,this.data,0,at);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,at/20);
      gl.bindVertexArray(this.quad);
      at=0;
    };
    for(const p of view.actors){
      if(p.tree){
        if(at+20*32>this.data.length)forest();
        if(p.style==='tree')oak=p;
        else maple=p;
        at=p.tree.cards(this.data,at,p,time,view.crowded||p.w<72);
        continue;
      }
      forest();
      const {id,t,art:a,sign,seed}=p;
      if(!a)continue;
      const w=p.w/u,h=w*a.ratio,y=p.y/u-py/u;
      if(a.parts){
        use(this.solid);
        // The rear and front halves reuse the wall-end textures. Turns
        // never allocate, read back or upload a newly drawn canvas.
        for(const part of a.parts){
          const {art:wing,left,right}=part;
          const side=sign*part.sign,dy=wing.w*wing.ratio;
          this.bind(part);
          gl.uniform2f(current.crop,left,right);
          gl.uniform4f(current.material,dy,.009,0,0);
          gl.uniform4f(current.rect,t.x+side*part.x,y+part.y,side*wing.w,dy);
          gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        }
        gl.uniform2f(current.crop,0,0);
        continue;
      }
      this.bind(p);
      if(id==='pond'){
        use(this.pond);
        gl.uniform4f(current.pond,time,p.drift.x,p.drift.z,seed%119);
        gl.uniform4f(current.material,0,0,0,sign);
      }else{
        use(this.solid);
        const house=id==='house';
        gl.uniform4f(current.material,h,house?.023:id==='rock'?.014:.009,house?.072:0,Math.sin(seed*2.391));
      }
      gl.uniform4f(current.rect,t.x-sign*w*a.x,y-h*a.a,sign*w,h);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
    forest();
    gl.disable(gl.BLEND);gl.depthMask(true);
  }
};
})();
