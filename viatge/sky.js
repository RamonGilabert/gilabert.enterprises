(() => {
  'use strict';
  const canvas = document.getElementById('sky');
  const view = canvas.parentElement;
  function centerView() {
    const page = document.scrollingElement;
    if (page && view.offsetTop && Math.abs(page.scrollTop - view.offsetTop) > 1) {
      page.scrollTop = view.offsetTop;
    }
  }
  centerView();
  window.addEventListener('pageshow', centerView);
  document.addEventListener('scrollend', centerView);
  new ResizeObserver(centerView).observe(view);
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
  const skySource = `
    precision highp float;
    uniform vec2 u_resolution;
    uniform vec2 u_frame;
    uniform float u_time;
    uniform float u_intro;
    uniform vec4 u_breeze;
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
      return 0.64 * noise(p) + 0.36 * noise(mat2(1.68, 1.26, -1.26, 1.68) * p + 2.7);
    }
    float gaussian(float v) { return exp(-v * v); }

    void main() {
      // Continue the image outside [0,1] instead of zooming the main glow.
      vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_frame + 0.5;
      float aspect = u_frame.x / u_frame.y;
      vec2 metric = vec2(aspect, 1.0);
      vec2 p = (uv - 0.5) * metric;
      vec2 r = (uv - u_breeze.xy) * metric;
      // Only displace the atmospheric coordinates. The stars have their own fixed positions.
      p -= u_breeze.zw * exp(-dot(r, r) * 7.5);
      float x = p.x * mix(1.38, 1.0, smoothstep(0.45, 1.05, aspect));
      float y = p.y;
      float t = u_time * 0.17;
      float large = fbm(vec2(x * 0.70 + t * 0.21, y * 0.68 - t * 0.15));
      float folds = noise(vec2(x * 1.18 - t * 0.24, t * 0.18 + 4.0));
      float center = -0.045 + 0.12 * sin(x * 1.45 + t * 0.65)
        + 0.065 * sin(x * 3.2 - t * 0.40 + 1.2) + (folds - 0.5) * 0.13;

      // The folds share the same lower edge and diffuse upward at different heights.
      float h = y - center;
      float strand = x + h * (0.045 + 0.085 * sin(x * 3.0 + t * 0.48))
        + 0.034 * sin(5.0 * x + t * 0.43) + 0.015 * sin(x * 11.0 - t * 0.74);
      float group = fbm(vec2(strand * 5.4 + t * 0.37, 6.1 + t * 0.29));
      float satin = noise(vec2(strand * 18.0 + t * 0.68, 2.5 + t * 0.40 + h * 0.82));
      float rays = noise(vec2(strand * 61.0 + t * 1.22, 11.0 + t * 0.38 + h * 1.65));
      float silk = 0.65 * group + 0.25 * satin + 0.10 * rays;
      float d = h + (group - 0.5) * 0.067 + (satin - 0.5) * 0.010;
      float width = mix(0.065, 0.135 + 0.15 * silk, smoothstep(-0.04, 0.07, d));
      float veil = gaussian(d / width);
      float halo = gaussian((d - 0.035) / 0.29);
      float crest = gaussian((d + 0.016) / (0.042 + 0.022 * group));
      float pool = smoothstep(0.32, 0.79, silk);
      float bloom = smoothstep(0.49, 0.84, 0.71 * group + 0.29 * satin);
      float curtain = gaussian((d - 0.038) / (0.076 + 0.11 * satin))
        * smoothstep(-0.056, 0.021, d) * (0.25 + 0.75 * pool);
      float breath = 0.90 + 0.10 * sin(t * 0.92);
      float hue = 0.5 + 0.5 * sin(x * 1.65 - 0.65 + large * 0.9 + t * 0.24);
      float drift = noise(vec2(x * 1.45 + t * 0.22, y * 1.2 + 7.0));
      vec3 jade = vec3(0.104, 0.370, 0.284);
      vec3 blue = vec3(0.105, 0.205, 0.37);
      vec3 violet = vec3(0.27, 0.158, 0.36);
      vec3 tint = mix(jade, blue, smoothstep(0.22, 0.90, hue));
      tint = mix(tint, violet, smoothstep(0.52, 0.95, drift) * 0.55);
      vec3 mint = mix(vec3(0.072, 0.53, 0.32), vec3(0.078, 0.29, 0.35), hue * hue);
      vec3 zenith = mix(vec3(0.021, 0.035, 0.066), vec3(0.035, 0.055, 0.092), large);
      vec3 night = mix(vec3(0.014, 0.023, 0.046), zenith, smoothstep(-0.5, 0.34, y));
      float skyIn = smoothstep(0.0, 0.44, u_intro);
      float veilIn = smoothstep(0.13, 0.83, u_intro);
      float foldsIn = smoothstep(0.24 + 0.16 * (1.0 - group), 0.98, u_intro);
      vec3 color = mix(vec3(0.021, 0.034, 0.063), night, skyIn);
      color += mix(jade, blue, 0.3) * halo * 0.135 * skyIn;
      color += tint * veil * (0.25 + 0.49 * silk) * breath * veilIn;
      color += mix(jade, violet, hue) * crest * 0.067 * veilIn;
      color += mint * (curtain * (0.12 + 0.17 * satin + 0.088 * rays)
        + crest * pool * 0.19) * breath * foldsIn;
      color += vec3(0.022, 0.275, 0.135) * bloom * bloom
        * (0.75 * crest + 0.53 * curtain) * foldsIn;

      // A quieter fold sometimes separates below the main curtain. Use the
      // existing noise at two scales so it breaks into soft islands of light.
      float tide = smoothstep(0.04, 0.98, sin(t * 1.12 - 0.97 + 0.94 * x
        + 0.57 * sin(t * 0.39 + x * 1.5)));
      float bank = y + 0.218 + 0.080 * sin(x * 2.75 - t * 0.64)
        - 0.034 * sin(x * 5.3 + t * 0.49) + 0.058 * (folds - 0.5)
        + 0.025 * (group - 0.5);
      float shimmer = smoothstep(0.27, 0.79, 0.48 * satin + 0.34 * (1.0 - group) + 0.18 * rays);
      float wisps = gaussian(bank / mix(0.039, 0.093 + 0.04 * shimmer,
        smoothstep(-0.025, 0.046, bank)));
      color += mix(blue, mix(jade, mint, 0.55), 0.34 + 0.55 * drift) * tide * foldsIn
        * (wisps * (0.093 + 0.42 * shimmer) + 0.049 * gaussian(bank / 0.17));
      float vignette = 1.0 - 0.29 * smoothstep(0.25, 0.85, length((uv - 0.5) * vec2(1.1, 1.0)));
      color = 1.0 - exp(-color * vignette * 1.08);
      color += (hash(gl_FragCoord.xy + 13.7) - 0.5) * (1.40 / 255.0);
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  const starVertex = `
    attribute vec4 a_star;
    uniform float u_intro, u_time, u_scale;
    uniform vec4 u_meteor;
    uniform float u_meteorAlpha;
    varying mediump vec3 v_color;
    varying mediump float v_core;
    void main() {
      vec2 pos = a_star.xy;
      float strength = a_star.z;
      float seed = a_star.w;
      if (strength < 0.0) {
        float f = a_star.x;
        pos = u_meteor.xy - f * u_meteor.zw;
        float taper = 1.0 - f;
        float glow = (f == 0.0) ? 0.49 : (0.114 * taper * taper);
        v_color = vec3(0.77, 0.91, 1.0) * u_meteorAlpha * glow;
        v_core = f == 0.0 ? 11.0 : 21.0;
        gl_PointSize = max(3.0, 5.0 * u_scale);
      } else {
        float first = 0.052 + 0.32 * seed;
        float rise = smoothstep(first, first + 0.33, u_intro);
        float flicker = 0.91 + 0.09 * sin(u_time * (0.42 + seed) + 67.0 * seed);
        float intensity = (0.092 + 0.64 * strength) * flicker * rise;
        intensity *= 0.54 + 0.46 * smoothstep(0.04, 0.53, pos.y);
        v_color = mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.96, 0.84), seed * seed) * intensity;
        v_core = mix(34.0, 12.0, strength);
        gl_PointSize = max(3.0, 5.0 * u_scale);
      }
      gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
    }
  `;
  const starFragment = `
    precision mediump float;
    varying mediump vec3 v_color;
    varying mediump float v_core;
    void main() {
      vec2 d = gl_PointCoord - 0.5;
      float r2 = dot(d, d);
      float shape = exp(-r2 * v_core * 3.5) + 0.047 * exp(-r2 * 16.0);
      gl_FragColor = vec4(v_color * shape, 0.0);
    }
  `;

  // Reuse the same tapered strip of points for every shooting star.
  const meteorPoints = 192;
  function starsFor(width, height) {
    let seed = 1907336;
    function random() {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const count = Math.max(150, Math.min(1900, Math.round(width * height / 1120)));
    const data = new Float32Array((count + meteorPoints) * 4);
    for (let i = 0; i < count; ++i) {
      const j = i * 4;
      data[j] = random();
      data[j + 1] = random();
      data[j + 2] = Math.pow(random(), 4.3);
      data[j + 3] = random();
    }
    for (let i = 0; i < meteorPoints; ++i) {
      const j = (count + i) * 4;
      data[j] = i / (meteorPoints - 1);
      data[j + 2] = -1;
    }
    return data;
  }

  let sky, stars, skyBuffer, starBuffer, count = 0, scale = 1;
  let frame = 0, lastTick = 0, lastDraw = 0, accumulator = 0;
  const introDuration = 3.35;
  const initialTime = reducedMotion.matches ? 12 : 12 - introDuration;
  let time = initialTime, intro = reducedMotion.matches ? 1 : 0;
  let paused = false, lost = false, inView = true;
  let quality = 1, frameAverage = 16.7, slowFrames = 0;
  let width = 0, height = 0, viewWidth = 1, viewHeight = 1;
  let visibleX = 1, visibleY = 1;
  const interval = 1 / 60;
  const breeze = {x: 0.5, y: 0.5, dx: 0, dy: 0, pushX: 0, pushY: 0};
  let pointerReady = false, pointerX = 0.5, pointerY = 0.5;
  const meteors = [
    {start: initialTime + 6, duration: 1.31, x: 0.75, y: 0.87, dx: -0.37, dy: -0.18, light: 1},
    {start: initialTime + 6.32, duration: 1.02, x: 0.49, y: 0.901, dx: -0.26, dy: -0.16, light: 0.72}
  ];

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
  function link(vertex, fragment, attribute, names) {
    const program = gl.createProgram();
    const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, attribute); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    const result = {program};
    for (const name of names) result[name] = gl.getUniformLocation(program, name);
    return result;
  }
  function initialize() {
    sky = link(vertexSource, skySource, 'a_position', ['u_resolution','u_frame','u_time','u_breeze','u_intro']);
    stars = link(starVertex, starFragment, 'a_star', ['u_scale','u_time','u_intro','u_meteor','u_meteorAlpha']);
    skyBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    starBuffer = gl.createBuffer();
    count = 0;
    gl.enableVertexAttribArray(0);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
    gl.blendFunc(gl.ONE, gl.ONE);
  }
  function resize() {
    if (lost) return;
    const rect = canvas.getBoundingClientRect();
    const changed = rect.width !== width || rect.height !== height;
    width = Math.max(1, rect.width); height = Math.max(1, rect.height);
    viewWidth = Math.max(1, view.clientWidth);
    viewHeight = Math.max(1, view.clientHeight);
    visibleX = viewWidth / width;
    visibleY = viewHeight / height;
    const budget = coarsePointer.matches ? 520000 : 950000;
    scale = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(budget / (width * height))) * quality;
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (changed || !count) {
      const points = starsFor(width, height);
      count = points.length / 4 - meteorPoints;
      gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      pointerReady = false;
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(sky.program);
    gl.uniform2f(sky.u_resolution, w, h);
    gl.uniform2f(sky.u_frame, w * visibleX, h * visibleY);
    gl.useProgram(stars.program);
    gl.uniform1f(stars.u_scale, Math.max(0.83, scale));
    draw();
  }

  // Most crossings are solitary. Companions share the direction but have
  // their own angle, speed, brightness and moment of entry.
  function nextCrossing() {
    const chance = Math.random();
    const size = chance < 0.56 ? 1 : chance < 0.88 ? 2 : 3;
    const direction = Math.random() < 0.5 ? -1 : 1;
    const origin = 0.18 + 0.19 * Math.random();
    const altitude = 0.73 + 0.14 * Math.random();
    const drop = 0.14 + 0.09 * Math.random();
    let start = time + 10 + 13 * Math.random();
    meteors.length = 0;
    for (let i = 0; i < size; i++) {
      if (i) start += 0.22 + 0.26 * Math.random();
      const x = origin + [0, 0.16, -0.11][i];
      const speed = i ? 0.63 + 0.32 * Math.random() : 1;
      meteors.push({
        start, duration: 0.83 + 0.52 * Math.random(),
        x: direction > 0 ? x : 1 - x, y: altitude + [0, 0.036, -0.073][i],
        dx: direction * speed * (0.31 + 0.09 * Math.random()),
        dy: -speed * (drop + 0.065 * (Math.random() - 0.5)),
        light: i ? 0.54 + 0.32 * Math.random() : 1
      });
    }
  }
  function drawMeteor(meteor, u) {
    const dx = meteor.dx * Math.min(1.15, 1.42 * viewHeight / viewWidth) * visibleX;
    const dy = meteor.dy * Math.min(1, 1.28 * viewWidth / viewHeight) * visibleY;
    const length = Math.max(1, Math.hypot(dx * canvas.width, dy * canvas.height));
    const tail = Math.min(0.28, 105 / length) * Math.min(1, 0.52 + u * 2);
    const glow = Math.sin(Math.PI * Math.pow(u, 0.82));
    gl.uniform4f(stars.u_meteor, 0.5 + (meteor.x - 0.5) * visibleX + u * dx,
      0.5 + (meteor.y - 0.5) * visibleY + u * dy, tail * dx, tail * dy);
    gl.uniform1f(stars.u_meteorAlpha, meteor.light * glow * glow * Math.min(1, length * tail / (78 * scale)));
    gl.drawArrays(gl.POINTS, count, meteorPoints);
  }
  function crossings() {
    if (reducedMotion.matches || time < meteors[0].start) return;
    let finished = true;
    for (const meteor of meteors) {
      const u = (time - meteor.start) / meteor.duration;
      if (u >= 1) continue;
      finished = false;
      if (u > 0) drawMeteor(meteor, u);
    }
    if (finished) nextCrossing();
  }
  function draw() {
    gl.disable(gl.BLEND);
    gl.useProgram(sky.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(sky.u_time, time);
    gl.uniform1f(sky.u_intro, intro);
    gl.uniform4f(sky.u_breeze, breeze.x, breeze.y, breeze.dx, breeze.dy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.useProgram(stars.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.uniform1f(stars.u_intro, intro);
    gl.uniform1f(stars.u_time, time);
    gl.drawArrays(gl.POINTS, 0, count);
    crossings();
  }

  function moving() {
    return breeze.pushX !== 0 || breeze.pushY !== 0 || breeze.dx !== 0 || breeze.dy !== 0;
  }
  function ease(delta) {
    if (!moving()) return;
    const response = 1 - Math.exp(-delta / 0.077);
    const release = Math.exp(-delta / 0.16);
    breeze.x += (pointerX - breeze.x) * response;
    breeze.y += (pointerY - breeze.y) * response;
    breeze.dx += (breeze.pushX - breeze.dx) * response;
    breeze.dy += (breeze.pushY - breeze.dy) * response;
    breeze.pushX *= release;
    breeze.pushY *= release;
    if (Math.abs(breeze.dx) + Math.abs(breeze.dy) + Math.abs(breeze.pushX) + Math.abs(breeze.pushY) < 0.00002) {
      breeze.dx = breeze.dy = breeze.pushX = breeze.pushY = 0;
    }
  }
  function schedule() {
    if (!frame && !lost && inView && !document.hidden && (!paused || moving() || intro < 1)) {
      frame = requestAnimationFrame(tick);
    }
  }
  function tick(now) {
    frame = 0;
    if (lost || !inView || document.hidden) return;
    const elapsed = lastTick ? Math.min((now - lastTick) / 1000, 0.05) : interval;
    lastTick = now;
    accumulator += elapsed;
    if (accumulator < interval - 0.0005) { schedule(); return; }
    const delta = lastDraw ? Math.min((now - lastDraw) / 1000, 0.05) : interval;
    lastDraw = now;
    accumulator = Math.max(0, accumulator - interval) % interval;
    if (!paused) time += delta * (reducedMotion.matches ? 0.25 : 1);
    intro = reducedMotion.matches ? 1 : Math.min(1, intro + delta / introDuration);
    ease(delta);
    frameAverage += (elapsed * 1000 - frameAverage) * 0.03;
    if (frameAverage > 25) slowFrames++;
    else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 90 && quality > 0.65) {
      quality = Math.max(0.65, quality * 0.85);
      slowFrames = 0;
      resize();
    } else draw();
    schedule();
  }

  function move(x, y) {
    if (!pointerReady) {
      pointerReady = true;
      if (!moving()) { breeze.x = x; breeze.y = y; }
    } else {
      const aspect = viewWidth / viewHeight;
      const dx = (x - pointerX) * aspect, dy = y - pointerY;
      const px = breeze.pushX + dx * 0.24;
      const py = breeze.pushY + dy * 0.24 + dx * 0.065;
      const limit = Math.min(1, aspect) * (reducedMotion.matches ? 0.005 : 0.017);
      const amount = limit / Math.max(limit, Math.hypot(px, py));
      breeze.pushX = px * amount;
      breeze.pushY = py * amount;
    }
    pointerX = x; pointerY = y;
    schedule();
  }
  function onPointer(event) {
    if (!event.isPrimary || (event.pointerType === 'touch' && !canvas.hasPointerCapture(event.pointerId))) return;
    move(Math.max(0, Math.min(1, event.clientX / viewWidth)),
      Math.max(0, Math.min(1, 1 - event.clientY / viewHeight)));
  }
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    pointerReady = false;
    canvas.setPointerCapture(event.pointerId);
    onPointer(event);
  });
  canvas.addEventListener('pointermove', onPointer, {passive: true});
  canvas.addEventListener('pointerup', event => {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (event.pointerType !== 'mouse') pointerReady = false;
  });
  canvas.addEventListener('pointercancel', () => { pointerReady = false; });
  canvas.addEventListener('pointerleave', event => { if (!canvas.hasPointerCapture(event.pointerId)) pointerReady = false; });
  canvas.addEventListener('keydown', event => {
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) { paused = !paused; lastTick = lastDraw = 0; schedule(); }
    }
    const dx = event.key === 'ArrowLeft' ? -0.025 : event.key === 'ArrowRight' ? 0.025 : 0;
    const dy = event.key === 'ArrowDown' ? -0.025 : event.key === 'ArrowUp' ? 0.025 : 0;
    if (dx || dy) {
      event.preventDefault();
      pointerReady = true;
      move(Math.max(0.02, Math.min(0.98, pointerX + dx)), Math.max(0.02, Math.min(0.98, pointerY + dy)));
    }
  });
  function suspend() {
    cancelAnimationFrame(frame);
    frame = lastTick = lastDraw = accumulator = 0;
    pointerReady = false;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); else schedule(); });
  new IntersectionObserver(entries => {
    inView = entries[0].isIntersecting;
    if (!inView) suspend(); else schedule();
  }).observe(canvas);
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; suspend(); });
  canvas.addEventListener('webglcontextrestored', () => {
    try { initialize(); lost = false; resize(); schedule(); }
    catch (error) { console.error('Unable to restore sky', error); canvas.hidden = true; }
  });
  try {
    initialize();
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    observer.observe(view);
    schedule();
    canvas.dataset.ready = 'true';
  } catch (error) {
    console.error('Unable to render sky', error);
    canvas.hidden = true;
  }
})();
