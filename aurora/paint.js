// One row of the atlas describes a strand. Each texel stores a height fraction
// and its RGB emission. Both drawing paths use exactly the same samples.
const steps = 32;
const rows = 512;
const grains = new Float32Array(rows * steps * 4);
for (let row = 0; row < rows; row++) {
  for (let i = 0; i < steps; i++) {
    const f = (row / rows + i * .618034) % 1;
    const k = .35 + 2.4 * f * f;
    const tip = Math.max(0, (f - .76) * 4.1);
    const j = (row * steps + i) * 4;
    grains[j] = f;
    grains[j+1] = k * (52 + 180 * tip);
    grains[j+2] = k * (405 - 283 * tip);
    grains[j+3] = k * (213 + 258 * tip);
  }
}

export function hardware(gl) {
  function program(vertex, fragment) {
    const result = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + source);
      gl.compileShader(shader);
      gl.attachShader(result, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(result));
    return result;
  }

  const dots = program(`
    layout(location=0) in vec2 base;
    layout(location=1) in vec3 value;
    layout(location=2) in float row;
    uniform vec2 size;
    uniform bool rising;
    uniform highp sampler2D palette;
    out vec2 center;
    out vec3 light;
    void main() {
      center = base + .5;
      light = value;
      if (rising) {
        vec4 grain = texelFetch(palette, ivec2(gl_VertexID, int(row)), 0);
        center += grain.x * value.xy;
        light = grain.yzw * value.z;
      }
      gl_Position = vec4(center / size * 2. - 1., 0., 1.);
      gl_PointSize = 2.;
    }`, `
    in vec2 center;
    in vec3 light;
    out vec4 color;
    void main() {
      vec2 weight = max(vec2(0.), 1. - abs(center - gl_FragCoord.xy));
      color = vec4(light * (weight.x * weight.y / 255.), 1.);
    }`);
  const glow = program(`
    out vec2 uv;
    void main() {
      vec2 p = vec2(gl_VertexID == 1 ? 2. : 0., gl_VertexID == 2 ? 2. : 0.);
      gl_Position = vec4(p * 2. - 1., 0., 1.);
      uv = vec2(p.x, 1. - p.y);
    }`, `
    in vec2 uv;
    uniform sampler2D sky;
    out vec4 color;
    void main() {
      vec3 light = textureLod(sky, uv, 0.).rgb;
      light += textureLod(sky, uv, 3.2).rgb * .66;
      light += textureLod(sky, uv, 5.2).rgb * .6;
      color = vec4(light, 1.);
    }`);
  const size = gl.getUniformLocation(dots, 'size');
  const rising = gl.getUniformLocation(dots, 'rising');
  const base = gl.createBuffer(), rays = gl.createBuffer();
  const framebuffer = gl.createFramebuffer();
  gl.disable(gl.DITHER);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, steps, rows, 0, gl.RGBA, gl.FLOAT, grains);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.useProgram(dots);
  gl.uniform1i(gl.getUniformLocation(dots, 'palette'), 1);
  gl.activeTexture(gl.TEXTURE0);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  function resize(w, h) {
    gl.viewport(0, 0, w, h);
    gl.useProgram(dots);
    gl.uniform2f(size, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Framebuffer');
  }
  function attribute(index, count, stride, offset, divisor) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, count, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(index, divisor);
  }
  function draw(ground, changed, columns, count) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.useProgram(dots);
    gl.uniform1i(rising, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, base);
    if (changed) gl.bufferData(gl.ARRAY_BUFFER, ground, gl.DYNAMIC_DRAW);
    attribute(0, 2, 5, 0, 0);
    attribute(1, 3, 5, 2, 0);
    gl.disableVertexAttribArray(2);
    gl.drawArrays(gl.POINTS, 0, ground.length / 5);

    if (count) {
      gl.uniform1i(rising, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, rays);
      gl.bufferData(gl.ARRAY_BUFFER, columns, gl.STREAM_DRAW, 0, count);
      attribute(0, 2, 6, 0, 1);
      attribute(1, 3, 6, 2, 1);
      attribute(2, 1, 6, 5, 1);
      gl.drawArraysInstanced(gl.POINTS, 0, steps, count / 6);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(glow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {resize, draw};
}

// Canvas fallback for devices without accelerated WebGL 2.
export function software(canvas) {
  const ctx = canvas.getContext('2d', {alpha: false});
  const fog = document.createElement('canvas');
  const haze = fog.getContext('2d');
  const halo = document.createElement('canvas');
  const diffuse = halo.getContext('2d');
  let frame, pixels, w, h, terrain;
  function resize(width, height) {
    w = width;
    h = height;
    fog.width = Math.max(1, Math.round(w / 9));
    fog.height = Math.max(1, Math.round(h / 9));
    halo.width = Math.max(1, Math.round(w / 36));
    halo.height = Math.max(1, Math.round(h / 36));
    frame = ctx.createImageData(w, h);
    pixels = frame.data;
    terrain = new Uint8ClampedArray(pixels.length);
  }

  // Distribute each grain's light across its four nearest pixels. Additive
  // blending keeps fine points visible through the translucent curtains.
  function point(x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= w-1 || y >= h-1) return;
    const u = x | 0, v = y | 0;
    const tx = x-u, ty = y-v;
    let k = (v * w + u) * 4;
    const a = (1-tx)*(1-ty), c = tx*(1-ty), d = (1-tx)*ty, f = tx*ty;
    pixels[k] += a*r; pixels[k+1] += a*g; pixels[k+2] += a*b;
    pixels[k+4] += c*r; pixels[k+5] += c*g; pixels[k+6] += c*b;
    k += w*4;
    pixels[k] += d*r; pixels[k+1] += d*g; pixels[k+2] += d*b;
    pixels[k+4] += f*r; pixels[k+5] += f*g; pixels[k+6] += f*b;
  }

  function draw(ground, changed, columns, count) {
    if (changed) {
      pixels.fill(0);
      for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      for (let i = 0; i < ground.length; i += 5) {
        point(ground[i], ground[i+1], ground[i+2], ground[i+3], ground[i+4]);
      }
      terrain.set(pixels);
    } else {
      pixels.set(terrain);
    }
    for (let i = 0; i < count; i += 6) {
      const x = columns[i], y = columns[i+1], dx = columns[i+2], dy = columns[i+3];
      const k = columns[i+4], row = columns[i+5] * steps * 4;
      for (let j = row; j < row + steps * 4; j += 4) {
        const f = grains[j];
        point(x + f*dx, y + f*dy, k * grains[j+1], k * grains[j+2], k * grains[j+3]);
      }
    }
    ctx.putImageData(frame, 0, 0);
    haze.imageSmoothingQuality = 'medium';
    haze.drawImage(canvas, 0, 0, fog.width, fog.height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = .66;
    ctx.drawImage(fog, 0, 0, w, h);
    diffuse.imageSmoothingQuality = 'medium';
    diffuse.drawImage(fog, 0, 0, halo.width, halo.height);
    ctx.globalAlpha = .6;
    ctx.drawImage(halo, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  return {draw, resize};
}
