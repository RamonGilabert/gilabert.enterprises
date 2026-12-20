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

  // The same projection locates each pixel, the brush and the birth of
  // a new sheet. Contact coordinates are constant across the triangle,
  // so only the vertex stage needs to project them.
  const fieldSource = `
    precision highp float;
    uniform vec2 u_frame;
    uniform float u_time;
    uniform vec4 u_touch;
    varying vec2 v_touch;
    varying vec4 v_history;
    varying vec4 v_seed0, v_seed1, v_seed2;
    varying vec4 v_seed3, v_seed4, v_seed5;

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

    vec2 sheetUV(vec2 field) {
      float span = clamp(.65+.206*u_frame.x/u_frame.y,.807,1.28);
      return .5+(field-vec2(0.,.5))*vec2(.645/span,.54);
    }
    float skyTime(float seconds) { return 6.12 + (seconds-12.)*.093; }
    vec2 project(vec2 uv, float t, out vec4 air) {
      float aspect = u_frame.x/u_frame.y;
      float y = uv.y;
      // Recede towards the magnetic zenith. Preserve both banks on phones.
      float x = (uv.x-.5) * clamp(.65+.206*aspect,.807,1.28);
      x = (x - .061*(y-.35))/(1.-.32*(y-.35));
      // A large, slow curl displaces a smaller fold. The differing heights
      // prevent the entire curtain from resolving into straight bars.
      float longWave = noise(vec2(x*3.6+t*.12, t*.24+3.9));
      float eddy = noise(vec2(x*5.8+.17*t,1.92-y*2.16+.053*t));
      vec2 field = vec2(9.*x - t*.16, 3.4*y + .16*t);
      float twist = noise(field + vec2(eddy, longWave)*1.64);
      float fine = noise(field * 2.16 + vec2(twist*.95,eddy*.7));
      float warp = .055*(longWave-.5) + .044*(eddy-.5) + .015*(twist-.5);
      float u = x + warp + .009*(fine-.5);
      float v = y + .054*(longWave-.5) + .044*(eddy-.5) + .043*(twist-.5)+.015*(fine-.5);
      air = vec4(x, longWave, eddy, twist);
      return vec2(u,v);
    }
    // Use one description of the six lower edges for both shading and flow.
    // The main curtain folds back over itself twice.
    struct Folds {
      vec3 front;
      vec3 sides;
      vec3 frontLight;
      vec3 sideLight;
      vec3 arc;
      float depth;
    };
    float gaussian(float x) { return exp(-x*x); }
    float root(float v) { return sqrt(.5*(v + sqrt(v*v+.001))); }
    Folds folds(float u, float x, float t) {
      float left = .059 + .056*sin(t*.93) + .011*sin(t*1.85);
      float right = .198 + .023*cos(t*.85);
      float q = (u-left) / (right-left);
      float a = root(q), b = root(1.-q);
      float begin = smoothstep(-.164,.081,q);
      float end = 1. - smoothstep(.92,1.155,q);
      float rise = .511 + .063*sin(t*.77);
      float dip = .303 + .041*sin(t*.92);
      float brim = rise + .164*a + .024*q*q + .35*q*q*q + .033*q*sin(q*6.+t*.4);
      float turn = mix(rise,dip,a/(a+b));
      float tail = dip - .232*b + .074*(1.-q);
      float nearEdge = begin * (.83+.81*gaussian(q/.22)+.39*gaussian((q-.95)/.27));
      float farEdge = end * smoothstep(.26,1.,q);
      float inside = begin*end*(.24+.35*gaussian(q/.32)+.22*gaussian((1.-q)/.32));
      // Spread the light where projection compresses a steep edge.
      float compressed = 1.-smoothstep(.085,.17,right-left);
      float depth = 1.06+(.47+.45*compressed)*smoothstep(.50,1.02,q);

      float west = t-5.68;
      float s = u + .253 - .049*sin(west*.75+.27);
      float lip = .338 + .069*sin(9.*s - .4+west*.72) + .044*cos(22.*s+west*.50);
      lip += 5.28*s*s + .046*sin(16.*s+.4+west*.79) + .02*sin(27.*s+west*.81);
      float luminous = (.69+.29*sin(22.*s+west*.91+1.8)) * (1.-smoothstep(.052,.187,s));
      float caustic = .188+.039*cos(x*8.-.2+t*.63)+.029*sin(x*17.3+t*.56);
      float east = u-.419-.043*cos(t*.6);
      return Folds(vec3(brim,turn,tail),
        vec3(lip,caustic+1.07*(x+.28)*(x+.28),.207+.045*sin(t+1.3)+7.6*east*east+.43*east),
        vec3(nearEdge,inside,farEdge*.64),
        vec3(luminous*.89,.66*(1.-smoothstep(-.33,.002,x)),.67*smoothstep(.28,.48,x)),
        vec3(.116*a+.095*q+3.15,3.15-.104*a+.076*(b-1.),2.97-.119*b),depth);
    }

  `;
  // Lay down a low-resolution map of the four layers of a drawn sheet.
  // A segment contributes its length in the field, independent of event
  // rate. The sky shader resolves the fine structure at sky resolution.
  const trailVertex = fieldSource + `
    uniform float u_still;
    attribute vec4 a_knot;  // position, time of contact, distance along curve
    attribute vec4 a_span;  // corner of quad, step along curve
    varying vec2 v_local;
    varying vec4 v_mass;
    attribute vec4 a_rest;  // relaxed curve, release time and phase
    varying vec2 v_rise;

    // Project onto the local normal of each fold. A weighted neighbourhood
    // avoids switching abruptly between two nearby, differently tilted arcs.
    vec3 attraction(float y, vec3 edge, vec3 slope, vec3 light) {
      vec3 dy = clamp(y-edge-.012,vec3(-.8),vec3(.8));
      slope = clamp(slope,vec3(-38.),vec3(38.));
      vec3 k = 1./(1.+slope*slope);
      vec3 distance2 = dy*dy*k;
      vec3 w = light*exp(-distance2*47.)*(1.-smoothstep(vec3(.19),vec3(.44),abs(dy)));
      vec3 toward = dy*k*w;
      return vec3(dot(toward,slope),-dot(toward,vec3(1.)),dot(w,vec3(1.)));
    }
    vec3 between(float y, Folds a, Folds b) {
      return attraction(y,.5*(a.front+b.front),(b.front-a.front)*50.,
                        .5*(a.frontLight+b.frontLight))
           + attraction(y,.5*(a.sides+b.sides),(b.sides-a.sides)*50.,
                        .5*(a.sideLight+b.sideLight));
    }
    vec3 neighbours(vec2 p, float x, float t) {
      // Average three adjacent normals. Approaching a steep fold should
      // turn the new curtain gradually, even across a very tight bend.
      Folds a = folds(p.x-.03,x-.03,t);
      Folds b = folds(p.x-.01,x-.01,t);
      Folds c = folds(p.x+.01,x+.01,t);
      Folds d = folds(p.x+.03,x+.03,t);
      vec3 f = .25*(between(p.y,a,b)+between(p.y,c,d))+.50*between(p.y,b,c);
      return f/(.24+f.z);
    }

    void main() {
      float age = max(0.,u_time-a_knot.z);
      float t = skyTime(u_time);
      float s = a_knot.w;
      float released = a_rest.z < 0. ? 0. : max(0.,u_time-a_rest.z);
      float freeTime = u_still > .5 ? 0. : released;
      float relax = 1.-exp(-.38*freeTime*freeTime);
      float flow = freeTime*freeTime/(freeTime+1.25);
      vec4 air;
      vec2 uv = mix(a_knot.xy,a_rest.xy,relax*.86);
      vec2 point = project(uv,u_still > .5 ? t : skyTime(a_knot.z),air);
      float gust = noise(vec2(4.4*s+t*.35, .61*t+2.));
      float flutter = noise(vec2(13.8*s-t*.8, t*.49));
      float life = .67*gust + .33*flutter;
      float passing = noise(vec2(7.4*s-.46*flow,t*.64-.22*flow));
      life = mix(life,passing,.51*relax);
      vec2 stepUV = a_span.zw;
      float joining = 0.;
      if (u_still < .5) {
        // Small, irregular pleats emerge along the stroke while it forms.
        float unfurl = smoothstep(0.,.77,age);
        point.y += (.021+.018*unfurl)*(gust-.5)+.012*(flutter-.5)
                 + (.005+.008*unfurl)*sin(17.*s+.81*t+gust);
        if (freeTime > 0.) {
          // Broad flow carries the sheet while a smaller fold travels along it.
          float phase = a_rest.w;
          float shear = 4.2*s + .29*flow - phase;
          float longWave = 5.7*s + .53*flow + .73*t + .38*sin(shear);
          float ripple = 12.2*s - .60*flow + .64*sin(shear+.9);
          float current = 3.1*point.x + 2.3*point.y + phase + .21*flow;
          float side = cos(phase) > 0. ? 1. : -1.;
          vec2 drift = vec2(.068*side,.037+.032*sin(current));
          drift *= 1.-exp(-.55*flow);
          drift.x += relax*(.042*sin(longWave)+.011*sin(ripple));
          drift.y += relax*(.062*cos(longWave-.6)+.015*sin(ripple+t)
                           +.014*(flutter-.5));
          // Carry the tangent with the travelling fold. Stretched sections
          // keep their continuity and compressed sections stay translucent.
          float slope = 5.7 + 1.596*cos(shear);
          float rate = 12.2 + 2.688*cos(shear+.9);
          vec2 tangent = vec2(.042*slope*cos(longWave)+.011*rate*cos(ripple),
                             -.062*slope*sin(longWave-.6)+.015*rate*cos(ripple+t));
          stepUV += .84*relax*length(stepUV)*tangent;
          vec3 nearFold = neighbours(point+drift,air.x+drift.x,t);
          float settle = smoothstep(.2,6.6,freeTime);
          joining = settle*nearFold.z;
          point += drift + 1.12*settle*nearFold.xy;
        }
      }

      // Give steep and vertical gestures a finite width. Normalise each
      // layer by the distance crossed so a turn never becomes a hot spot.
      float steep = abs(stepUV.y)/max(.00001,length(stepUV));
      float crosswind = (.30-.56*smoothstep(-.16,.15,point.x))*pow(steep,4.);
      float width = .011 + .0017*steep + .0015*relax + .0027*joining;
      float height = .47 + .74*life + .115*relax;
      vec2 offset = vec2(a_span.x*3.25*width, (.29+.51*a_span.y)*height);
      v_local = vec2(offset.x/width, offset.y/height);
      offset.x += crosswind*offset.y;
      vec4 across = ((stepUV.x-crosswind*stepUV.y)*.56419/width) / vec4(1.,1.13,1.24,1.54);
      vec4 up = (stepUV.y/height) / vec4(.042,.148,.208,.365);
      vec4 mass = sqrt(across*across + up*up);

      // First the low edge catches, then rays climb the curtain. At the
      // end the bright folds go quiet before the last diffuse green.
      float wait = .13*(1.-life);
      float rise = smoothstep(0.,.13+wait*.41,age);
      float grow = smoothstep(wait,.74+wait,age);
      // A slow drawing remains legible until release. The oldest rays
      // soften first while younger light continues flowing into the sky.
      float lived = released + min(2.,max(0.,age-released)*.37);
      float late = 1.71*gust + .87*flutter;
      vec4 fade = 1.-smoothstep(vec4(4.4,4.9,4.7,5.6)+late,
                               vec4(10.7,11.35,10.8,12.2)+.68*late,vec4(lived));
      vec4 share = mix(vec4(1.),vec4(.58,.79,1.08,1.18),joining);
      v_mass = mass * fade * share * (.34+.76*life+.08*relax)
             * vec4(.39*rise+.61*grow, .25*rise+.75*grow, grow, .32*rise+.68*grow);
      v_rise = vec2(age,wait);
      if (u_still > .5) {
        // The reduced-motion sky runs at one quarter speed.
        v_mass = mass*.53*(1.-smoothstep(.45,1.25,age));
        v_rise = vec2(2.,0.);
      }
      gl_Position = vec4(2.*sheetUV(point+offset)-1.,0.,1.);
    }
  `;
  const trailFragment = `
    precision highp float;
    varying vec2 v_local;
    varying vec4 v_mass;
    varying vec2 v_rise;
    void main() {
      float x = v_local.x, y = v_local.y;
      vec4 dx = x / vec4(1.,1.13,1.24,1.54);
      vec4 dy = (y-vec4(.0,.046,.155,.053)) / vec4(.024,.121,.167,.218);
      vec4 density = exp(-dx*dx-dy*dy);
      density.g *= smoothstep(-.062,.023,y);
      density.b *= smoothstep(-.018,.22,y);
      float delay = v_rise.y + max(0.,y)*1.32;
      density.gb *= .24+.76*smoothstep(delay,delay+.62,v_rise.x);
      density.a *= smoothstep(-.22,-.06,y);
      gl_FragColor = v_mass * density;
    }
  `;
  const vertexSource = fieldSource + `
    attribute vec2 a_position;
    uniform vec4 u_history;
    uniform vec4 u_seed0, u_seed1, u_seed2;
    uniform vec4 u_seed3, u_seed4, u_seed5;
    vec4 seedAtBirth(vec4 seed) {
      if (seed.z < 0.) return seed;
      vec4 air;
      return vec4(project(seed.xy,skyTime(u_time-seed.z),air),seed.zw);
    }
    void main() {
      vec4 air;
      float t = skyTime(u_time);
      v_touch = project(u_touch.xy,t,air);
      v_history.xy = project(u_history.xy,t,air);
      v_history.zw = project(u_history.zw,t,air);
      v_seed0 = seedAtBirth(u_seed0);
      v_seed1 = seedAtBirth(u_seed1);
      v_seed2 = seedAtBirth(u_seed2);
      v_seed3 = seedAtBirth(u_seed3);
      v_seed4 = seedAtBirth(u_seed4);
      v_seed5 = seedAtBirth(u_seed5);
      gl_Position = vec4(a_position, 0.0, 1.0);
    }
  `;
  const skySource = fieldSource + `
    uniform vec2 u_resolution;
    uniform sampler2D u_sheet, u_samples;
    uniform float u_drawing;
    uniform float u_intro;

    // A field line conducts light farther up the sheet than across it.
    // Sample recent contact in these coordinates, never in screen space.
    vec3 excitation;
    float contact(vec2 d, vec2 axis) {
      vec2 p = d*axis;
      return exp(-dot(p,p));
    }
    vec3 illumination(vec2 field) {
      if (u_touch.z <= 0.) return vec3(0.);
      float aspect = u_frame.x/u_frame.y;
      vec2 axis = vec2(1.75*aspect/clamp(.65+.206*aspect,.807,1.28),.69)/u_touch.w;
      return u_touch.z * vec3(contact(field-v_touch,axis),
        contact(field-v_history.xy,axis), contact(field-v_history.zw,axis));
    }
    // Positive phase grows a new fold. A negative value encodes energy
    // for an existing one, including curtains made by earlier gestures.
    vec4 classify(vec4 tap, float index) {
      if (tap.z < 0.) return tap;
      vec3 pixel = texture2D(u_samples,vec2((index+.5)/6.,.5)).rgb;
      float light = max(pixel.g-.74*pixel.b,.26*pixel.g);
      if (light > .082) tap.w = -(.56+.24*(1.-smoothstep(.08,.31,light)));
      return tap;
    }
    // A tap on light feeds the existing optical layers. The lower fold
    // catches first and the high rays retain it for a little longer.
    float feed(vec2 field, vec4 tap) {
      if (tap.z < 0. || tap.w >= 0.) return 0.;
      vec2 d = field - tap.xy;
      float across = abs(d.x);
      float along = abs(d.y);
      float lag = across*3.25+along*.98;
      float spread = exp(-17.*d.x*d.x-7.5*d.y*d.y);
      float a = tap.z - lag;
      return -tap.w * spread * smoothstep(-.14,.66,a) * (1.-smoothstep(.69,4.22,a));
    }
    float warmth;

    // Fine filaments resolve in small groups, with gaps of diffuse light.
    float hair(float arc, float z, float veil, float t) {
      return noise(vec2(arc*239. + t*1.27, z*7.4 + veil*.93));
    }
    float threads(float strands, float mist, float fine, float veil) {
      float bank = .65+.53*veil;
      return ((strands-.5)*.64 + (fine-.5)*.41)*bank + (mist-.5)*.40;
    }
    float response(float strands, float mist, float veil) {
      float fiber = smoothstep(.16,.86,.47*strands + .32*mist + .21*veil);
      vec3 weights = mix(vec3(.16,.34,.50),vec3(.64,.28,.08),fiber);
      return dot(excitation,weights) * (.24+1.04*fiber);
    }

    // Fine rays disperse into the body of the sheet with altitude.
    vec3 curtain(float h, float seed, float scale, float energy, float t) {
      if (energy <= 0. || h < -1.1*scale || h > 2.9*scale) return vec3(0.);
      float z = h/scale;
      float along = seed + t*.014;
      float pool = noise(vec2(along*7.3 + .23*t, 1.4*z + t*.12 + 1.));
      float arc = along + .012*(pool-.5) + .016*z*sin(12.*along + t*.68);
      float veil = noise(vec2(arc*18.-t*.11, z*2.8 + t*.25+.32));
      float mist = noise(vec2(arc*39.+t*.32, z*5.9 + pool + 2.1));
      float strands = noise(vec2(arc*111. + t*.58, z*4.9 + veil*.74));
      float light = .49*pool + .33*veil + .18*mist;
      float v = z + .022*(veil-.5) + .007*(mist-.5) + .0015*(strands-.5);
      float height = .116 + .197*light;
      float softness = .026 + .028*(1.-veil);
      float body = gaussian(v/mix(softness,height,smoothstep(-.02,.065,v)));
      float haze = gaussian((v-.058)/.295);
      float rim = gaussian((v-.007)/(.026+.026*mist));
      float crest = gaussian((v-.003)/(.016+.022*pool));
      float fine = hair(arc,z,veil,t);
      float detail = threads(strands,mist,fine,veil);
      float diffuse = .245 + 1.23*light*light;
      float beam = gaussian((v-.084)/.185)*smoothstep(-.036,.024,v);
      vec3 green = vec3(.065,1.115,.462);
      vec3 blue = vec3(.049,.47,.50);
      vec3 color = mix(green,blue,smoothstep(.018,.34,v)) * (body*diffuse*(1.+detail*beam));
      color += vec3(.265,.70,.32)*rim*(.12 + 1.12*light*light + .27*detail);
      color += vec3(.215,.39,.20)*crest*smoothstep(.28,.75,.45*pool+.55*veil);
      color += vec3(.028,.166,.145)*haze*(.39+light);
      // Denser strands answer first. Finer veils retain the light longer.
      // Only the rays emit extra light, leaving both the rim and haze alone.
      if (excitation.x + excitation.y + excitation.z > .0001) {
        float charge = response(strands,mist,veil);
        float rays = body * (.36+.88*beam) * (.54+.86*light);
        color += mix(vec3(.245,1.10,.60),blue,smoothstep(.08,.33,v))*rays*charge;
      }
      color *= 1.+warmth*(.70+.25*veil+.33*strands);
      return color * energy;
    }

    // The draw pass stores optical density only. Resolve strands in the
    // same projected field as the sky, including through crossing folds.
    vec3 drawnSheet(vec2 field, float t) {
      if (u_drawing < .5) return vec3(0.);
      float x = field.x, y = field.y;
      float pool = noise(vec2(x*8.3+t*.32, y*2.1-.19*t));
      float arc = x+.016*(pool-.5)+.008*sin(y*8.+x*14.+.67*t);
      float veil = noise(vec2(arc*19.-.26*t, y*3.2+.18*t));
      float mist = noise(vec2(arc*43.+t*.41, y*5.3+pool));
      float strands = noise(vec2(arc*139.+t*.71, y*6.4+veil*.72));
      float fine = hair(arc,y,veil,t);
      vec2 uv = sheetUV(field + vec2(.004*(veil-.5),.022*(veil-.5)+.009*(mist-.5)));
      vec4 layer = texture2D(u_sheet,uv);
      float light = .50*pool+.32*veil+.18*mist;
      float detail = threads(strands,mist,fine,veil);
      vec3 edge = vec3(.32,1.03,.47)*layer.r*(.35+1.41*light*light+.18*mist+.22*detail);
      vec3 body = vec3(.064,1.05,.465)*layer.g*(.26+1.18*light*light)*(1.+.88*detail);
      vec3 rays = vec3(.036,.39,.385)*layer.b*(.20+.72*light*light)*(1.+.49*detail);
      vec3 haze = vec3(.021,.159,.138)*layer.a*(.41+light);
      float charge = response(strands,mist,veil);
      return (edge + body + rays + haze)*(1.+warmth*(.78+.37*strands))
           + vec3(.22,1.,.55)*charge*(layer.g+.4*layer.b)*max(0.,.6+detail);
    }

    // A tap starts a sheet at a fixed position in the magnetic field.
    // Its two ends develop at different speeds, then thin out separately.
    vec3 newSheet(vec2 field, vec4 seed, float t) {
      float age = seed.z;
      if (age < 0. || seed.w < 0.) return vec3(0.);
      float phase = seed.w;
      float wind = phase + .65*t;
      float side = sin(phase) < 0. ? -1. : 1.;
      float s = side*(field.x-seed.x) + .021*sin(age*.47);
      float d = (sqrt(s*s+.00016)-.0126) * mix(1.38,.87,smoothstep(-.04,.04,s));
      if (d > .31) return vec3(0.);
      float start = d*(5.2+.87*cos(phase));
      if (age < start) return vec3(0.);
      float base = seed.y + .085*(1.-smoothstep(0.,.23,seed.y)) - .038*smoothstep(.82,1.,seed.y);
      float lip = base-.066 + .032*sin(wind+age*.29)
                + (.53+.29*cos(phase))*s + 3.8*s*s + 9.4*s*s*s
                + .064*(sin(s*16.+wind)-sin(wind)) + .022*sin(29.*s+phase+.7*t);
      float h = field.y - lip;
      float pocket = noise(vec2(15.*s+phase,wind*.63));
      float wake = start+.34*max(0.,h)+.21*(1.-pocket);
      float onset = .22*smoothstep(start,start+.31,age)
                  + .78*smoothstep(wake,wake+.98+.56*pocket,age);
      float strength = onset*(1.-smoothstep(3.4+start+1.34*pocket,9.1+.9*pocket,age));
      float energy = strength*(1.-smoothstep(.065,.31,d))
                   * (.46+.16*cos(18.*s+wind));
      return curtain(h,field.x+phase+11.,1.02,energy,t*.91);
    }

    void main() {
      vec2 uv = (gl_FragCoord.xy - .5*u_resolution)/u_frame + .5;
      float y = uv.y;
      float t = skyTime(u_time);
      vec4 air;
      vec2 field = project(uv,t,air);
      float x = air.x, longWave = air.y, eddy = air.z, twist = air.w;
      float u = field.x, v = field.y;
      excitation = illumination(field);
      vec4 a = classify(v_seed0,0.), b = classify(v_seed1,1.), c = classify(v_seed2,2.);
      vec4 d = classify(v_seed3,3.), e = classify(v_seed4,4.), f = classify(v_seed5,5.);
      float pulse = feed(field,a)+feed(field,b)+feed(field,c)
                  + feed(field,d)+feed(field,e)+feed(field,f);
      warmth = pulse/(1.+.4*pulse);
      Folds r = folds(u,x,t);
      vec3 aurora = curtain(v-r.front.x,r.arc.x,r.depth,r.frontLight.x,t)
                  + curtain(v-r.front.y,r.arc.y,.70,r.frontLight.y,t)
                  + curtain(v-r.front.z,r.arc.z,.88,r.frontLight.z,t)
                  + curtain(v-r.sides.x,u+1.31,1.17,r.sideLight.x,(t-5.68)*.72)
                  + curtain(v-r.sides.y,u*1.19+7.6,1.20,r.sideLight.y,t*.65)
                  + curtain(v-r.sides.z,u+8.7,.83,r.sideLight.z,t*.51);

      // Young sheets appear behind the brighter, established folds.
      vec3 young = newSheet(field,a,t)+newSheet(field,b,t)+newSheet(field,c,t)
                 + newSheet(field,d,t)+newSheet(field,e,t)+newSheet(field,f,t);
      aurora += young/(1.+1.8*aurora.g+.45*young.g);
      vec3 drawn = drawnSheet(field,t);
      // At an intersection the brighter sheet lends its own fine rays
      // and colour to the new light, so two edges can become one.
      float share = .84*smoothstep(.075,.67,aurora.g);
      vec3 commonLight = aurora * drawn.g/(.16+aurora.g);
      drawn = mix(drawn,commonLight,share)/(1.+.49*aurora.g+.32*drawn.g);

      // A long exposure softens the farthest part of each veil.
      float cloud = noise(vec2(6.*x,4.*y)+t*.04);
      float vapor = noise(vec2(24.*x,16.*y)+cloud*2.);
      float fleck = noise(vec2(82.*x,60.*y)+vapor);
      float atmosphere = .56*noise(vec2(x*2.9-.03*t,y*2.4+.08*t))
                       + .25*cloud + .13*vapor + .06*fleck;
      float diffuse = gaussian((y-.37)/.51);
      float transmission = .77 + .25*cloud + .13*vapor + .05*fleck;
      vec3 sky = mix(vec3(.009,.026,.049),vec3(.022,.165,.193),.44*atmosphere+.49*y);
      sky += vec3(.025,.143,.139)*diffuse*atmosphere*atmosphere*1.42;
      sky += vec3(.023,.048,.046)*gaussian((v-.25)/.31);
      // No baseline across the canvas. The sky continues through the
      // lower margin, with independent falloff for airglow and emission.
      float edge = 1.-.22*smoothstep(.32,.87,length(uv-.5));
      float low = y + .095*(eddy-.5)+.12*(longWave-.5)+.052*(cloud-.5);
      float airglow = .23+.77*smoothstep(-.17,.48,low);
      vec3 background = mix(vec3(.013,.029,.048),sky,airglow);
      vec3 color = mix(vec3(.021,.034,.063),background,smoothstep(0.,.5,u_intro));
      float decay = .12+.88*smoothstep(-.14,.32,low+.106*(twist-.5));
      float opening = .53*longWave+.29*eddy+.18*cloud;
      float reveal = smoothstep(.035+.27*opening,.72+.28*opening,u_intro);
      // A gesture during the opening has its own response time.
      color += (aurora*reveal + drawn)*decay*transmission;
      color = 1. - exp(-color*edge);
      color += (hash(gl_FragCoord.xy+13.7)-.5)*(3.9/255.);
      gl_FragColor = vec4(color,1.);
    }
  `;

  const starVertex = `
    attribute vec4 a_star;
    uniform float u_intro, u_time, u_scale;
    uniform vec4 u_meteor;
    uniform float u_meteorAlpha;
    varying mediump vec3 v_color;
    varying mediump vec2 v_disc;
    void main() {
      vec2 pos = a_star.xy;
      float strength = a_star.z;
      float seed = a_star.w;
      if (strength < 0.0) {
        float f = a_star.x;
        pos = u_meteor.xy - f * u_meteor.zw;
        float taper = 1.0 - f;
        float glow = (f == 0.0) ? .64 : (.21 * taper * taper);
        v_color = vec3(0.77, 0.91, 1.0) * u_meteorAlpha * glow;
        float size = max(3., ceil(3. * u_scale));
        gl_PointSize = size;
        v_disc = vec2(size, (f == 0. ? .66 : .40) * u_scale);
      } else {
        float first = 0.052 + 0.32 * seed;
        float rise = smoothstep(first, first + 0.33, u_intro);
        float flicker = 0.89 + 0.11 * sin(u_time * (0.65 + 1.15 * seed) + 67.0 * seed);
        float intensity = (0.168 + 0.83 * strength) * flicker * rise;
        intensity *= 0.68 + 0.32 * smoothstep(0.04, 0.53, pos.y);
        v_color = mix(vec3(0.72, 0.85, 1.0), vec3(1.0, 0.96, 0.84), seed * seed) * intensity;
        float size = max(3., ceil(3. * u_scale));
        gl_PointSize = size;
        v_disc = vec2(size, (.34 + .36 * strength) * u_scale);
      }
      gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
    }
  `;
  const starFragment = `
    precision mediump float;
    varying mediump vec3 v_color;
    varying mediump vec2 v_disc;
    void main() {
      // A compact core with just a pixel of antialiasing at the rim.
      float r = length(gl_PointCoord - .5) * v_disc.x;
      float shape = 1. - smoothstep(v_disc.y - .60, v_disc.y + .60, r);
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
    const count = Math.max(360, Math.min(5200, Math.round(width * height / 420)));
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
  const meteor = {start: initialTime + 4.5, duration: .98, x: .54, y: .91, dx: -.31, dy: -.22};

  function compile(type, source) {
    const shader = gl.createShader(type);
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    gl.shaderSource(shader, precision && precision.precision ? source : source.replace(/highp/g, 'mediump'));
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader); gl.deleteShader(shader); throw new Error(message);
    }
    return shader;
  }
  function link(vertex, fragment, attribute, names, second, third) {
    const program = gl.createProgram();
    const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, attribute);
    if (second) gl.bindAttribLocation(program, 1, second);
    if (third) gl.bindAttribLocation(program, 2, third);
    gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    const result = {program};
    for (const name of names) result[name] = gl.getUniformLocation(program, name);
    return result;
  }
  // Render the softer sky separately on high-density displays. Composite
  // once, then draw stars and meteors directly in device pixels.
  const screenVertex = `
    attribute vec2 a_screen;
    varying highp vec2 v_uv;
    void main() {
      v_uv = .5 * a_screen + .5;
      gl_Position = vec4(a_screen, 0., 1.);
    }
  `;
  const screenFragment = `
    precision highp float;
    uniform sampler2D u_sky;
    varying highp vec2 v_uv;
    void main() { gl_FragColor = texture2D(u_sky, v_uv); }
  `;
  let textureWidth, textureHeight;
  let screen, texture, framebuffer, skyWidth = 0, skyHeight = 0, composite = false;
  function createSurface() {
    textureWidth = textureHeight = 0;
    screen = link(screenVertex, screenFragment, 'a_screen', ['u_sky']);
    gl.useProgram(screen.program);
    gl.uniform1i(screen.u_sky, 0);
    texture = gl.createTexture();
    framebuffer = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  function sizeSurface(w, h) {
    const screenBudget = coarsePointer.matches ? 4250000 : 8400000;
    scale = Math.min(devicePixelRatio || 1, 3, Math.sqrt(screenBudget / (width * height)));
    let nativeW = Math.max(1, Math.round(width * scale));
    let nativeH = Math.max(1, Math.round(height * scale));
    composite = nativeW !== w || nativeH !== h;
    if (composite) {
      if (!screen) createSurface();
      if (textureWidth !== w || textureHeight !== h) {
        textureWidth = w; textureHeight = h;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        nativeW = w; nativeH = h; scale = w / width;
        composite = false;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    skyWidth = w;
    skyHeight = h;
    if (canvas.width !== nativeW) canvas.width = nativeW;
    if (canvas.height !== nativeH) canvas.height = nativeH;
  }

  // Resample the stroke by distance. Keep only a bounded history, even
  // through repeated scribbles, and upload the curve only when it changes.
  const capacity = 960, stride = 6 * 12, traceLife = 14;
  const vertices = new Float32Array(capacity * stride);
  const corners = [-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1];
  const knots = [];
  let first = 0, dirty = false, pen = null;
  let trail, trailBuffer, mapTexture, mapFrame, mapWidth, mapHeight;
  function addKnot(x, y, birth, arc, dx, dy, taper = 1) {
    if (first) { knots.splice(0, first); first = 0; }
    if (knots.length === capacity) knots.shift();
    knots.push({x, y, birth, arc, dx, dy, taper, stroke: pen, size: Math.hypot(dx,dy)});
    dirty = true;
  }

  // Two scales of the same curve. The close fit tracks the hand. On
  // release the sheet eases towards a longer arc, preserving turns.
  function uploadCurve() {
    let offset = 0;
    for (let i = 0; i < knots.length; ++i) {
      const knot = knots[i];
      let x = 0, y = 0, dx = 0, dy = 0, total = 0;
      let softX = 0, softY = 0, softTotal = 0;
      const last = Math.min(knots.length, i + 30);
      for (let j = Math.max(0, i - 29); j < last; ++j) {
        const p = knots[j];
        if (p.stroke !== knot.stroke) continue;
        const d = p.arc - knot.arc;
        if (Math.abs(d) > .143) continue;
        const broad = (1 - (d/.143)**2)**2 * p.size;
        softX += p.x * broad; softY += p.y * broad; softTotal += broad;
        if (Math.abs(d) >= .055 || Math.abs(p.birth - knot.birth) > .34) continue;
        const w = (1 - (d/.055)**2)**2;
        const weight = p.size * w;
        x += p.x * weight; y += p.y * weight;
        dx += p.dx * w; dy += p.dy * w;
        total += weight;
      }
      const tail = Math.min(1, (capacity - knots.length + i) / 44);
      const power = knot.size * knot.taper * tail / total;
      for (let j = 0; j < 12; j += 2) {
        vertices[offset++] = x / total; vertices[offset++] = y / total;
        vertices[offset++] = knot.birth; vertices[offset++] = knot.arc;
        vertices[offset++] = corners[j]; vertices[offset++] = corners[j + 1];
        vertices[offset++] = dx * power; vertices[offset++] = dy * power;
        vertices[offset++] = softX / softTotal; vertices[offset++] = softY / softTotal;
        vertices[offset++] = knot.stroke.release; vertices[offset++] = knot.stroke.phase;
      }
    }
    gl.bufferData(gl.ARRAY_BUFFER, vertices.subarray(0,offset), gl.DYNAMIC_DRAW);
    dirty = false;
  }

  function liftPen() {
    if (pen?.span) {
      pen.release = time;
      dirty = true;
    }
    pen = null;
  }

  // Ease each end out along the last tangent to avoid a cut across the rays.
  function feather(direction) {
    const {x, y, arc, tx, ty, span} = pen;
    const curl = .97 * Math.sin(7.8*arc);
    if (Math.hypot(tx, ty) < .1) return;
    const tip = [];
    const steps = 12 + Math.round(2*Math.cos(arc*4.1));
    let u = x, v = y;
    for (let i = 0; i < steps; i++) {
      const f = (i + .5) / steps, a = f * curl;
      const dx = direction*.008*(tx*Math.cos(a) - ty*Math.sin(a));
      const dy = direction*.008*(tx*Math.sin(a) + ty*Math.cos(a));
      const weight = 1 - f*f*(3 - 2*f);
      tip.push([u+.5*dx/span, v+.5*dy, time, arc + direction*(i+.5)*.008,
        dx*direction, dy*direction, weight]);
      u += dx/span; v += dy;
    }
    if (direction < 0) tip.reverse();
    for (const point of tip) addKnot(...point);
  }

  function extendStroke(x, y, end = false) {
    if (!pen) return;
    if (paused) { liftPen(); return; }
    if (tap && Math.hypot(x - tap.x, y - tap.y) <= tapSlop) return;
    const u = clamp(x / viewWidth), v = 1 - clamp(y / viewHeight);
    const span = Math.max(.807, Math.min(1.28, .65 + .206 * viewWidth / viewHeight));
    const du = u - pen.x, dv = v - pen.y;
    const distance = Math.hypot(du * span, dv);
    if (distance < (end || tap ? .0001 : .006)) return;
    const blend = tap ? 1 : 1 - Math.exp(-distance/.028);
    pen.tx += (du*span/distance - pen.tx)*blend;
    pen.ty += (dv/distance - pen.ty)*blend;
    if (tap) {
      tap = null;
      pen.span = span;
      pen.arc = pen.phase = phase();
      pen.time = time;
      feather(-1);
    }
    const steps = Math.ceil(distance / .009);
    const elapsed = Math.min(.05, time - pen.time);
    for (let i = 0; i < steps; ++i) {
      const f = (i + .5) / steps;
      addKnot(pen.x + du * f, pen.y + dv * f, time - elapsed * (1 - f),
        pen.arc + distance * f, du * span / steps, dv / steps);
    }
    pen.x = u; pen.y = v; pen.arc += distance; pen.time = time;
  }

  function createMap() {
    trail = link(trailVertex, trailFragment, 'a_knot', ['u_frame','u_time','u_still'], 'a_span', 'a_rest');
    trailBuffer = gl.createBuffer();
    dirty = true;
    mapTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, mapTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    mapWidth = coarsePointer.matches ? 384 : 512;
    mapHeight = 320;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, mapWidth, mapHeight, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, null);
    mapFrame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, mapFrame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mapTexture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(mapFrame);
      mapFrame = null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  function drawMap() {
    const lifetime = reducedMotion.matches ? 1.25 : traceLife;
    while (first < knots.length) {
      const knot = knots[first];
      const start = reducedMotion.matches ? knot.birth : knot.stroke.release;
      if (start < 0 || time - start < lifetime) break;
      first++;
    }
    if (first === knots.length) {
      knots.length = first = 0;
      return false;
    }
    if (!mapFrame) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, mapFrame);
    gl.viewport(0, 0, mapWidth, mapHeight);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.useProgram(trail.program);
    gl.uniform2f(trail.u_frame, viewWidth, viewHeight);
    gl.uniform1f(trail.u_time, time);
    gl.uniform1f(trail.u_still, reducedMotion.matches ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, trailBuffer);
    if (dirty) uploadCurve();
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 48, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 16);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 32);
    gl.drawArrays(gl.TRIANGLES, first * 6, (knots.length - first) * 6);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  function initialize() {
    screen = texture = framebuffer = null;
    skyWidth = skyHeight = 0;
    sky = link(vertexSource, skySource, 'a_position', ['u_resolution','u_frame','u_time','u_intro',
      'u_touch','u_history','u_seed0','u_seed1','u_seed2','u_sheet','u_drawing',
      'u_seed3','u_seed4','u_seed5','u_samples']);
    gl.useProgram(sky.program);
    gl.uniform1i(sky.u_sheet, 0);
    gl.uniform1i(sky.u_samples, 1);
    createSamples();
    createMap();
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
    const changed = rect.width !== width || rect.height !== height ||
      view.clientWidth !== viewWidth || view.clientHeight !== viewHeight;
    width = Math.max(1, rect.width); height = Math.max(1, rect.height);
    viewWidth = Math.max(1, view.clientWidth);
    viewHeight = Math.max(1, view.clientHeight);
    visibleX = viewWidth / width;
    visibleY = viewHeight / height;
    const budget = coarsePointer.matches ? 520000 : 950000;
    const skyScale = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(budget / (width * height))) * quality;
    const w = Math.max(1, Math.round(width * skyScale));
    const h = Math.max(1, Math.round(height * skyScale));
    sizeSurface(w, h);
    if (changed || !count) {
      const points = starsFor(width, height);
      count = points.length / 4 - meteorPoints;
      gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      clearInput();
    }
    gl.useProgram(sky.program);
    gl.uniform2f(sky.u_resolution, w, h);
    gl.uniform2f(sky.u_frame, w * visibleX, h * visibleY);
    gl.useProgram(stars.program);
    gl.uniform1f(stars.u_scale, Math.max(0.83, scale));
    draw();
  }

  // Each crossing is brief and independent of pointer motion. Vary the angle and cadence.
  function crossing() {
    if (reducedMotion.matches || time < meteor.start) return;
    const u = (time - meteor.start) / meteor.duration;
    if (u >= 1) {
      const direction = Math.random() < 0.5 ? -1 : 1;
      meteor.start = time + 4 + 6 * Math.random();
      meteor.duration = .70 + .48 * Math.random();
      meteor.x = 0.12 + 0.34 * Math.random() + (direction < 0 ? 0.42 : 0);
      meteor.y = .50 + .46 * Math.random();
      meteor.dx = direction * (0.31 + 0.11 * Math.random());
      meteor.dy = -(.105 + .17 * Math.random());
      return;
    }
    const dx = meteor.dx * Math.min(1.15, 1.42 * viewHeight / viewWidth) * visibleX;
    const dy = meteor.dy * Math.min(1, 1.28 * viewWidth / viewHeight) * visibleY;
    const length = Math.max(1, Math.hypot(dx * canvas.width, dy * canvas.height));
    const tail = Math.min(0.22, 90 * scale / length);
    const glow = Math.sin(Math.PI * Math.pow(u, 0.82));
    gl.uniform4f(stars.u_meteor, 0.5 + (meteor.x - 0.5) * visibleX + u * dx,
      0.5 + (meteor.y - 0.5) * visibleY + u * dy, tail * dx, tail * dy);
    gl.uniform1f(stars.u_meteorAlpha, glow * glow * Math.min(1, length * tail / (78 * scale)));
    gl.drawArrays(gl.POINTS, count, meteorPoints);
  }
  function draw() {
    const drawing = drawMap();
    gl.disable(gl.BLEND);
    if (composite) gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, skyWidth, skyHeight);
    gl.useProgram(sky.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1f(sky.u_time, time);
    gl.uniform1f(sky.u_intro, intro);
    gl.uniform1f(sky.u_drawing, drawing ? 1 : 0);
    gl.bindTexture(gl.TEXTURE_2D, mapTexture);
    const radius = Math.min(.21, Math.max(.115, .24 * viewWidth / viewHeight));
    gl.uniform4f(sky.u_touch, px, py, gain, radius);
    gl.uniform4f(sky.u_history, recentX, recentY, priorX, priorY);
    for (const seed of sheets) {
      const age = time - seed.start;
      const active = !reducedMotion.matches && age < lifetime;
      gl.uniform4f(sky[seed.uniform], seed.x, seed.y, active ? age : -1, seed.phase);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    resolveTaps();
    gl.bindTexture(gl.TEXTURE_2D, null);

    if (composite) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(screen.program);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    gl.enable(gl.BLEND);
    gl.useProgram(stars.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, starBuffer);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.uniform1f(stars.u_intro, intro);
    gl.uniform1f(stars.u_time, time);
    gl.drawArrays(gl.POINTS, 0, count);
    crossing();
  }

  function schedule() {
    if (!frame && !lost && inView && !document.hidden && (!paused || reacting() || intro < 1)) {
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
    if (reacting()) updateLight(delta);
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

  // Store the sky under each contact before stars are composited. The
  // shader can distinguish open sky from light without a CPU readback.
  const lifetime = 10, tapSlop = 12;
  const taps = [], sheets = Array.from({length: 6}, (_,i) =>
    ({uniform: 'u_seed' + i, x: .5, y: .5, phase: 0, start: -Infinity}));
  let sequence = 0, tap = null, samples;
  function phase() {
    return (++sequence * Math.PI * (3 - Math.sqrt(5))) % (2 * Math.PI);
  }
  function createSamples() {
    samples = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, samples);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 2*sheets.length, 2, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    gl.activeTexture(gl.TEXTURE0);
    for (const seed of sheets) seed.start = -Infinity;
  }
  function tapSky(x, y) {
    if (!paused && !reducedMotion.matches) taps.push({x: x / viewWidth, y: 1 - y / viewHeight});
  }
  function resolveTaps() {
    if (!taps.length) return;
    gl.activeTexture(gl.TEXTURE1);
    for (const {x,y} of taps) {
      const index = sheets.findIndex(s => time - s.start >= lifetime);
      if (index < 0) break;
      const sx = (.5 + (x-.5)*visibleX)*skyWidth;
      const sy = (.5 + (y-.5)*visibleY)*skyHeight;
      const w = Math.min(2,skyWidth), h = Math.min(2,skyHeight);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 2*index, 0,
        Math.min(skyWidth-w, Math.max(0,Math.round(sx-w/2))),
        Math.min(skyHeight-h, Math.max(0,Math.round(sy-h/2))), w, h);
      const seed = sheets[index];
      seed.x = x; seed.y = y; seed.start = time;
      seed.phase = phase();
    }
    gl.activeTexture(gl.TEXTURE0);
    taps.length = 0;
  }

  // Keep two short memories of the contact path. Time constants in seconds.
  const response = {follow: .035, rise: .083, fall: .36, linger: .15, hover: .22, press: .32};
  let hand = null, contact = null, pending = false;
  let px = .5, py = .5, gain = 0, energy = 0, linger = 0, peak = 0;
  const clamp = x => Math.max(0, Math.min(1, x));
  let recentX = .5, recentY = .5, priorX = .5, priorY = .5;

  function reacting() {
    return pending || linger > 0 || contact !== null || gain > 0;
  }
  function updateLight(dt) {
    pending = false;
    const still = reducedMotion.matches;
    if (hand) {
      const f = still ? 1 : 1 - Math.exp(-dt / response.follow);
      px += (hand.x / viewWidth - px) * f;
      py += (1 - hand.y / viewHeight - py) * f;
    }
    const follow = still ? 1 : 1 - Math.exp(-dt / .078);
    recentX += (px - recentX) * follow;
    recentY += (py - recentY) * follow;
    priorX += (recentX - priorX) * follow;
    priorY += (recentY - priorY) * follow;
    const target = contact !== null || linger > 0 ? peak : 0;
    if (still) {
      gain = energy = Math.min(.12, target);
    } else {
      // Let the light build and decay continuously across changes of direction.
      const tau = target > energy ? response.rise : response.fall;
      energy += (target - energy) * (1 - Math.exp(-dt / tau));
      gain += (energy - gain) * (1 - Math.exp(-dt / .054));
      if (!target && gain < .001) gain = energy = 0;
    }
    linger = Math.max(0, linger - dt);
  }
  function clearInput() {
    liftPen();
    tap = hand = contact = null;
    pending = false;
    gain = energy = linger = peak = 0;
  }
  function moveTo(x, y, start = false) {
    x = Math.max(0, Math.min(viewWidth, x));
    y = Math.max(0, Math.min(viewHeight, y));
    if (tap && Math.hypot(x - tap.x, y - tap.y) > tapSlop) tap = null;
    if (start || !hand || !gain) {
      px = recentX = priorX = x / viewWidth;
      py = recentY = priorY = 1 - y / viewHeight;
    }
    hand = {x, y};
    peak = contact === null ? response.hover : response.press;
    linger = response.linger;
    schedule();
  }
  function press(id, x, y) {
    if (contact !== null) return;
    contact = id;
    moveTo(x, y, true);
    tap = hand;
    if (!paused && mapFrame) {
      pen = {x: px, y: py, arc: 0, tx: 0, ty: 0, release: -1, time};
    }
  }
  function release(id, complete = false) {
    if (contact !== id) return;
    if (complete && tap) tapSky(tap.x, tap.y);
    else if (complete && pen?.span && !paused) feather(1);
    liftPen();
    tap = hand = contact = null;
    schedule();
  }
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button > 0 || contact !== null) return;
    canvas.setPointerCapture(event.pointerId);
    press(event.pointerId, event.clientX, event.clientY);
  });
  canvas.addEventListener('pointermove', event => {
    if (!event.isPrimary || (contact !== null && contact !== event.pointerId)) return;
    if (event.pointerType === 'touch' && contact === null) return;
    if (pen) {
      for (const sample of event.getCoalescedEvents?.() || []) {
        extendStroke(sample.clientX, sample.clientY);
      }
      extendStroke(event.clientX, event.clientY);
    }
    moveTo(event.clientX, event.clientY);
  }, {passive: true});
  canvas.addEventListener('pointerup', event => {
    if (contact !== event.pointerId) return;
    extendStroke(event.clientX, event.clientY, true);
    if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > tapSlop) tap = null;
    release(event.pointerId, true);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  });
  for (const name of ['pointercancel','lostpointercapture']) {
    canvas.addEventListener(name, event => release(event.pointerId));
  }
  canvas.addEventListener('pointerleave', () => { if (contact === null) hand = null; });
  canvas.addEventListener('keydown', event => {
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) { paused = !paused; lastTick = lastDraw = 0; schedule(); }
      return;
    }
    const x = hand?.x ?? viewWidth / 2, y = hand?.y ?? viewHeight / 2;
    const dx = event.key === 'ArrowLeft' ? -38 : event.key === 'ArrowRight' ? 38 : 0;
    const dy = event.key === 'ArrowDown' ? 38 : event.key === 'ArrowUp' ? -38 : 0;
    if ((dx || dy) && (contact === null || contact === 'keyboard')) {
      event.preventDefault();
      if (contact === 'keyboard') extendStroke(x + dx, y + dy);
      moveTo(x + dx, y + dy);
    } else if (event.key === 'Enter' && !event.repeat) {
      press('keyboard', x, y);
    }
  });
  canvas.addEventListener('keyup', event => { if (event.key === 'Enter') release('keyboard', true); });
  canvas.addEventListener('blur', () => release('keyboard'));
  window.addEventListener('blur', () => { if (contact !== null) release(contact); });

  reducedMotion.addEventListener?.('change', () => {
    // Do not release an active pointer or key when the media event arrives.
    knots.length = first = 0;
    taps.length = 0;
    for (const seed of sheets) seed.start = -Infinity;
    pending = true;
    schedule();
  });
  function suspend() {
    // A paused canvas still needs one clean frame when the page returns.
    const refresh = gain > 0;
    clearInput();
    pending = refresh;
    cancelAnimationFrame(frame);
    frame = lastTick = lastDraw = accumulator = 0;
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
