// Analytic, soft-edged points. Keep the sharp core and the dimmer shoulder
// separate so the smallest flecks stay visible on a high density display.
function gpuRenderer(gl) {
  function shader(type,src) {
    const sh=gl.createShader(type);
    gl.shaderSource(sh,src); gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh));
    return sh;
  }
  const program=gl.createProgram();
  gl.attachShader(program,shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 paint;
    layout(location=2) in vec2 motion;
    uniform vec4 camera;
    uniform vec2 pixels;
    uniform float haze;
    out float intensity;
    out vec2 across;
    void main() {
      gl_Position=vec4((position.xy-camera.xy)*camera.zw,0.,1.);
      float r = paint.y*pixels.x;
      float sigma = sqrt(r*r+0.085);
      across=motion.yx*(pixels.x/sigma);
      float stretch=sqrt(1.+dot(across,across));
      gl_PointSize = 6.*sigma*stretch;
      intensity = paint.x*position.z*pixels.y*(r*r/(sigma*sigma))*min(1.,1.19/stretch);
      if(haze > 0.0) {
        across=vec2(0.);
        gl_PointSize = pixels.x*29.0;
        intensity = min(.74,position.z*paint.x*paint.y*paint.y)*haze;
      }
    }`));
  gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in float intensity;
    in vec2 across;
    out vec4 frag;
    void main() {
      vec2 p=gl_PointCoord-0.5;
      float crossDistance=dot(p,across);
      float d=dot(p,p)+crossDistance*crossDistance;
      float profile=exp(-18.*d)+.039*exp(-8.08*d);
      frag=vec4(vec3(intensity*profile),1.);
    }`));
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const camera=gl.getUniformLocation(program,'camera');
  const pixels=gl.getUniformLocation(program,'pixels');
  const haze=gl.getUniformLocation(program,'haze');
  const hazeIds=[];
  for(let n=0; n<tree.N; n+=19) if(tree.style[n*2]*tree.style[n*2+1]>.143) hazeIds.push(n);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(hazeIds),gl.STATIC_DRAW);
  function bind(index,n,array,usage) {
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,array,usage);
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index,n,gl.FLOAT,false,0,0);
    return buffer;
  }
  bind(1,2,tree.style,gl.STATIC_DRAW);
  const motion=bind(2,2,exposure,gl.DYNAMIC_DRAW);
  const pose=bind(0,3,positions,gl.DYNAMIC_DRAW);
  gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  gl.clearColor(0,0,0,1);
  return function draw(view) {
    const {width,height,unit,radius,power,midX,midY}=view;
    gl.viewport(0,0,width,height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(camera,midX,midY,2*unit/width,2*unit/height);
    gl.uniform2f(pixels,radius,power);
    gl.bindBuffer(gl.ARRAY_BUFFER,motion);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,exposure,0,tree.bedStart*2);
    gl.bindBuffer(gl.ARRAY_BUFFER,pose);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,positions,0,view.count*3);
    gl.uniform1f(haze,0);
    gl.drawArrays(gl.POINTS,0,view.count);
    gl.uniform1f(haze,.205);
    gl.drawElements(gl.POINTS,hazeIds.length,gl.UNSIGNED_INT,0);
  };
}
