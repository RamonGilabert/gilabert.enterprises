'use strict';

const meadowVertex = `#version 300 es
precision highp float;
uniform highp sampler2D field;
uniform vec2 view;
layout(location=0) in float vertex;
const float up = 0.768375;
const float depth = .64;
vec2 coord(vec2 p) {
  return .5 + p / (vec2(textureSize(field, 0)) * 6.);
}
vec2 project(vec2 p, float h) {
  return vec2(p.x, p.y * depth - h * up);
}
vec4 position(vec2 p, float h, vec2 offset) {
  vec2 xy = project(p, h) + offset;
  return vec4(xy * vec2(2., -2.) / view, -(p.y * up + h * depth) / (view.y + 1400.), 1.);
}

// Map a point along the sun's rays onto the plane under the meadow.
uniform vec2 lightOrigin, lightSpan;
const vec2 ray = vec2(.73, .67);
vec2 lightUV(vec2 p, float h) {
  return (p + ray * h - lightOrigin) / lightSpan;
}
`;

const shadowVertex = meadowVertex + `
out vec2 uv;
out vec2 light;
void main() {
  vec2 corner = vec2(int(vertex) % 2, int(vertex) / 2);
  vec2 edge = view * vec2(.5, .5 / depth);
  vec2 p = clamp(lightOrigin + lightSpan * corner, -edge, edge);
  uv = coord(p);
  light = lightUV(p, 0.);
  gl_Position = position(p, 0., vec2(0.));
}`;

const shadowFragment = `#version 300 es
precision highp float;
uniform highp sampler2D field, canopy;
uniform float sky;
in vec2 uv, light;
out vec4 pixel;
void main() {
  // Two scales of occlusion. The roots stay put while the soft outline
  // of the foliage moves with the wind and grows with the hill.
  vec2 d = 1.65 / vec2(textureSize(field, 0));
  vec4 base = texture(field, uv);
  float nearby = texture(field, uv + d).a + texture(field, uv - d).a
               + texture(field, uv + vec2(d.x,-d.y)).a
               + texture(field, uv + vec2(-d.x,d.y)).a;
  float contact = .395 * base.a + .088 * nearby + .20 * base.g;
  vec2 penumbra = textureLod(canopy, light, 3.5).rg;
  float softness = smoothstep(.03,.27,penumbra.g);
  float detail = textureLod(canopy, light, 1.22 + 1.35 * softness).r;
  float mid = textureLod(canopy, light, 2.52 + softness).r;
  float wide = textureLod(canopy, light, 4.6).r;
  float shade = .101 * detail + .110 * mid + .082 * penumbra.r + .070 * wide;
  float alpha = contact + (1. - contact) * shade;
  vec3 tint = mix(vec3(.235,.236,.17), vec3(.108,.199,.318), sky);
  tint = mix(tint, vec3(.042,.078,.036), min(1.,1.37 * contact));
  pixel = vec4(tint * alpha, alpha);
}`;

const soilVertex = meadowVertex + `
layout(location=1) in vec2 root;
out vec2 uv;
void main() {
  vec2 corner = vec2(int(vertex) % 2, int(vertex) / 2);
  vec2 p = root + (corner - .5) * 6.;
  uv = coord(p);
  gl_Position = position(p, texture(field, uv).r - .35, vec2(0.));
}`;
const soilFragment = `#version 300 es
precision highp float;
uniform highp sampler2D field;
in vec2 uv;
out vec4 pixel;
void main() {
  vec4 turf = texture(field, uv);
  float cover = smoothstep(.12,.62,turf.g);
  if (cover < .002) discard;
  vec3 moss = mix(vec3(.070,.110,.041), vec3(.235,.305,.069), turf.b);
  pixel = vec4(moss * cover, cover);
}`;

