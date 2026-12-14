// Each sprite encloses a circular disc. Measure the edge in device pixels
// from the actual center, independent of hardware point-size rounding.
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
    layout(location=3) in float softness;
    uniform vec4 camera;
    uniform vec4 pixels;
    uniform float elapsed;
    uniform vec3 viewport;
    out vec4 disc;
    out float intensity;
    void main() {
      vec3 point=position;
      if(elapsed < ${duration.toFixed(1)}) {
        float start=origin.w;
        if(elapsed<=start) {
          gl_Position=vec4(2.,2.,0.,1.);
          gl_PointSize=1.;
          disc=vec4(0.);
          intensity=0.;
          return;
        }
        float u=smoothstep(0.,1.,(elapsed-start)*origin.z);
        point.xy+=(1.-u)*origin.xy;
        point.z*=u;
      }
      vec2 sizeLight=gl_VertexID < ${tree.N} ? pixels.xy : pixels.zw;
      float r=paint.y*sizeLight.x;
      float area=2.*r*r;
      // Widen selected discs and their falloff together. Preserve integrated
      // brightness so the white branches retain their contrast.
      float blur=softness*viewport.z;
      float radius=sqrt(area+.20+.75*blur);
      float edge=sqrt(.3844+1.25*blur);
      intensity=paint.x*point.z*sizeLight.y*area/(area+.277+blur);
      vec2 ndc=(point.xy-camera.xy)*camera.zw;
      gl_Position=vec4(ndc,0.,1.);
      disc=vec4((ndc*.5+.5)*viewport.xy,radius,edge);
      gl_PointSize=ceil(2.*(radius+edge));
    }`);
  const fs=shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in float intensity;
    in vec4 disc;
    out vec4 frag;
    void main() {
      float distanceToEdge=length(gl_FragCoord.xy-disc.xy)-disc.z;
      if(distanceToEdge>=disc.w) discard;
      float coverage=1.-smoothstep(-disc.w,disc.w,distanceToEdge);
      frag=vec4(vec3(intensity*coverage),1.);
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
  const viewport=gl.getUniformLocation(program,'viewport');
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
  bind(3,1,tree.softness,gl.STATIC_DRAW);
  let seeds=null;
  const pose=bind(0,3,positions.byteLength,gl.STREAM_DRAW);
  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  gl.clearColor(0,0,0,1);
  return function draw(view) {
    const {width,height,unit,radius,power,midX,midY,intro}=view;
    gl.viewport(0,0,width,height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform3f(viewport,width,height,view.dpr*view.dpr);
    gl.uniform4f(camera,midX,midY,2*unit/width,2*unit/height);
    gl.uniform4f(pixels,radius,power,view.skyRadius,view.skyPower);
    gl.uniform1f(elapsed,intro);
    if(intro<duration) {
      if(!seeds) seeds=bind(2,4,makeOrigins(),gl.STATIC_DRAW);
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
