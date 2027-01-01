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
`;

const shadowVertex = meadowVertex + `
uniform vec2 low, high;
out vec2 uv;
void main() {
  vec2 corner = vec2(int(vertex) % 2, int(vertex) / 2);
  vec2 p = mix(low, high, corner);
  uv = coord(p);
  gl_Position = position(p, 0., vec2(0.));
}`;

const shadowFragment = `#version 300 es
precision highp float;
uniform highp sampler2D field;
in vec2 uv;
out vec4 pixel;
void main() {
  vec2 stepUV = 1. / vec2(textureSize(field, 0));
  vec2 d = stepUV * vec2(.84, .59);
  vec2 side = stepUV * vec2(-.59, .84);
  vec4 base = texture(field, uv);
  float contact = base.a * .24 + base.g * .19;
  float shade = 0.;
  for (int i = 1; i <= 12; i++) {
    float t = float(i);
    vec2 q = uv - d * t;
    float spread = (fract(t * .618) - .5) * (.6 + t * .79);
    vec4 s = texture(field, q + side * spread);
    float reach = 3.45 + s.g * 5. + s.r * .13;
    shade += s.a * (.044 - t * .0019) * smoothstep(-3., 3., reach - t);
  }
  pixel = vec4(vec3(1.) - vec3(1.01, 1., 1.035) * (contact + shade), 1.);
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
  if (turf.g < .47) discard;
  pixel = vec4(mix(vec3(.105,.162,.049), vec3(.30,.365,.10), turf.b), 1.);
}`;

// A blade is a ribbon swept along an arc. Integrating the tangent over
// its length keeps the root fixed and shortens the silhouette when bent.
const grassVertex = meadowVertex + `
uniform highp sampler2D wind;
uniform float widthScale;
layout(location=1) in vec4 blade;
layout(location=2) in vec4 trait;
out vec3 color;
out vec2 local;
flat out float ear;
void main() {
  vec2 p = blade.xy;
  vec4 earth = texture(field, coord(p));
  ear = float(blade.w < 0.);
  float side = float(int(vertex) % 2) * 2. - 1.;
  float t = float(int(vertex) / 2) * .125;
  local = vec2(side, t);
  float growth = earth.g;
  float r = trait.w;
  float sprout = smoothstep(.0, .18, growth - .13 * r);
  float len = blade.z * sprout * (.43 + .57 * growth);
  vec2 center = project(p, earth.r + .47 * len);
  vec2 air = texture(wind, .5 + center / view).rg;
  vec2 curl = trait.xy + air * (1.32 + .27 * r);
  // Shorter outer leaves arch away from the centre of each tuft.
  curl += (1. - smoothstep(.0,.7,growth)) * (trait.xy - vec2(.12,.0)) * 2.8;
  float force = max(.0001, length(curl));
  vec2 dir = curl / force;
  float bend = (1. - exp(-1.02 * force)) * (2.72 - .76 * ear);
  float start = .09 * bend + .14 * max(force - .7, 0.);
  float halfArc = max(.0001, t * .5 * bend);
  float a = start + halfArc;
  float chord = len * t * sin(halfArc) / halfArc;
  vec2 ground = p + dir * (chord * sin(a));
  float height = earth.r + chord * cos(a);
  vec2 tangent = project(dir * sin(a + halfArc), cos(a + halfArc));
  vec2 normal = normalize(vec2(-tangent.y, tangent.x) + vec2(.00001));

  float fold = .79 + .21 * sin(5. * t + r * 13.);
  float width = blade.w * widthScale * fold * (1. - pow(t, 1.93));
  if (ear > .5) width = t < .625 ? .59 : 5.8 + r * 1.8;
  gl_Position = position(ground, height, normal * (.5 * side * width * sprout));

  // Translucent tips, dark shaded bases, and groups of warm and cool grasses.
  float sun = clamp(earth.b + (trait.z - .5) * .52 + (r - .5) * .17
                  - .215 * dir.x * sin(a + halfArc) + .21 * air.x + .12 * sin(p.x * .040 + p.y * .047 + trait.z * 3.), 0., 1.);
  float warm = smoothstep(.36, 1., sun);
  vec3 bottom = mix(vec3(.066,.116,.031), vec3(.31,.378,.075), sun);
  vec3 middle = mix(vec3(.161,.281,.057), vec3(.755,.823,.248), sun);
  vec3 top = mix(vec3(.325,.465,.139), vec3(1.,.98,.64), sun);
  color = mix(bottom, middle, smoothstep(.0, .70, t));
  color = mix(color, top, smoothstep(.55, 1.06, t));
  color += vec3(.083,.058,.026) * (trait.z - .46) * (.65 + t);
  color += (r - .51) * vec3(.074,.054,.028);
  color *= .92 + .14 * warm + .075 * side;
  if (ear > .5) {
    vec3 grain = mix(vec3(.57,.459,.174), vec3(1.,.923,.665), .23 + .77 * sun);
    color = mix(color + vec3(.14,.10,.02), grain, smoothstep(.42,.79,t));
  }
}`;

const grassFragment = `#version 300 es
precision highp float;
in vec3 color;
in vec2 local;
flat in float ear;
out vec4 pixel;
void main() {
  vec3 c = color;
  if (ear > .5 && local.y > .50) {
    float x = abs(local.x);
    float reach = .075 / min(1., .091 + max(0., local.y - .5) * 7.38);
    float w = smoothstep(.61,.75,local.y) * (1. - smoothstep(.82,1.,local.y));
    float d = fract((local.y - .062 * x) * 29. + step(0., local.x) * .5);
    bool grain = x < w && abs(d - .5) < .238 * sin(3.14159 * x);
    if (x > reach && !grain) discard;
    c += vec3(.09,.077,.05) * (d + .3 * local.x);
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
      for (const name of ['view', 'field', 'wind', 'widthScale', 'low', 'high']) {
        uniforms[name] = gl.getUniformLocation(p, name);
      }
      gl.uniform1i(uniforms.field, 0);
      if (vs === grassVertex) gl.uniform1i(uniforms.wind, 1);
      return { p, ...uniforms };
    };
    this.shadow = program(shadowVertex, shadowFragment);
    this.soil = program(soilVertex, soilFragment);
    this.grass = program(grassVertex, grassFragment);
    this.cells = gl.createBuffer();
    this.blades = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({ length:18 }, (_, i) => i), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
    for (let i = 0; i <= 1; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
    }
    gl.clearColor(1, 1, 1, 1);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    this.count = 0;
  }

  upload(m) {
    const gl = this.gl, total = m.points.length;
    const density = clamp(Math.floor(112000 / total), 2, 8);
    if (density !== this.density || this.field !== m) {
      this.density = density;
      this.field = m;
      this.count = this.capacity = 0;
      this.left = this.back = Infinity;
      this.right = this.front = -Infinity;
    }
    if (this.count === total) return;
    const added = new Float32Array((total - this.count) * 2);
    for (let n = this.count; n < total; n++) {
      const i = m.points[n];
      const x = (i % m.cols - m.halfX) * CELL, z = (Math.floor(i / m.cols) - m.halfZ) * CELL;
      added[2 * (n - this.count)] = x;
      added[2 * (n - this.count) + 1] = z;
      this.left = Math.min(this.left, x);
      this.right = Math.max(this.right, x);
      this.back = Math.min(this.back, z);
      this.front = Math.max(this.front, z);
    }
    const grow = total > this.capacity;
    if (grow) this.capacity = Math.max(1024, Math.ceil(total * 1.65));
    const append = (buffer, name, data, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (grow) {
        const array = new Float32Array(this.capacity * size);
        if (this.count) array.set(this[name].subarray(0, this.count * size));
        this[name] = array;
        array.set(data, this.count * size);
        gl.bufferData(gl.ARRAY_BUFFER, array, gl.DYNAMIC_DRAW);
      } else {
        this[name].set(data, this.count * size);
        gl.bufferSubData(gl.ARRAY_BUFFER, 4 * this.count * size, data);
      }
    };
    append(this.cells, 'centers', added, 2);
    append(this.blades, 'roots', m.makeRoots(this.count, density), 8 * density);
    this.count = total;
  }

  draw(m, wind, w, h, dirty) {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!m.points.length) return;
    if (this.field !== m || dirty) {
      this.upload(m);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, m.cols, m.rows, 0, gl.RGBA, gl.FLOAT, m.map);
    }
    gl.activeTexture(gl.TEXTURE1);
    if (this.wind !== wind) {
      this.wind = wind;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, wind.cols, wind.rows, 0, gl.RG, gl.FLOAT, wind.data);
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, wind.cols, wind.rows, gl.RG, gl.FLOAT, wind.data);
    const use = program => {
      gl.useProgram(program.p);
      gl.uniform2f(program.view, w, h);
    };
    const attr = (slot, size, stride, offset) => {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, stride * 4, offset * 4);
      gl.vertexAttribDivisor(slot, 1);
    };
    gl.disable(gl.DEPTH_TEST);
    use(this.shadow);
    gl.uniform2f(this.shadow.low, this.left - 12, this.back - 12);
    gl.uniform2f(this.shadow.high, this.right + 96, this.front + 96);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);
    use(this.soil);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cells);
    attr(1, 2, 2, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    use(this.grass);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.blades);
    attr(1, 4, 8, 0);
    attr(2, 4, 8, 4);
    gl.uniform1f(this.grass.widthScale, Math.pow(8 / this.density, .58));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 18, this.count * this.density);
  }
}
