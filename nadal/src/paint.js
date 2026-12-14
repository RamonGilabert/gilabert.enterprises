// Render one additive layer of well-defined points. The core has a
// subpixel antialiasing floor, without a second, defocused halo pass.
function gpuRenderer(gl) {
  function shader(type,src) {
    const sh=gl.createShader(type);
    gl.shaderSource(sh,src);
    gl.compileShader(sh);
    return sh;
  }
  const program=gl.createProgram();
  const vs=shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 paint;
    layout(location=2) in vec4 origin;
    uniform vec4 camera;
    uniform vec4 pixels;
    uniform vec4 drift;
    uniform float elapsed;
    out float intensity;
    void main() {
      vec3 point=position;
      if(elapsed < ${duration.toFixed(1)}) {
        float start=origin.w;
        if(elapsed<=start) {
          gl_Position=vec4(2.,2.,0.,1.);
          gl_PointSize=1.;
          intensity=0.;
          return;
        }
        if(gl_VertexID < ${tree.N}) {
          float arc=origin.z;
          float u=smoothstep(start,2.09+start*1.14+arc*.35,elapsed);
          vec2 offset=origin.xy*drift.xy+camera.xy-position.xy+drift.zw*vec2(1.+arc,arc);
          point.xy+=(1.-u)*(offset+vec2(-offset.y,offset.x)*u*(.36+.89*arc));
          float glow=.038+.64*smoothstep(.84,1.,abs(arc));
          point.z=mix(glow,point.z,smoothstep(.08,.96,u));
        }
        point.z*=smoothstep(start,start+1.08,elapsed);
      }
      vec2 sizeLight=gl_VertexID < ${tree.N} ? pixels.xy : pixels.zw;
      float r=paint.y*sizeLight.x;
      float variance=r*r+.072;
      intensity=paint.x*point.z*sizeLight.y*r*r/variance;
      gl_Position=vec4((point.xy-camera.xy)*camera.zw,0.,1.);
      gl_PointSize=5.6*sqrt(variance);
    }`);
  const fs=shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in float intensity;
    out vec4 frag;
    void main() {
      vec2 p=gl_PointCoord-0.5;
      float d=dot(p,p);
      frag=vec4(vec3(intensity*exp(-15.68*d)),1.);
    }`);
  gl.attachShader(program,vs); gl.attachShader(program,fs);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    throw Error(gl.getShaderInfoLog(vs)||gl.getShaderInfoLog(fs)||gl.getProgramInfoLog(program));
  }
  gl.deleteShader(vs); gl.deleteShader(fs);
  gl.useProgram(program);
  const camera=gl.getUniformLocation(program,'camera');
  const pixels=gl.getUniformLocation(program,'pixels');
  const drift=gl.getUniformLocation(program,'drift');
  const elapsed=gl.getUniformLocation(program,'elapsed');
  function bind(index,n,array,usage) {
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,array,usage);
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index,n,gl.FLOAT,false,0,0);
    return buffer;
  }
  bind(1,2,tree.style,gl.STATIC_DRAW);
  let seeds=null;
  const pose=bind(0,3,positions.byteLength,gl.STREAM_DRAW);
  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  gl.clearColor(0,0,0,1);
  return function draw(view) {
    const {width,height,unit,radius,power,midX,midY,intro}=view;
    gl.viewport(0,0,width,height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(camera,midX,midY,2*unit/width,2*unit/height);
    gl.uniform4f(pixels,radius,power,view.skyRadius,view.skyPower);
    gl.uniform1f(elapsed,intro);
    if(intro<duration) {
      if(!seeds) seeds=bind(2,4,makeOrigins(),gl.STATIC_DRAW);
      gl.uniform4f(drift,width/unit+340,height/unit+340,sin(intro*.83)*62,sin(intro*.66)*38);
    } else if(seeds) {
      gl.disableVertexAttribArray(2);
      gl.deleteBuffer(seeds);
      seeds=null;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,pose);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,positions,0,view.count*3);
    gl.drawArrays(gl.POINTS,0,view.count);
  };
}
