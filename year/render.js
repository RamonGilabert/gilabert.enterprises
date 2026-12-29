import {STRIDE} from './cloud.js?v=982764ad4bd5';
import {uniforms} from './view.js?v=a9369ddb5f3d';
import {travelLimit} from './wake.js?v=8323b003bf38';

// Figure and background stay in the same buffer, including during touch.
export const attributes = {home:3, pigment:4, primary:1, portrait:2};

export const vertex = `
precision highp float;
attribute vec3 home;
attribute vec4 pigment;
attribute float primary;
attribute vec2 portrait;
uniform highp sampler2D field, wakeMap;
uniform vec4 flow, camera, viewport, framing, wakeGrid;
varying mediump vec3 light;
varying mediump float softness;

float ease(float a) { return smoothstep(0., 1., a); }

float noiseAt(float x, float y) {
  vec2 p = vec2(x,y);
  vec4 cell = texture2D(field, (floor(p)+.5)/256.);
  vec2 sides = mix(cell.xz,cell.yw,fract(x));
  return mix(sides.x,sides.y,fract(y))*3.-1.5;
}
vec2 rotatePair(vec2 p, vec2 cs) {
  return cs.x*p + cs.y*vec2(-p.y,p.x);
}

// Hardware filtering can round each byte to eight bits before combining
// them. Interpolate the four texels at full precision for a smooth glide.
vec4 wakeAt(vec2 cell) {
  vec2 base=min(floor(cell),wakeGrid.xy-2.);
  vec2 f=cell-base, stepUV=wakeGrid.zw;
  vec2 uv=(base+.5)*stepUV;
  vec2 dx=vec2(stepUV.x,0.), dy=vec2(0.,stepUV.y);
  vec4 a=mix(texture2D(wakeMap,uv),texture2D(wakeMap,uv+dx),f.x);
  vec4 b=mix(texture2D(wakeMap,uv+dy),texture2D(wakeMap,uv+stepUV),f.x);
  vec4 bytes=mix(a,b,f.y);
  vec2 shift=((bytes.rg*256.+bytes.ba)*255.-32768.)*${travelLimit/32767};
  uv.y+=.5;
  a=mix(texture2D(wakeMap,uv),texture2D(wakeMap,uv+dx),f.x);
  b=mix(texture2D(wakeMap,uv+dy),texture2D(wakeMap,uv+stepUV),f.x);
  bytes=mix(a,b,f.y);
  float turn=((bytes.a*256.+bytes.g)*255.-32768.)/32767.;
  return vec4(shift,bytes.b,turn);
}

void main() {
  vec3 p=home;
  bool air=primary>1.5;
  p.xy=air ? p.xy/viewport.xy : p.xy+portrait*framing.x;
  vec3 anchor=p;
  float size=pigment.x, value=pigment.y, tone=pigment.z, loose=pigment.w;
  // Give the outer dust a slightly wider footprint so its currents
  // are still visible through the browser's blur.
  float fringe=ease((abs(p.y)*framing.w-.81)*2.8);

  // Curl of a moving scalar field. Nearby grains turn together, with
  // enough give along the edges for wisps to peel away from the core.
  float reach=ease((dot(p.xy,p.xy)-.42)*.88);
  float ax=p.x*29.+p.z*39., ay=p.y*33.+p.z*22.;
  float u=ax*.66+flow.x, v=ay*.69-flow.y;
  vec2 curl=vec2(
    noiseAt(u,v+2.7)-noiseAt(u,v-2.7),
    noiseAt(u-2.7,v)-noiseAt(u+2.7,v)
  );
  float m=noiseAt(.61*ax-flow.z,ay*.8+flow.y+43.);
  float q=noiseAt(ay*.85-flow.w+129.,ax+flow.x+10.*m);
  float f=noiseAt(ax*2.+flow.w+5.*q,ay*2.+flow.z+7.*m);
  float drift=.036+.146*loose;
  p.xy+=drift*(.72*curl+vec2(.87*m+.33*f,.81*q+.28*f));
  p.xy+=reach*.084*vec2(m,q);
  p.z+=drift*(.63*m+.31*q);
  value*=max(.22,1.04+.39*q+.18*m+.43*f);
  value*=1.+reach*(.41*q+.21*m-.036);
  tone+=q*.58+.32*f;
  float soft=.25+.74*ease(loose);
  if(air) {
    value*=.61+.56*reach;
    soft=max(soft,.7);
  }

  p.xz=rotatePair(p.xz,camera.xy);
  p.yz=rotatePair(p.yz,camera.zw);
  float zoom=5.3/(5.3-p.z);
  vec2 pos=p.xy*zoom;
  if(framing.z>0.) {
    // Sample at the grain's rest position so ambient turbulence cannot
    // swap it onto a different trajectory halfway through a throw.
    anchor.xz=rotatePair(anchor.xz,camera.xy);
    anchor.yz=rotatePair(anchor.yz,camera.zw);
    vec2 homePos=anchor.xy*(5.3/(5.3-anchor.z));
    vec2 uv=.5+.5*(homePos*viewport.xy+vec2(0.,viewport.z));
    vec2 cell=clamp(uv*wakeGrid.xy-.5,vec2(0.),wakeGrid.xy-1.);
    float covered=texture2D(wakeMap,(cell+.5)*wakeGrid.zw+vec2(0.,.5)).r;
    vec4 wake=covered>0. ? wakeAt(cell) : vec4(0.);
    vec2 shift=wake.xy;
    float energy=wake.z, turn=wake.w;
    // Each grain has a stable affinity to its strand. Neighbours share the
    // same curl, but some lift away further and return along different arcs.
    vec3 strand=fract(pigment.z*vec3(73.53,137.53,49.19)+vec3(.17,.61,.8));
    float seed=fract(pigment.x*13.71);
    float scatter=ease((seed-.7)/.3);
    float lift=.07+.78*ease((strand.x-.16)*1.48)+.10*scatter+.055*seed+.20*ease(loose);
    vec2 grain=fract(vec2(pigment.x*17.73,home.z*47.31))
               +fract(vec2(pigment.y*241.44,pigment.x*62.79))-1.;
    vec2 offset=.12*curl+.14*vec2(f,m)+.275*(strand.yz-.5)+(.008+.14*scatter)*grain;
    // As a strand stretches, loose grains overtake the heavier core.
    float stretched=ease(dot(shift,shift)*32.);
    float fan=turn*mix(lift*(strand.z-.5),.53*(strand.z-.5)+.85*(lift-.51),stretched);
    pos+=(.105+.88*lift-.60*stretched*turn*fan)*shift + fan*vec2(-shift.y,shift.x)
      + lift*(energy*offset+.57*turn*vec2(-offset.y,offset.x));
    value*=1.+energy*(air ? .72 : .09);
  }
  float diameter=size*viewport.w*zoom*max(mod(primary,2.),framing.y)*(1.+.55*fringe);
  value*=1.+.34*fringe;
  float power=max(0.,value)*min(1.,diameter*diameter/3.24);
  float hue=clamp(tone,-1.,1.);
  light=power*(vec3(.969,.947,.999)+vec3(.225,-.106,-.134)*hue);
  softness=max(soft,1.-ease((diameter-1.)*.63));
  gl_Position=vec4(pos*viewport.xy+vec2(0.,viewport.z),0.,1.);
  gl_PointSize=max(1.8,diameter);
}
`;