// The same arc is evaluated from the sun and from the camera. The light
// pass uses fewer segments. The height of its highest occluder is kept
// alongside coverage, letting one clump cast light and shade onto the next.
const bladeBody = `
uniform highp sampler2D wind, normals;
uniform float interval;
uniform float widthScale;
layout(location=1) in vec4 blade;
layout(location=2) in vec4 trait;
layout(location=3) in vec4 contact;

#ifdef FROM_SUN
out vec2 blocker;
#else
uniform highp sampler2D canopy;
uniform float sky;
out vec3 color;
out vec2 local;
flat out float ear;
flat out float grainShape;
#endif

void main() {
  vec2 p = blade.xy;
  vec2 uv = coord(p);
  vec4 earth = texture(field, uv);
  float side = float(int(vertex) % 2) * 2. - 1.;
#ifdef FROM_SUN
  float t = float(int(vertex) / 2) * .5;
  float ear = float(blade.w < 0.);
#else
  float t = float(int(vertex) / 2) * interval;
  ear = float(blade.w < 0.);
  grainShape = trait.w;
  local = vec2(side, t);
#endif
  float r = trait.w;
  float growth = earth.g;
  float fringe = 1. - smoothstep(.08, .67, growth);
  float vigor = .5 + .5 * sin(.188 * p.x + .15 * p.y + 3. * trait.z);
  float sprout = smoothstep(.009, .183, growth - .078 * r + .088 * (vigor - .5) * growth / (.045 + growth));
  float len = blade.z * sprout * (.32 + .68 * growth);
#ifndef FROM_SUN
  // Roots beyond the frame still shade their neighbours. Skip their
  // camera pass only when even a fully extended arc cannot enter view.
  if (growth >= .67) {
    vec2 base = project(p, earth.r);
    vec2 edge = view * .5 + 7.;
    if (base.y + depth * len < -edge.y || base.y - len > edge.y || abs(base.x) > edge.x + len) {
      gl_Position = vec4(2., 2., 0., 1.);
      return;
    }
  }
#endif
  vec2 center = project(p, earth.r + .47 * len);
  vec2 air = texture(wind, .5 + center / view).rg;
  // Neighbouring blades can catch one another. Project their relative
  // bending onto the line between the roots. Only compression pushes back.
  float flex = 1.22 + .39 * r + .0035 * (blade.z - 68.);
  vec2 curl = trait.xy + air * flex;
  float gap = contact.z + dot(air, contact.xy) * contact.w;
  curl += contact.xy * (clamp(-gap, 0., .27) * .44 * growth);

  // These directions are properties of the terrain. Reuse the cached slope
  // and edge normals along the whole arc, in both camera and sun passes.
  vec4 tilt = texture(normals, uv) * (255. / 127.) - 1.;
  curl += .18 * smoothstep(5., 25., earth.r) * tilt.rg;
  curl += fringe * (tilt.ba * (.29 + 1.72 * r + .53 * (vigor - .5)) + (trait.xy - vec2(.1,0.)) * 1.94);
  len *= 1. + fringe * (.82 * r + .64 * (vigor - .54) - .1);
  float force = max(.0001, length(curl));
  vec2 dir = curl / force;
  float bend = (1. - exp(-1.02 * force)) * (2.71 - .77 * ear);
  float start = .087 * bend + .127 * max(force - .7, 0.) + .32 * r * fringe * smoothstep(0., .15, force);
  // Keep the tip from passing through the soil in a strong gust.
  start = min(start, 1.54 - bend * .5);
  float halfArc = max(.0001, t * .5 * bend);
  float a = start + halfArc;
  float chord = len * t * sin(halfArc) / halfArc;
  vec2 ground = p + dir * (chord * sin(a));
  float height = earth.r + chord * cos(a);
  float tangentAngle = a + halfArc;
  vec2 horizontal = dir * sin(tangentAngle);
  float vertical = cos(tangentAngle);

#ifdef FROM_SUN
  vec2 tangent = horizontal + ray * vertical;
  vec2 across = normalize(vec2(-tangent.y, tangent.x) + vec2(.00001));
  float width = (ear > .5 ? .66 : blade.w * widthScale) * (1. - t*t);
  vec2 pos = lightUV(ground + across * (side * .58 * width * sprout), height);
  gl_Position = vec4(pos * 2. - 1., 0., 1.);
  blocker = vec2(sprout * (1. - .58 * t * t), height / 512.);
#else
  vec2 tangent = project(horizontal, vertical);
  vec2 normal = normalize(vec2(-tangent.y, tangent.x) + vec2(.00001));
  float twist = r * 9. + t * (3.9 + 3. * trait.z) + .35 * bend;
  float fold = .72 + .28 * cos(twist);
  float width = blade.w * widthScale * fold * (1. - t * (.185 + .815 * t));
  if (ear > .5) width = t < .585 ? .64 : 6.1 + r * 4.1;
  gl_Position = position(ground, height, normal * (.5 * side * width * sprout));

  // Occlusion from sun-facing leaves and translucent rims in the light.
  vec2 mask = textureLod(canopy, lightUV(ground, height), 2.25).rg;
  float sheltered = mask.r * smoothstep(2., 39., mask.g * 512. - height);
  float sheen = max(0., cos(twist - .62) * (.60 - .4 * horizontal.x));
  float hue = trait.z - .5;
  float sun = clamp(earth.b * .83 + .54 * hue + (r - .5) * .157 - .15 * horizontal.x
                  + .126 * air.x + .118 * sin(p.x * .040 + p.y * .047 + trait.z * 3.)
                  + .181 - .32 * sheltered, 0., 1.);
  float warm = smoothstep(.33, .94, sun);
  vec3 bottom = mix(vec3(.103,.144,.055), vec3(.325,.368,.105), sun);
  vec3 middle = mix(vec3(.195,.315,.075), vec3(.716,.796,.226), sun);
  vec3 top = mix(vec3(.36,.497,.149), vec3(.998,.958,.596), sun);
  color = mix(bottom, middle, smoothstep(.0, .67, t));
  color = mix(color, top, smoothstep(.51, 1.03, t));
  color += vec3(.146,.041,.024) * hue * (.65 + t);
  color += (r - .51) * vec3(.088,.063,.031);
  color *= .94 + .105 * warm + .084 * side * cos(twist);
  color += vec3(.117,.127,.115) * (t * sheen * sheen) * (.67 + .54 * sun);
  color += vec3(.009,.033,.060) * (1. - sun) * sky;
  if (ear > .5) {
    vec3 grain = mix(vec3(.546,.427,.168), vec3(1.,.930,.653), .18 + .65 * sun + r * .20);
    color = mix(color + vec3(.17,.12,.03), grain, smoothstep(.41,.79,t));
  }
#endif
}`;

