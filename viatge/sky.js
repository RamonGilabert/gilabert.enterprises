(() => {
  'use strict';
  const canvas = document.getElementById('sky');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = matchMedia('(pointer: coarse)');
  const gl = canvas.getContext('webgl', {
    alpha: false, antialias: false, depth: false, stencil: false,
    preserveDrawingBuffer: false, powerPreference: 'low-power'
  });
  if (!gl) { canvas.hidden = true; return; }

  const vertexSource = `
    attribute vec2 a_position;
    void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
  `;
  const fieldSource = `
    precision highp float;
    uniform vec2 u_resolution;
    uniform vec2 u_texel;
    uniform float u_time;
    uniform float u_delta;
    uniform sampler2D u_previous;
    uniform vec4 u_strokes[4];
    uniform vec4 u_ink;
    float readField(vec2 uv) { return dot(texture2D(u_previous, uv).rg, vec2(1.0, 1.0 / 255.0)); }
    vec2 packField(float value) {
      vec2 p = fract(clamp(value, 0.0, 0.985) * vec2(1.0, 255.0));
      p.x -= p.y / 255.0;
      return p;
    }
    void main() {
      vec2 uv = gl_FragCoord.xy / u_resolution;
      vec2 metric = vec2(u_resolution.x / u_resolution.y, 1.0);
      float t = u_time * 0.16;
      // Low-resolution advection turns a drawn line into a drifting veil.
      vec2 flow = vec2(
        sin(uv.y * 8.0 + t) + 0.45 * cos(uv.x * 7.0 - t * 0.7),
        0.85 + 0.55 * sin(uv.x * 8.0 + t * 0.8)
      ) * vec2(0.009 / metric.x, 0.010);
      vec2 back = clamp(uv - flow * u_delta, u_texel, 1.0 - u_texel);
      float center = readField(back);
      float neighbours = (readField(back + vec2(u_texel.x, 0.0))
        + readField(back - vec2(u_texel.x, 0.0))
        + readField(back + vec2(0.0, u_texel.y))
        + readField(back - vec2(0.0, u_texel.y))) * 0.25;
      float field = max(0.0, mix(center, neighbours, min(u_delta * 4.0, 0.25))
        * exp(-u_delta * 0.54) - u_delta * 0.0007);
      for (int i = 0; i < 4; i++) {
        if (u_ink[i] > 0.0) {
          vec2 a = u_strokes[i].xy * metric;
          vec2 b = u_strokes[i].zw * metric;
          vec2 ab = b - a;
          float along = clamp(dot(uv * metric - a, ab) / max(dot(ab, ab), 0.000001), 0.0, 1.0);
          vec2 offset = uv * metric - mix(a, b, along);
          float distance2 = dot(offset, offset);
          float core = exp(-distance2 / 0.000030) * 0.38;
          float glow = exp(-distance2 / 0.00055) * 0.12;
          field += (core + glow) * u_ink[i];
        }
      }
      gl_FragColor = vec4(packField(field), 0.0, 1.0);
    }
  `;
  const skySource = `
    precision highp float;
    uniform vec2 u_resolution;
    uniform vec2 u_trailTexel;
    uniform float u_time;
    uniform sampler2D u_trail;
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
    }
    float fbm(vec2 p) {
      float f = 0.64 * noise(p);
      p = mat2(1.68, 1.26, -1.26, 1.68) * p + 2.7;
      return f + 0.36 * noise(p);
    }
    float gaussian(float v) { return exp(-v * v); }
    float lightAt(vec2 uv) { return dot(texture2D(u_trail, uv).rg, vec2(1.0, 1.0 / 255.0)); }
    void main() {
      vec2 uv = gl_FragCoord.xy / u_resolution;
      float aspect = u_resolution.x / u_resolution.y;
      vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
      float t = u_time * 0.17;
      float light = lightAt(uv);
      vec2 gradient = vec2(lightAt(uv + vec2(u_trailTexel.x * 3.0, 0.0)),
        lightAt(uv + vec2(0.0, u_trailTexel.y * 3.0))) - light;
      p += vec2(gradient.y, -gradient.x) * 0.065;
      p.y -= light * 0.018;
      float x = p.x, y = p.y;

      float large = fbm(vec2(x * 0.70 + t * 0.21, y * 0.68 - t * 0.15));
      float folds = noise(vec2(x * 1.18 - t * 0.24, t * 0.18 + 4.0));
      float center = -0.045 + 0.12 * sin(x * 1.45 + t * 0.65)
        + 0.065 * sin(x * 3.2 - t * 0.40 + 1.2) + (folds - 0.5) * 0.13;
      float d = y - center;
      float drift = noise(vec2(x * 1.45 + t * 0.22, y * 1.2 + 7.0));
      float width = mix(0.055, 0.20, smoothstep(-0.02, 0.10, d)) + 0.018 * drift;
      float veil = gaussian(d / width);
      float halo = gaussian((d - 0.035) / 0.29);
      float crest = gaussian((d + 0.026) / 0.025);
      float silk = fbm(vec2(x * 7.2 + 0.75 * large + t * 0.28, y * 1.4 - t * 0.25));
      float body = 0.50 + 0.70 * silk;
      float breath = 0.88 + 0.12 * sin(t * 0.92);
      float hue = 0.5 + 0.5 * sin(x * 1.65 - 0.65 + large * 0.9 + t * 0.24);
      vec3 jade = vec3(0.12, 0.37, 0.29);
      vec3 blue = vec3(0.115, 0.205, 0.37);
      vec3 violet = vec3(0.28, 0.16, 0.355);
      vec3 tint = mix(jade, blue, smoothstep(0.22, 0.90, hue));
      tint = mix(tint, violet, smoothstep(0.52, 0.95, drift) * 0.55);
      vec3 color = mix(vec3(0.018, 0.029, 0.050), vec3(0.030, 0.046, 0.070), 1.0 - uv.y);
      color += vec3(0.016, 0.028, 0.036) * (large - 0.2);
      color += tint * veil * body * 0.66 * breath;
      color += mix(jade, blue, 0.3) * halo * 0.11;
      color += mix(jade, violet, hue) * crest * 0.12;

      // Independently travelling ribbons keep the sky alive without input.
      for (int i = 0; i < 3; i++) {
        float k = float(i);
        float path = -0.21 + k * 0.17
          + 0.11 * sin(x * (1.6 + k * 0.32) + t * (0.75 - k * 0.12) + k * 2.2)
          + 0.035 * sin(x * 4.1 - t * 0.64 + k * 1.7);
        float phase = 0.5 + 0.5 * sin(x * 2.0 - t * (1.25 + k * 0.2) + k * 2.5);
        float pulse = phase * phase * phase;
        float spread = 0.012 + 0.006 * sin(x * 2.6 + t * 0.5 + k);
        float ribbon = gaussian((y - path) / spread);
        float aura = gaussian((y - path - 0.016) / 0.070);
        vec3 ribbonTint = mix(jade, violet, 0.5 + 0.5 * sin(k * 2.1 + t * 0.19 + x));
        color += ribbonTint * (ribbon * 0.19 + aura * 0.17) * (0.13 + pulse * 0.87);
      }

      vec3 gestureTint = mix(vec3(0.30, 0.80, 0.65), vec3(0.47, 0.43, 0.83),
        0.5 + 0.5 * sin(x * 2.2 + t * 0.23));
      color += gestureTint * light * 1.05;
      float vignette = 1.0 - 0.29 * smoothstep(0.25, 0.85, length((uv - 0.5) * vec2(1.1, 1.0)));
      color *= vignette;
      color = 1.0 - exp(-color * 1.08);
      color += (hash(gl_FragCoord.xy + 13.7) - 0.5) / 255.0;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  let skyProgram, fieldProgram, skyUniforms, fieldUniforms, vertexBuffer;
  let targets = [], targetIndex = 0, fieldWidth = 0, fieldHeight = 0;
  let frame = 0, lastTick = 0, lastDraw = 0, accumulator = 0, time = 12;
  let paused = false, lost = false, inView = true, trailRemaining = 0;
  let quality = 1, frameAverage = 16.7, slowFrames = 0;
  let pointCount = 0, pointerReady = false, anchorX = 0.5, anchorY = 0.5;
  let pointerX = 0.5, pointerY = 0.5;
  const points = new Float32Array(256);
  const strokes = new Float32Array(16);
  const ink = new Float32Array(4);
  const bounds = { width: 1, height: 1 };
  const frameInterval = 1 / 60;

  function compile(type, source) {
    const shader = gl.createShader(type);
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    gl.shaderSource(shader, precision && precision.precision ? source : source.replace('highp', 'mediump'));
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader); gl.deleteShader(shader); throw new Error(message);
    }
    return shader;
  }
  function link(source) {
    const program = gl.createProgram();
    const vs = compile(gl.VERTEX_SHADER, vertexSource), fs = compile(gl.FRAGMENT_SHADER, source);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, 'a_position'); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
  }
  function locations(program, names) {
    const result = {};
    for (const name of names) result[name] = gl.getUniformLocation(program, name);
    return result;
  }
  function initialize() {
    skyProgram = link(skySource); fieldProgram = link(fieldSource);
    skyUniforms = locations(skyProgram, ['u_resolution', 'u_time', 'u_trail', 'u_trailTexel']);
    fieldUniforms = locations(fieldProgram, ['u_resolution', 'u_texel', 'u_time', 'u_delta', 'u_previous', 'u_strokes[0]', 'u_ink']);
    vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.DITHER);
    gl.activeTexture(gl.TEXTURE0); gl.clearColor(0, 0, 0, 0);
  }
  function makeTarget(width, height) {
    const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Trail framebuffer unavailable');
    gl.clear(gl.COLOR_BUFFER_BIT);
    return {texture, framebuffer};
  }
  function resetTargets(width, height) {
    for (const target of targets) { gl.deleteTexture(target.texture); gl.deleteFramebuffer(target.framebuffer); }
    targets = [makeTarget(width, height), makeTarget(width, height)];
    fieldWidth = width; fieldHeight = height; targetIndex = 0;
    trailRemaining = 0; pointCount = 0; pointerReady = false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function resize() {
    if (lost) return;
    const rect = canvas.getBoundingClientRect();
    bounds.width = Math.max(1, rect.width); bounds.height = Math.max(1, rect.height);
    const budget = coarsePointer.matches ? 520000 : 950000;
    const ratio = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(budget / (bounds.width * bounds.height))) * quality;
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    // A 512px field preserves long-lived strokes with a fraction of the fill cost.
    const fieldScale = Math.min(1, 512 / Math.max(bounds.width, bounds.height));
    const fw = Math.max(1, Math.round(bounds.width * fieldScale)), fh = Math.max(1, Math.round(bounds.height * fieldScale));
    if (fw !== fieldWidth || fh !== fieldHeight || targets.length !== 2) resetTargets(fw, fh);
    draw();
  }
  function collectStrokes() {
    ink.fill(0);
    if (!pointCount) return false;
    let deposited = false;
    const count = Math.min(4, pointCount), aspect = bounds.width / bounds.height;
    for (let i = 0; i < count; i++) {
      const end = Math.floor((i + 1) * pointCount / count) - 1;
      const x = points[end * 2], y = points[end * 2 + 1];
      const distance = Math.hypot((x - anchorX) * aspect, y - anchorY);
      const index = i * 4;
      strokes[index] = anchorX; strokes[index + 1] = anchorY;
      strokes[index + 2] = x; strokes[index + 3] = y;
      ink[i] = distance > 0.00015 ? Math.min(0.95, 0.42 + distance * 7) : 0;
      if (ink[i] > 0) deposited = true;
      anchorX = x; anchorY = y;
    }
    pointCount = 0;
    if (deposited) trailRemaining = 8.5;
    return deposited;
  }
  function updateField(delta) {
    const source = targets[targetIndex], destination = targets[1 - targetIndex];
    gl.useProgram(fieldProgram); gl.bindFramebuffer(gl.FRAMEBUFFER, destination.framebuffer);
    gl.viewport(0, 0, fieldWidth, fieldHeight); gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.uniform1i(fieldUniforms.u_previous, 0);
    gl.uniform2f(fieldUniforms.u_resolution, fieldWidth, fieldHeight);
    gl.uniform2f(fieldUniforms.u_texel, 1 / fieldWidth, 1 / fieldHeight);
    gl.uniform1f(fieldUniforms.u_time, time);
    gl.uniform1f(fieldUniforms.u_delta, delta);
    gl.uniform4fv(fieldUniforms['u_strokes[0]'], strokes); gl.uniform4fv(fieldUniforms.u_ink, ink);
    gl.drawArrays(gl.TRIANGLES, 0, 3); targetIndex = 1 - targetIndex;
  }
  function clearField() {
    for (const target of targets) { gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer); gl.clear(gl.COLOR_BUFFER_BIT); }
  }
  function draw() {
    if (lost || !targets.length) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(skyProgram); gl.bindTexture(gl.TEXTURE_2D, targets[targetIndex].texture);
    gl.uniform1i(skyUniforms.u_trail, 0); gl.uniform1f(skyUniforms.u_time, time);
    gl.uniform2f(skyUniforms.u_resolution, canvas.width, canvas.height);
    gl.uniform2f(skyUniforms.u_trailTexel, 1 / fieldWidth, 1 / fieldHeight);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function schedule() {
    if (!frame && !lost && inView && !document.hidden && (!paused || trailRemaining > 0 || pointCount)) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    if (lost || !inView || document.hidden) return;
    const elapsed = lastTick ? Math.min((now - lastTick) / 1000, 0.05) : frameInterval;
    lastTick = now; accumulator += elapsed;
    if (accumulator < frameInterval - 0.0005) { schedule(); return; }
    const delta = lastDraw ? Math.min((now - lastDraw) / 1000, 0.05) : frameInterval;
    lastDraw = now;
    accumulator = Math.max(0, accumulator - frameInterval) % frameInterval;
    if (!paused) time += delta * (reducedMotion.matches ? 0.25 : 1);
    collectStrokes();
    if (trailRemaining > 0) {
      updateField(delta); trailRemaining = Math.max(0, trailRemaining - delta);
      if (trailRemaining === 0) clearField();
    }
    frameAverage = frameAverage * 0.97 + elapsed * 1000 * 0.03;
    if (frameAverage > 25) slowFrames++; else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 90 && quality > 0.65) { quality = Math.max(0.65, quality * 0.85); slowFrames = 0; resize(); }
    draw(); schedule();
  }
  function move(x, y) {
    if (!pointerReady) { anchorX = x; anchorY = y; pointCount = 0; pointerReady = true; }
    pointerX = x; pointerY = y;
    const i = Math.min(pointCount, 127);
    points[i * 2] = x; points[i * 2 + 1] = y; pointCount = Math.min(pointCount + 1, 128);
    schedule();
  }
  function onPointer(event) {
    if (!event.isPrimary || (event.pointerType === 'touch' && !canvas.hasPointerCapture(event.pointerId))) return;
    const rect = canvas.getBoundingClientRect();
    move(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height)));
  }
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    pointerReady = false; canvas.setPointerCapture(event.pointerId); onPointer(event);
  });
  canvas.addEventListener('pointermove', onPointer, {passive: true});
  canvas.addEventListener('pointerup', event => {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (event.pointerType !== 'mouse') pointerReady = false;
  });
  canvas.addEventListener('pointercancel', () => { pointerReady = false; });
  canvas.addEventListener('pointerleave', event => { if (!canvas.hasPointerCapture(event.pointerId)) pointerReady = false; });
  // Keyboard access stays available without visible controls.
  canvas.addEventListener('keydown', event => {
    if (event.code === 'Space') { event.preventDefault(); paused = !paused; lastTick = 0; lastDraw = 0; schedule(); }
    const dx = event.key === 'ArrowLeft' ? -0.025 : event.key === 'ArrowRight' ? 0.025 : 0;
    const dy = event.key === 'ArrowDown' ? -0.025 : event.key === 'ArrowUp' ? 0.025 : 0;
    if (dx || dy) {
      event.preventDefault(); pointerReady = true;
      move(Math.max(0.02, Math.min(0.98, pointerX + dx)), Math.max(0.02, Math.min(0.98, pointerY + dy)));
    }
  });
  function suspend() { cancelAnimationFrame(frame); frame = 0; lastTick = 0; lastDraw = 0; accumulator = 0; }
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else schedule(); });
  new IntersectionObserver(entries => { inView = entries[0].isIntersecting; if (!inView) suspend(); else schedule(); }).observe(canvas);
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; suspend(); });
  canvas.addEventListener('webglcontextrestored', () => {
    try { targets = []; fieldWidth = 0; fieldHeight = 0; initialize(); lost = false; resize(); schedule(); }
    catch (error) { console.error('Unable to restore sky:', error); canvas.hidden = true; }
  });
  try {
    initialize(); resize(); new ResizeObserver(resize).observe(canvas); schedule();
    canvas.dataset.ready = 'true';
  } catch (error) { console.error('Unable to render sky:', error); canvas.hidden = true; }
})();
