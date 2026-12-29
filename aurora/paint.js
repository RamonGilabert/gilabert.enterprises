// Scatter only the green light into a fine upward veil. A small shared grid
// keeps the luminous shafts aligned with the dots in both renderers.
export function afterglow(w, h) {
  const width = Math.ceil(w / 3), height = Math.ceil(h / 5);
  const energy = new Float32Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const sx = width / w, sy = height / h;
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  function draw(points, vertical = 1) {
    const decay = vertical ? Math.exp(-1 / (height * .055 * vertical)) : 0;
    energy.fill(0);
    for (let i = 0; i < points.length; i += 6) {
      const green = points[i+3] - .8*points[i+2] - .5*points[i+4];
      if (green <= 0) continue;
      const x = points[i] * sx - .5, y = points[i+1] * sy - .5;
      if (x < 0 || x >= width-1 || y < 0 || y >= height-1) continue;
      const u = x|0, v = y|0, tx = x-u, ty = y-v;
      const k = points[i+5] * green / (green + 460);
      const j = v*width + u;
      energy[j] += k*(1-tx)*(1-ty);
      energy[j+1] += k*tx*(1-ty);
      energy[j+width] += k*(1-tx)*ty;
      energy[j+width+1] += k*tx*ty;
    }
    // An exponential falloff along each column gives bright folds a long,
    // feathered top without storing any light from the preceding forecast.
    for (let j = energy.length - width - 1; j >= 0; j--) energy[j] += decay * energy[j+width];
    for (let j = 0; j < energy.length; j++) {
      const e = energy[j];
      const light = e / (e + 5);
      pixels[j*4] = light * 5;
      pixels[j*4+1] = light * 89;
      pixels[j*4+2] = light * 47;
    }
    return pixels;
  }
  return {draw, width, height, pixels};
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

  // One point per drifting particle. Bright, nearby flecks have a wider
  // soft kernel. Both renderers use the same projected coordinates and light.
  const dots = program(`
    layout(location=0) in vec2 position;
    layout(location=1) in vec3 emission;
    layout(location=2) in float radius;
    uniform vec2 size;
    out vec2 center;
    out vec3 light;
    out float r;
    void main() {
      center = position + .5;
      light = emission / 255.;
      r = radius;
      gl_Position = vec4(center / size * 2. - 1., 0., 1.);
      gl_PointSize = 2. * ceil(r);
    }`, `
    in vec2 center;
    in vec3 light;
    in float r;
    out vec4 color;
    void main() {
      vec2 d = gl_FragCoord.xy - center;
      vec2 w = max(vec2(0.), 1. - abs(d));
      float a = max(0., 1. - dot(d, d) / (r*r));
      color = vec4(light * (r == 1. ? w.x * w.y : a * a), 1.);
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
    uniform sampler2D rays;
    out vec4 color;
    void main() {
      vec3 light = textureLod(sky, uv, 0.).rgb;
      light += textureLod(sky, uv, 3.1).rgb * .72;
      light += textureLod(sky, uv, 5.4).rgb * .66;
      light += texture(rays, uv).rgb;
      color = vec4(light, 1.);
    }`);
  gl.useProgram(glow);
  gl.uniform1i(gl.getUniformLocation(glow, 'rays'), 1);
  const veil = gl.createTexture();
  let rays;
  const size = gl.getUniformLocation(dots, 'size');
  const buffer = gl.createBuffer();
  const framebuffer = gl.createFramebuffer();
  gl.disable(gl.DITHER);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 8);
  gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 20);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  function resize(w, h) {
    rays = afterglow(w, h);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, veil);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, rays.width, rays.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, w, h);
    gl.useProgram(dots);
    gl.uniform2f(size, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Framebuffer');
  }
  function draw(points, vertical) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.useProgram(dots);
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STREAM_DRAW);
    gl.drawArrays(gl.POINTS, 0, points.length / 6);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, rays.width, rays.height, gl.RGBA, gl.UNSIGNED_BYTE, rays.draw(points, vertical));
    gl.activeTexture(gl.TEXTURE0);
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
  const veil = document.createElement('canvas');
  const shafts = veil.getContext('2d');
  const black = new Uint32Array(Uint8Array.of(0, 0, 0, 255).buffer)[0];
  let frame, pixels, rgba, w, h, rays, image;
  function resize(width, height) {
    w = width;
    h = height;
    rays = afterglow(w, h);
    veil.width = rays.width;
    veil.height = rays.height;
    image = new ImageData(rays.pixels, rays.width, rays.height);
    fog.width = Math.max(1, Math.round(w / 9));
    fog.height = Math.max(1, Math.round(h / 9));
    halo.width = Math.max(1, Math.round(w / 36));
    halo.height = Math.max(1, Math.round(h / 36));
    frame = ctx.createImageData(w, h);
    pixels = frame.data;
    rgba = new Uint32Array(pixels.buffer);
  }

  function add(i, k, r, g, b) {
    pixels[i] += k*r;
    pixels[i+1] += k*g;
    pixels[i+2] += k*b;
  }

  function draw(points, vertical) {
    rgba.fill(black);
    for (let i = 0; i < points.length; i += 6) {
      const x = points[i], y = points[i+1], r = points[i+2], g = points[i+3], b = points[i+4], radius = points[i+5];
      if (x < radius || y < radius || x >= w-radius || y >= h-radius) continue;
      if (radius === 1) {
        const u = x | 0, v = y | 0;
        const tx = x-u, ty = y-v;
        const j = (v*w + u) * 4;
        add(j, (1-tx)*(1-ty), r, g, b);
        add(j+4, tx*(1-ty), r, g, b);
        add(j+w*4, (1-tx)*ty, r, g, b);
        add(j+w*4+4, tx*ty, r, g, b);
      } else {
        for (let v = Math.ceil(y-radius); v < y+radius; v++) {
          for (let u = Math.ceil(x-radius); u < x+radius; u++) {
            const weight = 1 - ((x-u)**2 + (y-v)**2) / (radius*radius);
            if (weight > 0) add((v*w + u)*4, weight*weight, r, g, b);
          }
        }
      }
    }
    ctx.putImageData(frame, 0, 0);
    haze.imageSmoothingQuality = 'medium';
    haze.drawImage(canvas, 0, 0, fog.width, fog.height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = .72;
    ctx.drawImage(fog, 0, 0, w, h);
    diffuse.imageSmoothingQuality = 'medium';
    diffuse.drawImage(fog, 0, 0, halo.width, halo.height);
    ctx.globalAlpha = .66;
    ctx.drawImage(halo, 0, 0, w, h);
    ctx.globalAlpha = 1;
    rays.draw(points, vertical);
    shafts.putImageData(image, 0, 0);
    ctx.drawImage(veil, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  return {draw, resize};
}