const lightVertex = meadowVertex + '#define FROM_SUN\n' + bladeBody;
const grassVertex = meadowVertex + bladeBody;
const lightFragment = `#version 300 es
precision highp float;
in vec2 blocker;
out vec4 pixel;
void main() { pixel = vec4(blocker, 0., 1.); }`;

const grassFragment = `#version 300 es
precision highp float;
in vec3 color;
in vec2 local;
flat in float ear;
flat in float grainShape;
out vec4 pixel;
void main() {
  vec3 c = color;
  float x = abs(local.x);
  if (ear > .5 && local.y > .50) {
    // A tapered stem, alternating spikelets and an awn on each grain.
    float reach = (.081 - .041 * smoothstep(.74,1.,local.y)) /
                  min(1., .072 + max(0., local.y - .5) * 7.43);
    float w = smoothstep(.60,.71 + .08 * grainShape,local.y) * (1. - smoothstep(.86,1.,local.y));
    float slope = .052 + .025 * grainShape;
    float u = (local.y - slope * x) * (22. + 8. * grainShape) + step(0., local.x) * .5;
    float variation = .5 + .5 * sin(floor(u) * 13.2 + 37. * grainShape);
    float q = x / max(.001,w * (.73 + .26 * variation));
    float d = abs(fract(u) - .47);
    float grain = max(.036, .245 * sin(3.14159 * q));
    if (x > reach && (q > 1.12 || d > grain)) discard;
    c += vec3(.111,.087,.059) * (.83 * variation + .52 * min(q, 1.) - d);
    c = min(c, vec3(1.,.939,.723));
  } else {
    c *= 1.03 - .077 * x + .036 * (1. - smoothstep(.0,.21,x));
  }
  pixel = vec4(c, 1.);
}`;

class GrassRenderer {
  constructor(gl) {
    this.gl = gl;
    const compile = (type, src) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    const program = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const shader = compile(type, src);
        gl.attachShader(p, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      const uniforms = {};
      gl.useProgram(p);
      for (const name of ['view', 'field', 'wind', 'widthScale', 'canopy', 'lightOrigin', 'lightSpan', 'sky', 'interval', 'normals']) {
        uniforms[name] = gl.getUniformLocation(p, name);
      }
      gl.uniform1i(uniforms.field, 0);
      if (vs === grassVertex || vs === lightVertex) {
        gl.uniform1i(uniforms.wind, 1);
        gl.uniform1i(uniforms.normals, 3);
      }
      if (vs === grassVertex || vs === shadowVertex) gl.uniform1i(uniforms.canopy, 2);
      return { p, ...uniforms };
    };
    this.light = program(lightVertex, lightFragment);
    this.shadow = program(shadowVertex, shadowFragment);
    this.soil = program(soilVertex, soilFragment);
    this.grass = program(grassVertex, grassFragment);
    this.cells = gl.createBuffer();
    this.blades = gl.createBuffer();
    this.contacts = gl.createBuffer();
    this.density = 6;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({ length:18 }, (_, i) => i), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
    this.target = gl.createFramebuffer();
    this.map = gl.createTexture();
    for (let i = 0; i <= 3; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, i === 2 ? this.map : gl.createTexture());
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.clearColor(0, 0, 0, 0);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    this.count = 0;
  }