export const fragment = `
precision mediump float;
varying vec3 light;
varying float softness;
void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float r=dot(q,q);
  float cover=1.-smoothstep(.19*(1.-softness),.8+.16*softness,r);
  gl_FragColor=vec4(light*mix(cover,cover*cover,.82*softness),1.);
}
`;

// One texel holds the four corners of a cell. Interpolation in the vertex
// shader avoids quantising each moving coordinate to the nearest 8-bit value.
export function textureData(field) {
  const values=Uint8Array.from(field, v=>Math.round((v+1.5)*85));
  const result=new Uint8Array(256*256*4);
  for(let i=0;i<values.length;i++) {
    const right=(i&0xff00)|((i+1)&255);
    result[i*4]=values[i];
    result[i*4+1]=values[right];
    result[i*4+2]=values[(i+256)&65535];
    result[i*4+3]=values[(right+256)&65535];
  }
  return result;
}

export function renderer(gl, {data,field}) {
  if(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)<2) {
    throw Error('Vertex texture sampling unavailable');
  }
  const program=gl.createProgram();
  function add(type,src) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  add(gl.VERTEX_SHADER,vertex);
  add(gl.FRAGMENT_SHADER,fragment);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);

  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
  const fields=Object.entries(attributes).map(([name,size])=>{
    const loc=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(loc);
    return {loc,size};
  });
  const tile=gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D,tile);
  for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D,param,gl.NEAREST);
  }
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,textureData(field));
  gl.uniform1i(gl.getUniformLocation(program,'field'),0);
  const wake=gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D,wake);
  for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D,param,gl.LINEAR);
  }
  for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D,param,gl.CLAMP_TO_EDGE);
  }
  gl.uniform1i(gl.getUniformLocation(program,'wakeMap'),1);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([128,128,0,128]));
  const locations={};
  gl.clearColor(0,0,0,1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  let stride=0,gridWidth=1,gridHeight=1;
  function bind(step) {
    if(step===stride) return;
    let offset=0;
    for(const {loc,size} of fields) {
      gl.vertexAttribPointer(loc,size,gl.FLOAT,false,STRIDE*step*4,offset);
      offset+=size*4;
    }
    stride=step;
  }
  return function draw(state) {
    const step=state.detail===0 ? 3 : 1;
    bind(step);
    if(state.wake) {
      const {w,pixels}=state.wake,h=state.wake.h*2;
      if(gridWidth!==w || gridHeight!==h) {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        gridWidth=w; gridHeight=h;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      }
    }
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for(const [name,value] of Object.entries(uniforms(state))) {
      locations[name] ??= gl.getUniformLocation(program,name);
      gl.uniform4fv(locations[name],value);
    }
    gl.drawArrays(gl.POINTS,0,Math.ceil(data.length/(STRIDE*step)));
  };
}