  upload(m) {
    const gl = this.gl, total = m.points.length;
    const density = this.density;
    if (this.field !== m) {
      this.field = m;
      this.count = this.capacity = 0;
      this.left = this.back = Infinity;
      this.right = this.front = -Infinity;
    }
    if (this.count === total) return;
    // Submit nearer rows first so depth testing rejects hidden fragments.
    // Only sort the initial fill. Subsequent brushwork can append normally.
    const full = Number.isFinite(m.fillFrom);
    const points = full && !this.count ? new Uint32Array(m.points).sort().reverse() : m.points;
    const added = new Float32Array((total - this.count) * 2);
    for (let n = this.count; n < total; n++) {
      const i = points[n];
      const x = (i % m.cols - m.halfX) * CELL, z = (Math.floor(i / m.cols) - m.halfZ) * CELL;
      added[2 * (n - this.count)] = x;
      added[2 * (n - this.count) + 1] = z;
      this.left = Math.min(this.left, x);
      this.right = Math.max(this.right, x);
      this.back = Math.min(this.back, z);
      this.front = Math.max(this.front, z);
    }
    const grow = total > this.capacity;
    // A filled field already occupies nearly the entire grid. Reserve its
    // bounds on the GPU once and skip the second copy in JS memory.
    if (grow) this.capacity = full ? m.target.length : Math.max(1024, Math.ceil(total * 1.65));
    const append = (buffer, name, data, size, stems = false) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const start = size * (stems ? m.bladeCount(this.count, density) : this.count);
      if (full) {
        if (grow) {
          const count = stems ? m.bladeCount(this.capacity, density) : this.capacity;
          gl.bufferData(gl.ARRAY_BUFFER, 4 * size * count, gl.DYNAMIC_DRAW);
          this[name] = null;
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 4 * start, data);
        return;
      }
      if (grow) {
        const array = new Float32Array(this.capacity * size * (stems ? density : 1));
        if (this.count) array.set(this[name].subarray(0, start));
        this[name] = array;
        array.set(data, start);
        gl.bufferData(gl.ARRAY_BUFFER, array, gl.DYNAMIC_DRAW);
      } else {
        this[name].set(data, start);
        gl.bufferSubData(gl.ARRAY_BUFFER, 4 * start, data);
      }
    };
    append(this.cells, 'centers', added, 2);
    const roots = m.makeRoots(this.count, density, points);
    append(this.blades, 'roots', roots, 8, true);

    // Pair each blade with another in its tuft once, when it sprouts.
    // Store their separation and difference in compliance, never search
    // for partners during animation.
    const contacts = new Float32Array(roots.length / 2);
    for (let i = 0; i < roots.length; i += 16) {
      const dx = roots[i] - roots[i+8], dz = roots[i+1] - roots[i+9];
      const d = Math.sqrt(dx*dx + dz*dz) || 1;
      const nx = dx / d, nz = dz / d;
      const gap = (d - 1.2) / 65 + (roots[i+4] - roots[i+12]) * nx + (roots[i+5] - roots[i+13]) * nz;
      const delta = .39 * (roots[i+7] - roots[i+15]) + .0035 * (roots[i+2] - roots[i+10]);
      const k = i / 2;
      contacts[k] = nx; contacts[k+1] = nz;
      contacts[k+4] = -nx; contacts[k+5] = -nz;
      contacts[k+2] = contacts[k+6] = gap;
      contacts[k+3] = delta; contacts[k+7] = -delta;
    }
    append(this.contacts, 'pairs', contacts, 4, true);
    this.count = total;
  }

  // Anchor shadow texels and their mip levels to the ground. Expanding
  // the painted area adds tiles without moving the samples on old leaves.
  prepareLight(viewWidth, viewHeight) {
    const gl = this.gl;
    const span = Math.max(viewWidth, viewHeight / DEPTH);
    const ratio = Math.min(.85, 1880 / (span + 840));
    const left = Math.floor((this.left - 130) * ratio / 64) * 64;
    const back = Math.floor((this.back - 130) * ratio / 64) * 64;
    const width = Math.ceil((this.right + 350) * ratio / 64) * 64 - left;
    const height = Math.ceil((this.front + 350) * ratio / 64) * 64 - back;
    this.lightOrigin = [left / ratio, back / ratio];
    this.lightSpan = [width / ratio, height / ratio];
    gl.activeTexture(gl.TEXTURE2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    if (this.shadowW !== width || this.shadowH !== height) {
      this.shadowW = width;
      this.shadowH = height;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.map, 0);
    }
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  draw(m, wind, w, h, dirty, sky = 1, now = 0) {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!m.points.length) return;
    const full = Number.isFinite(m.fillFrom);
    const fresh = this.field !== m;
    if (fresh || dirty) {
      this.upload(m);
      const resize = this.cols !== m.cols || this.rows !== m.rows;
      this.cols = m.cols;
      this.rows = m.rows;
      const rect = !fresh && m.dirtyBounds;
      // WebGL2 can read a rectangle directly from the existing typed arrays.
      if (rect) gl.pixelStorei(gl.UNPACK_ROW_LENGTH, m.cols);
      const update = (unit, format, type, data) => {
        gl.activeTexture(unit);
        if (resize) {
          gl.texImage2D(gl.TEXTURE_2D, 0, format, m.cols, m.rows, 0, gl.RGBA, type, data);
        } else if (rect) {
          const {x,y,width,height} = rect;
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, width, height, gl.RGBA, type,
            data.subarray((x + y * m.cols) * 4));
        } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, m.cols, m.rows, gl.RGBA, type, data);
      };
      update(gl.TEXTURE0, gl.RGBA16F, gl.FLOAT, m.map);
      update(gl.TEXTURE3, gl.RGBA8, gl.UNSIGNED_BYTE, m.normals);
      if (rect) gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }
    gl.activeTexture(gl.TEXTURE1);
    if (this.wind !== wind) {
      this.wind = wind;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, wind.cols, wind.rows, 0, gl.RG, gl.FLOAT, wind.data);
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, wind.cols, wind.rows, gl.RG, gl.FLOAT, wind.data);
    const use = program => {
      gl.useProgram(program.p);
      gl.uniform2f(program.view, w, h);
      if (program !== this.soil) {
        gl.uniform2f(program.lightOrigin, ...this.lightOrigin);
        gl.uniform2f(program.lightSpan, ...this.lightSpan);
      }
      if (program === this.shadow || program === this.grass) gl.uniform1f(program.sky, sky);
    };
    const attr = (slot, size, stride, offset) => {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(slot, 1);
    };
    // Every tuft keeps its original blades, widths and arc segments.
    // Only the filtered sunlight pass samples a subset of each tuft.
    const blades = (program, stride, steps, width) => {
      use(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.blades);
      attr(1, 4, 8 * stride, 0);
      attr(2, 4, 8 * stride, 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.contacts);
      attr(3, 4, 4 * stride, 0);
      gl.uniform1f(program.widthScale, width);
      if (program === this.grass) gl.uniform1f(program.interval, 1 / steps);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, steps * 2 + 2,
        Math.ceil(m.bladeCount(this.count, this.density) / stride));
    };
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    // Penumbrae move more slowly than individual tips. Keep a filtered
    // shadow between updates, always refreshing new or changing terrain.
    if (fresh || dirty || !now || now - this.lastLight >= 30) {
      this.lastLight = now;
      this.prepareLight(w, h);
      gl.blendEquation(gl.MAX);
      // Keep one shadow sample for each full tuft, regardless of stem count.
      const stride = full ? m.bladeCount(1, this.density) : 3;
      blades(this.light, stride, 2, Math.pow((full ? 20 : 24) / this.density, .75));
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
    // Continuous turf already covers the entire screen. The ground shadow
    // only shows around the outside of a freehand drawing.
    if (full) gl.disable(gl.BLEND);
    else {
      use(this.shadow);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.enable(gl.DEPTH_TEST);
    use(this.soil);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cells);
    attr(1, 2, 2, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.disable(gl.BLEND);
    blades(this.grass, 1, full ? 4 : 6, Math.pow(8 / this.density, .58));
  }
}
