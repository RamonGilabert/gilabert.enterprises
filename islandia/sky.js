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

  // One history texel per real contact. The extra row keeps the oldest
  // retained knot's lookback inside the ring when it wraps.
  const capacity = 960, stepSize = .009, lookback = 48;
  const columns = 64, rows = Math.ceil((capacity + lookback) / columns);

  const hashSource = `
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
  `;

  // Round the final colour once, at display resolution. Stagger the
  // thresholds so all three channels don't jump together in a gradient.
  const displaySource = `
    vec4 displayPixel(vec3 color, float threshold) {
      vec3 dither = fract(threshold + vec3(1./3., 0., 2./3.)) - .5;
      return vec4(color + dither/255., 1.);
    }
  `;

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

    ${hashSource}
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
    }

    vec2 lightUV(float slot) {
      const vec2 size = vec2(${columns}.,${rows}.);
      return (mod(vec2(slot,floor(slot/size.x)),size)+.5)/size;
    }
    vec2 sheetUV(vec2 field) {
      float span = clamp(.65+.206*u_frame.x/u_frame.y,.807,1.28);
      return .5+(field-vec2(0.,.5))*vec2(.645/span,.54);
    }
    // Bright groups travel at the same magnetic longitude across veils.
    float pocketAt(float ribbon, float y, float dt) {
      return noise(vec2(9.7*ribbon+.94*dt+4.,y*1.25-.83*dt));
    }
    float skyTime(float seconds) { return 6.12 + (seconds-12.)*.119; }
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
      // A broad current passes through the sky. Every curtain, including
      // freshly drawn light, is projected through the same moving field.
      float dt = t-6.12;
      float tide = noise(vec2(1.65*x+.78*y+.84*dt, 3.17-.31*dt));
      float lift = noise(vec2(2.28*x-.93*dt+6.8, 2.2+.91*y+.23*dt));
      float warp = .050*(longWave-.5) + .039*(eddy-.5) + .014*(twist-.5);
      float u = x + warp + .009*(fine-.5) + (.073+.033*y)*(tide-.5);
      float v = y + .048*(longWave-.5) + .037*(eddy-.5) + .041*(twist-.5)
               + .014*(fine-.5) + .080*(lift-.5);
      air = vec4(x, longWave, eddy, twist);
      return vec2(u,v);
    }
    // The same six lower edges govern illumination and absorption.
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
    // The drawn and ambient curtains use the same moving folds.
    struct Banks {
      float t, roll;
      float left, right, rise, dip;
      float west, westX, eastX, eastY;
    };
    Banks banksAt(float clock) {
      // Broad folds evolve independently of the much finer rays.
      float t = 6.12 + 1.55*(clock-6.12);
      float roll = clock-6.12;
      float left = .059 + .052*sin(t*.93) + .010*sin(t*1.85);
      float right = .198 + .023*cos(t*.85) + .027*sin(1.86*roll);
      // The forward curtain also sweeps sideways as the fold opens.
      float sweep = .019*sin(2.55*roll-.95) + .009*sin(1.24*roll-.5);
      left += sweep;
      right += sweep;
      // Leave enough room for the inner fold to turn, even when the
      // two ends travel towards one another.
      float spacing = right-left-.119;
      float open = .5*(sqrt(spacing*spacing+.0012)-spacing);
      left -= .44*open;
      right += .56*open;
      float rise = .511 + .063*sin(t*.77) + .023*sin(roll*1.98);
      float dip = .303 + .041*sin(t*.92) - .035*sin(roll*1.37);
      float west = t-5.68 + .36*sin(roll*1.47);
      return Banks(t,roll,left,right,rise,dip,west,.049*sin(west*.75+.27),
                   .043*cos(t*.6)-.036*sin(roll*1.94),.045*sin(t+1.3));
    }
    float westLip(float s, float west) {
      float lip = .338 + .069*sin(9.*s - .4+west*.72) + .044*cos(22.*s+west*.50);
      lip += 5.28*s*s + .046*sin(16.*s+.4+west*.79) + .02*sin(27.*s+west*.81);
      return lip;
    }
    Folds folds(float u, float x, Banks bank) {
      float left = bank.left, right = bank.right;
      float t = bank.t, roll = bank.roll;
      float rise = bank.rise, dip = bank.dip;
      float q = (u-left) / (right-left);
      float a = root(q), b = root(1.-q);
      float begin = smoothstep(-.164,.081,q);
      float end = 1. - smoothstep(.92,1.155,q);
      float brim = rise + .164*a + .024*q*q + .35*q*q*q + .033*q*sin(q*6.+t*.4);
      float turn = mix(rise,dip,a/(a+b));
      float tail = dip - .232*b + .074*(1.-q);
      float nearEdge = begin * (.83+.81*gaussian(q/.22)+.39*gaussian((q-.95)/.27));
      float farEdge = end * smoothstep(.26,1.,q);
      float inside = begin*end*(.24+.35*gaussian(q/.32)+.22*gaussian((1.-q)/.32));
      // Spread the light where projection compresses a steep edge.
      float compressed = 1.-smoothstep(.085,.17,right-left);
      float depth = 1.06+(.50+.55*compressed)*smoothstep(.50,1.02,q);

      float west = bank.west;
      float s = u + .253 - bank.westX;
      float lip = westLip(s,west);
      float luminous = (.69+.29*sin(22.*s+west*1.39+1.60)) * (1.-smoothstep(.052,.187,s));
      float caustic = .188+.039*cos(x*8.-.2+t*.63)+.036*sin(x*17.3+t*.56+roll*1.05);
      float east = u-.419-bank.eastX;
      return Folds(vec3(brim,turn,tail),
        vec3(lip,caustic+1.07*(x+.28)*(x+.28),.207+bank.eastY+7.6*east*east+.43*east),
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
    attribute vec4 a_knot;   // position, time of contact, distance along curve
    attribute vec4 a_span;   // corner of quad, step along curve
    attribute vec4 a_life;   // release, phase, slot and length of light history
    attribute vec2 a_flow;   // fraction left behind the hand and its time offset
    varying vec2 v_local;
    varying vec4 v_mass;
    varying vec2 v_rise;
    varying vec3 v_fold;

    // Read backwards in the order the hand laid down the stroke.
    // Stop at the start of this stroke even if another line crosses it.
    // Each texel stores emission, colour, segment length and elapsed time.
    #ifdef PICKUP
    uniform highp sampler2D u_light;
    vec3 carried(float age) {
      float distance = 0., seconds = 0.;
      vec3 sum = vec3(0.);
      for (int i = 0; i < ${lookback}; ++i) {
        if (float(i) >= a_life.w || distance >= .34 || seconds >= 2.85) break;
        vec4 source = texture2D(u_light, lightUV(a_life.z-float(i)));
        float lengthHere = ${stepSize}*source.b;
        float d = distance + .5*lengthHere;
        float since = age + seconds;
        // A fast swipe leaves a small delay before the taller rays arrive.
        float arrival = smoothstep(-.07,.26,since-1.48*d);
        float front = gaussian((since-.245-3.88*d)/.53);
        float reach = exp(-3.78*d-.48*seconds)*(1.-smoothstep(.21,.34,d))
                    * (1.-smoothstep(1.68,2.85,seconds));
        float energy = smoothstep(.115,.61,source.r)*lengthHere*reach;
        sum += vec3(1.,source.g,front)*energy*arrival;
        seconds += 3.2*source.a*source.a;
        distance += lengthHere;
      }
      return vec3(1.-exp(-28.*sum.x),sum.y/max(.0001,sum.x),1.-exp(-55.*sum.z));
    }
    #endif

    // Follow the same spot along each moving bank. A steep curtain can
    // slide sideways without its apparent height jumping at that longitude.
    vec2 bankMotion(vec2 p, Banks a, Banks b) {
      float q = smoothstep(a.left-.06,a.right+.05,p.x);
      float above = .7*smoothstep(.21,.62,p.y)+.3*(1.-q);
      vec2 centre = vec2(mix(b.left-a.left,b.right-a.right,q),
                         mix(b.dip-a.dip,b.rise-a.rise,above));
      float u = clamp(p.x+.253-a.westX,-.21,.20);
      vec2 west = vec2(b.westX-a.westX,westLip(u,b.west)-westLip(u,a.west));
      vec2 east = vec2(b.eastX-a.eastX,b.eastY-a.eastY);
      vec2 motion = mix(west,centre,smoothstep(-.23,.03,p.x));
      motion = mix(motion,east,smoothstep(.21,.40,p.x));
      return motion * inversesqrt(1.+70.*dot(motion,motion));
    }

    // Measure how much of this stroke already lies in a luminous sheet.
    // This controls the lifetime of its rim, never its position.
    float occupancy(vec2 p, float x, Banks activeBanks) {
      Folds r = folds(p.x,x,activeBanks);
      vec3 a = clamp((p.y-r.front-.056)/vec3(.206,.144,.174),-4.,4.);
      vec3 b = clamp((p.y-r.sides-.064)/vec3(.222,.206,.176),-4.,4.);
      return dot(r.frontLight,exp(-a*a)) + dot(r.sideLight,exp(-b*b));
    }
    void main() {
      float age = max(0.,u_time-a_knot.z);
      float t = skyTime(u_time);
      float s = a_knot.w;
      float released = a_life.x < 0. ? 0. : max(0.,u_time-a_life.x);
      float settle = smoothstep(0.,8.4,released);
      // Accumulated time in the current. At lift only the last attached
      // part eases into motion. The rest keeps its existing pace.
      float tip = released - .94*(1.-exp(-released/.94));
      float drift = max(0.,age*a_flow.x-a_flow.y) + (1.-a_flow.x)*tip;
      // Ease each section into the sky's current once the hand passes.
      float coast = drift - .48*(1.-exp(-drift/.48));
      // Bound the separation of neighbouring rays through a long hold.
      float span = coast*inversesqrt(1.+age*age/49.);
      float then = u_still > .5 ? t : skyTime(u_time-span);
      vec4 air;
      vec2 point = project(a_knot.xy,then,air);
      float dt = t-6.12;
      // Broad variations in the sheet also control its fine rays.
      float billow = noise(vec2(3.24*s+.86*dt+.37*a_life.y,2.34+.57*dt));
      float roll = noise(vec2(5.82*s+.93*dt+.51*billow,8.5+.55*a_life.y-.54*dt));
      float bank = noise(vec2(4.6*s+t*.73, .41*t+2.));
      float wisp = noise(vec2(13.8*s-t*.83+.42*(roll-.5), t*.59));
      float life = .53*bank + .14*wisp + .33*billow;
      vec3 pickup = vec3(0.);
      #ifdef PICKUP
      if (a_life.w > 0. && age < 7.6) pickup = carried(age);
      #endif
      // The captured light lifts successive pleats, then dissipates.
      float light = pickup.x*(1.-smoothstep(2.3,7.6,age));
      float crest = pickup.z;
      float plume = noise(vec2(8.6*s-.57*t,a_life.y+.42*t));
      float crown = smoothstep(.24,.83,.56*plume+.19*bank+.25*roll);
      vec2 stepUV = a_span.zw;
      float steep = abs(stepUV.y)/max(.00001,length(stepUV));
      float turn = pow(steep,4.);
      float joined = 0., held = 0.;
      if (u_still < .5) {
        Banks now = banksAt(t);
        vec2 motion = bankMotion(point,banksAt(then),now);
        // Only the broad bank and a slow swell move the lower edge.
        // The faster variations are confined to brightness and height.
        point += .74*motion;
        point.y += (.014+.036*smoothstep(0.,2.4,span))*(billow-.5);
        held = smoothstep(.16,.86,age)*(1.-smoothstep(.01,.32,drift));
        float elapsed = released - 2.7*(1.-exp(-released/2.7));
        float wind = noise(vec2(point.x*3.1+air.z,point.y*1.81+.26*a_life.y));
        float vertical = .008-.016*smoothstep(.19,.75,point.y);
        point += elapsed * vec2(-.0037-.0085*wind,vertical+.012*(air.y-.5)+.008*(air.z-.5));
        float density = .50*occupancy(point,air.x,now)
                      + .25*occupancy(point+vec2(.044,0.),air.x+.044,now)
                      + .25*occupancy(point-vec2(.044,0.),air.x-.044,now);
        joined = (1.-exp(-1.86*density))*(.36+.64*settle);
      }

      // The fourth channel carries light a little farther than the
      // visible rim. A nearby curtain can pick it up before edges cross.
      float pocket = pocketAt(point.x+.014*(air.z-.5),point.y,dt);
      float crosswind = (.18-.34*smoothstep(-.16,.15,point.x))*turn;
      float width = .0122+.0016*steep+.0025*settle+.0018*joined+.0016*light+.006*held;
      float height = .48+.36*life+.22*crown+.065*settle+.13*light+.17*pocket;
      // Let the taller rays open gently behind the contact.
      if (u_still < .5) {
        height *= 1.-.19*held;
        crosswind += .044*(pocket-.5)*smoothstep(.04,1.52,age);
      }
      vec2 offset = vec2(a_span.x*6.8*width, (.205+.575*a_span.y)*height);
      v_local = vec2(offset.x/width, offset.y/height);
      offset.x += crosswind*offset.y;
      vec4 across = ((stepUV.x-crosswind*stepUV.y)*.56419/width) / vec4(1.,1.13,1.24,3.25);
      vec4 up = (stepUV.y/height) / vec4(.049,.166,.241,.397);
      vec4 mass = sqrt(across*across + up*up);

      // Veils are visible before the lower lip forms. Patches gather
      // independently, so the contact never draws a uniform bright line.
      float wait = .024+.16*(1.-life);
      float rise = smoothstep(0.,.118+wait*.57,age);
      float gather = smoothstep(wait,.94+wait+.44*(1.-plume),age);
      float grow = smoothstep(.02,.76+.74*(1.-bank),age);
      float lived = released + min(1.8,max(0.,age-released)*.28);
      float late = 1.95*bank + .94*wisp;
      vec4 fade = 1.-smoothstep(vec4(3.83,4.55,5.6,8.1)+late,
                               vec4(10.7,12.7,14.2,15.95)+.67*late,vec4(lived));
      // Vary the exchange along the sheet. As one pocket clears, the
      // glow it carried is passed to the surrounding rays.
      float exchange = noise(vec2(5.3*s-.17*released+.21*t, a_life.y+.55*t));
      float shed = smoothstep(.28,6.8,released) * smoothstep(.12,.88,exchange);
      vec4 share = vec4((1.-.24*settle-.52*joined)*(1.-.85*shed),
                        (1.-.14*settle-.45*joined)*(1.-.51*shed),
                        (1.-.08*settle-.23*joined)*(1.-.29*shed),
                         .15+.59*settle+.25*joined+.44*shed);
      // The inner light follows the bend of the sheet. After a crossing
      // the crest reaches one fold at a time and rises through its rays.
      float beads = smoothstep(.18,.85,.58*wisp+.42*plume);
      float fluting = noise(vec2(8.55*s-t*.64-.58*(1.-exp(-age))+.67*(roll-.5),a_life.y*.45+t*.35));
      float flare = smoothstep(.26,.73,.50*fluting+.30*wisp+.20*pocket);
      float pulse = smoothstep(.18,.77,.46*roll+.34*pocket+.20*wisp);
      vec4 form = vec4((.17*rise+.83*grow)*(.26+.51*beads+.51*flare),
                       .61*rise+.39*gather, .36*rise+.64*gather, .22*rise+.78*grow);
      // Captured mint light gathers near the folds first. Bluer light
      // lifts into the tips, where it lingers after the crest passes.
      vec4 energy = vec4(.36,.66,.82,.74)*light + vec4(1.21,.88,.60,.46)*crest;
      energy.rb *= vec2(1.28-.55*pickup.y,.78+.70*pickup.y);
      vec4 emission = form * (.196+.81*life);
      emission.r *= .60+.47*flare+.33*pulse;
      emission.gb *= vec2(.85+.34*pulse,.80+.45*pulse);
      emission.gb += form.gb * (.12*(1.-smoothstep(.22,.56,life)));
      emission += energy*mix(form, vec4(rise), vec4(.91,.74,.49,.45));
      emission *= 1.-held*vec4(.38,.24,.26,.12);
      v_mass = mass * fade * share * emission;
      v_rise = vec2(age,wait);
      float lift = .014 + (.019+.007*gather)*crown+.009*(roll-.5);
      v_fold = vec3(lift, .45*flare+.33*crown+.22*pulse, crest);
      if (u_still > .5) {
        v_mass = mass*vec4(.53,.53,.53,.22)*(1.-smoothstep(.45,1.25,age));
        v_rise = vec2(3.,0.);
        v_fold = vec3(.08,.22,0.);
      }
      gl_Position = vec4(2.*sheetUV(point+offset)-1.,0.,1.);
    }
  `;
  const trailFragment = `
    precision highp float;
    varying vec2 v_local;
    varying vec4 v_mass;
    varying vec2 v_rise;
    varying vec3 v_fold;
    void main() {
      float x = v_local.x, y = v_local.y;
      vec4 dx = x / vec4(1.,1.13,1.24,3.25);
      vec4 dy = (y-vec4(.0,.066,.152,.051)) / vec4(.023,.148,.211,.271);
      vec4 density = exp(-dx*dx-dy*dy);
      density.g *= smoothstep(-.070,.024,y);
      density.b *= smoothstep(-.024,.18,y);
      // A quieter fold rises inside a few banks. Keep its leading edge
      // soft and let the taller rays fill in behind it.
      float lip = (y-v_fold.x)/(.018+.014*(1.-v_fold.y));
      float silk = exp(-.91*x*x-lip*lip);
      float fold = clamp(.06+.71*v_fold.y+.37*v_fold.z,0.,1.);
      density.r = mix(density.r,1.19*silk,fold);
      density.g += .39*silk*fold;
      float delay = v_rise.y + max(0.,y)*(.89-.3*v_fold.z);
      density.gb *= .57+.43*smoothstep(delay,delay+.79,v_rise.x);
      density.a *= smoothstep(-.37,-.12,y);
      // Leave headroom for overlapping rays in the 8-bit map.
      gl_FragColor = v_mass * density * vec4(.50,.77,1.,1.);
    }
  `;
  const vertexSource = fieldSource + `
    #ifdef PROBE
    attribute vec4 a_probe;
    attribute float a_interval;
    #else
    attribute vec2 a_position;
    #endif
    uniform vec4 u_history;
    uniform vec4 u_seed0, u_seed1, u_seed2;
    uniform vec4 u_seed3, u_seed4, u_seed5;
    vec4 seedAtBirth(vec4 seed) {
      if (seed.z < 0.) return seed;
      vec4 air;
      return vec4(project(seed.xy,skyTime(u_time-seed.z),air),seed.zw);
    }
    void main() {
      #ifdef PROBE
      // One texel per new contact. Reuse the otherwise idle hover varyings.
      v_touch = a_probe.xy;
      v_history = vec4(a_probe.w/${stepSize},sqrt(clamp(a_interval/3.2,0.,1.)),0.,0.);
      gl_Position = vec4(2.*lightUV(a_probe.z)-1.,0.,1.);
      gl_PointSize = 1.;
      #else
      vec4 air;
      float t = skyTime(u_time);
      v_touch = project(u_touch.xy,t,air);
      v_history.xy = project(u_history.xy,t,air);
      v_history.zw = project(u_history.zw,t,air);
      gl_Position = vec4(a_position, 0.0, 1.0);
      #endif
      v_seed0 = seedAtBirth(u_seed0);
      v_seed1 = seedAtBirth(u_seed1);
      v_seed2 = seedAtBirth(u_seed2);
      v_seed3 = seedAtBirth(u_seed3);
      v_seed4 = seedAtBirth(u_seed4);
      v_seed5 = seedAtBirth(u_seed5);
    }
  `;
  const skySource = fieldSource + displaySource + `
    uniform float u_composite;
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
    float warmth, sharedRays;
    // A current travels through irregular pockets of fine rays. All
    // layers at the same magnetic longitude catch it at the same time.
    float current(vec2 field, float t, float eddy) {
      float dt = t-6.12;
      float ribbon = field.x + .014*(eddy-.5);
      float pocket = pocketAt(ribbon,field.y,dt);
      float fine = noise(vec2(105.*ribbon-2.6*dt,field.y*3.36+1.21*dt));
      sharedRays = (fine-.5)*(.37+.26*pocket);
      return .71 + .62*smoothstep(.14,.87,pocket);
    }

    // Fine filaments resolve in small groups, with gaps of diffuse light.
    float hair(float arc, float z, float veil, float t) {
      return noise(vec2(arc*239. + t*1.27, z*7.4 + veil*.93));
    }
    float threads(float strands, float mist, float fine, float veil) {
      float bank = .65+.53*veil;
      return ((strands-.5)*.53 + (fine-.5)*.33 + sharedRays)*bank + (mist-.5)*.39;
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

    // The narrow part holds a new edge in the dark. The wide part feeds
    // the existing curtains, retaining their colours and fine structure.
    vec3 drawnSheet(vec2 field, float t, vec3 resident) {
      if (u_drawing < .5) return resident;
      float x = field.x, y = field.y;
      float pool = noise(vec2(x*8.3+t*.32, y*2.1-.19*t));
      float arc = x+.016*(pool-.5)+.008*sin(y*8.+x*14.+.67*t);
      float veil = noise(vec2(arc*19.-.26*t, y*3.2+.18*t));
      float mist = noise(vec2(arc*43.+t*.41, y*5.3+pool));
      float strands = noise(vec2(arc*139.+t*.71, y*6.4+veil*.72));
      float fine = hair(arc,y,veil,t);
      vec2 uv = sheetUV(field + vec2(.003*(veil-.5),.018*(veil-.5)+.005*(mist-.5)));
      vec4 layer = texture2D(u_sheet,uv)*vec4(2.,1.30,1.,1.);
      float light = .50*pool+.32*veil+.18*mist;
      float detail = threads(strands,mist,fine,veil)*(.64+.30*veil);
      float overlap = 1.-exp(-4.8*max(0.,resident.g-.024));
      float fan = smoothstep(.16,.85,.52*veil+.32*mist+.16*strands);
      vec3 edge = vec3(.50,1.48,.728)*layer.r*(.39+1.32*light*light+.21*mist+.34*detail);
      vec3 body = vec3(.058,1.09,.49)*layer.g*(.158+1.20*light*light+.115*fan)*(1.+.98*detail);
      vec3 rays = vec3(.040,.50,.48)*layer.b*(.13+.79*light*light+.09*fan)*(1.+.68*detail);
      vec3 haze = vec3(.021,.108,.10)*(.17*layer.a+.41*layer.b)*(.37+light);
      float charge = response(strands,mist,veil);
      vec3 fresh = (edge*(1.+.52*overlap) + body + rays + haze)*(1.+warmth*(.78+.37*strands));
      fresh += vec3(.22,1.,.55)*charge*(layer.g+.4*layer.b)*max(0.,.6+detail);
      fresh *= (1.-.81*overlap)/(1.+.34*fresh.g);

      // Follow the neighbouring rays beyond the painted edge. The fourth
      // channel dissipates last, so the final light belongs to the sky.
      vec2 side = vec2(.038,.022*(pool-.5));
      vec2 lift = vec2(.006*(veil-.5),.076);
      float carry = .32*layer.a+.21*(texture2D(u_sheet,uv-side).a+texture2D(u_sheet,uv+side).a)
                  + .14*texture2D(u_sheet,uv-lift).a+.12*texture2D(u_sheet,uv+lift).a;
      float deposit = carry*2.15 + .35*layer.g + .24*layer.b + .21*layer.r;
      vec3 received = resident * deposit / (.66+.53*deposit+.83*resident.g);
      received *= .96+.39*sharedRays;
      return resident + received + fresh;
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
      #ifdef PROBE
      vec2 uv = v_touch;
      #else
      vec2 uv = (gl_FragCoord.xy - .5*u_resolution)/u_frame + .5;
      #endif
      float y = uv.y;
      float t = skyTime(u_time);
      vec4 air;
      vec2 field = project(uv,t,air);
      float x = air.x, longWave = air.y, eddy = air.z, twist = air.w;
      float u = field.x, v = field.y;
      float lightOn = current(field,t,eddy);
      #ifdef PROBE
      excitation = vec3(0.);
      #else
      excitation = illumination(field);
      #endif
      vec4 a = classify(v_seed0,0.), b = classify(v_seed1,1.), c = classify(v_seed2,2.);
      vec4 d = classify(v_seed3,3.), e = classify(v_seed4,4.), f = classify(v_seed5,5.);
      float pulse = feed(field,a)+feed(field,b)+feed(field,c)
                  + feed(field,d)+feed(field,e)+feed(field,f);
      warmth = pulse/(1.+.4*pulse);
      Folds r = folds(u,x,banksAt(t));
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
      // Drawing can begin before the surrounding sky has lit up.
      vec3 emission = drawnSheet(field,t,aurora*reveal)*lightOn*decay*transmission;
      #ifdef PROBE
      // Store the light alone, before the sky, stars and dithering.
      float green = 1.-exp(-emission.g*edge);
      float cool = smoothstep(.40,.87,emission.b/max(.001,emission.g));
      gl_FragColor = vec4(green,cool,v_history.xy);
      #else
      color = 1. - exp(-(color+emission)*edge);
      float threshold = hash(gl_FragCoord.xy+13.7);
      if (u_composite > .5) {
        // Keep the brightness lost in the 8-bit sky texture in its
        // unused alpha channel. It interpolates with the colour so the
        // enlarged sky doesn't magnify the rounding pattern.
        vec3 rgb = color*255.;
        vec3 rounded = floor(rgb + threshold);
        float residual = dot(rgb-rounded, vec3(.2126,.7152,.0722));
        gl_FragColor = vec4(rounded/255., .5+.5*residual);
      } else {
        gl_FragColor = displayPixel(color, threshold);
      }
      #endif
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
  function link(vertex, fragment, attribute, names, ...extra) {
    const program = gl.createProgram();
    const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs); gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, attribute);
    extra.forEach((name, i) => gl.bindAttribLocation(program, i + 1, name));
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
    uniform highp sampler2D u_sky;
    varying highp vec2 v_uv;
    ${hashSource}
    ${displaySource}
    void main() {
      vec4 sky = texture2D(u_sky, v_uv);
      float residual = 2.*sky.a-1.;
      gl_FragColor = displayPixel(sky.rgb + residual/255., hash(gl_FragCoord.xy+13.7));
    }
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
  const vertexSize = 14, stride = 6 * vertexSize, traceLife = 18;
  const vertices = new Float32Array(capacity * stride);
  const corners = [-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1];
  const knots = [];
  let first = 0, dirty = false, pen = null;
  let trail, trailBuffer, mapTexture, mapFrame, mapWidth, mapHeight;
  function sample(x, y, birth, arc, dx, dy, taper = 1) {
    return {x, y, birth, arc, dx, dy, taper, stroke: pen, size: Math.hypot(dx,dy),
      slot: 0, history: 0, fresh: false};
  }
  function addKnot(point) {
    if (first) { knots.splice(0, first); first = 0; }
    if (knots.length === capacity) knots.shift();
    knots.push(point);
    dirty = true;
  }

  // Smooth the arc under the advancing hand. Only a new section can
  // use points just ahead of it. A turn cannot pull on settled light.
  function uploadCurve() {
    let offset = 0;
    const reach = .086, fitTime = .15, releaseSpan = .116;
    // Resampling a long move can leave steps as short as half a step.
    const ahead = Math.ceil(2 * releaseSpan / stepSize) + 1;
    for (let i = 0; i < knots.length; ++i) {
      const knot = knots[i];
      let x = 0, y = 0, dx = 0, dy = 0, bias = 0, total = 0;
      let free = 0, delay = 0;
      const last = Math.min(knots.length, i + 1 + ahead);
      for (let j = Math.max(0, i - ahead); j < last; ++j) {
        const p = knots[j];
        if (p.stroke !== knot.stroke) {
          if (j > i) break;
          continue;
        }
        // Each following contact frees a little more of this section.
        // Integrate the times as well as the distances. After a pause,
        // resumed movement can only add drift from that instant onward.
        const distance = p.arc - knot.arc;
        if (distance > 0 && free < 1 && p.taper === 1) {
          const u = Math.min(1, distance / releaseSpan);
          const fraction = u*u*(3 - 2*u);
          delay += (fraction - free) * (p.birth - knot.birth);
          free = fraction;
        }
        if (distance > releaseSpan) break;
        const d = distance / reach;
        if (Math.abs(d) >= 1) continue;
        // A new taper never moves an existing point. Let only the
        // first fraction of a second round a bend as the veil forms.
        if (distance > 0 && p.taper !== 1) continue;
        const later = Math.max(0, p.birth - knot.birth) / fitTime;
        if (later >= 1) continue;
        const w = (1 - d*d)**2 * (1 - later*later)**2;
        const weight = p.size * w;
        bias += distance * weight;
        x += p.x * weight; y += p.y * weight;
        dx += p.dx * w; dy += p.dy * w;
        total += weight;
      }
      // The tip has more samples behind it than ahead. Correct most of
      // that bias along the tangent to keep the light close to the hand.
      const offsetAlongCurve = .84 * bias / total;
      x -= offsetAlongCurve * dx / knot.stroke.span;
      y -= offsetAlongCurve * dy;
      const tail = Math.min(1, (capacity - knots.length + i) / 44);
      const power = knot.size * knot.taper * tail / total;
      for (let j = 0; j < 12; j += 2) {
        vertices[offset++] = x / total; vertices[offset++] = y / total;
        vertices[offset++] = knot.birth; vertices[offset++] = knot.arc;
        vertices[offset++] = corners[j]; vertices[offset++] = corners[j + 1];
        vertices[offset++] = dx * power; vertices[offset++] = dy * power;
        vertices[offset++] = knot.stroke.release; vertices[offset++] = knot.stroke.phase;
        vertices[offset++] = knot.slot; vertices[offset++] = Math.min(knot.history, i + 1);
        vertices[offset++] = free; vertices[offset++] = delay;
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

  // Synthetic tips soften the edge. Neither tip charges the stroke or
  // replays the last crossing if the finger pauses before lifting.
  function feather(direction) {
    const {x, y, arc, tx, ty, span} = pen;
    const curl = .97 * Math.sin(7.8*arc);
    if (Math.hypot(tx, ty) < .1) return [];
    const tip = [];
    const steps = 12 + Math.round(2*Math.cos(arc*4.1));
    let u = x, v = y;
    for (let i = 0; i < steps; i++) {
      const f = (i + .5) / steps, a = f * curl;
      const dx = direction*.008*(tx*Math.cos(a) - ty*Math.sin(a));
      const dy = direction*.008*(tx*Math.sin(a) + ty*Math.cos(a));
      const weight = 1 - f*f*(3 - 2*f);
      tip.push(sample(u+.5*dx/span, v+.5*dy, time, arc + direction*(i+.5)*.008,
        dx*direction, dy*direction, weight));
      u += dx/span; v += dy;
    }
    return direction < 0 ? tip.reverse() : tip;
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
      feather(-1).forEach(addKnot);
    }
    const steps = Math.ceil(distance / stepSize);
    const elapsed = Math.min(.05, time - pen.time);
    for (let i = 0; i < steps; ++i) {
      const f = (i + .5) / steps;
      const knot = sample(pen.x + du * f, pen.y + dv * f, time - elapsed * (1 - f),
        pen.arc + distance * f, du * span / steps, dv / steps);
      if (lightFrame && !reducedMotion.matches) {
        knot.slot = lightSlot;
        lightSlot = (lightSlot + 1) % (columns * rows);
        knot.history = pen.history = Math.min(lookback, pen.history + 1);
        knot.interval = Math.max(0, knot.birth - (pen.lastBirth ?? knot.birth));
        pen.lastBirth = knot.birth;
        knot.fresh = true;
      }
      addKnot(knot);
    }
    pen.x = u; pen.y = v; pen.arc += distance; pen.time = time;
  }

  // A small persistent texture holds the captured light on the GPU.
  const readings = new Float32Array(capacity * 5);
  let lightFrame, lightTexture, probe, probeBuffer, lightSlot = 0;
  function linkTrail(vertex) {
    return link(vertex, trailFragment, 'a_knot', ['u_frame','u_time','u_still','u_light'], 'a_span', 'a_life', 'a_flow');
  }
  function createHistory() {
    lightFrame = lightTexture = probe = probeBuffer = null;
    // Vertex texture fetch is optional in WebGL 1.
    if (!(gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) > 0)) return;
    lightTexture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, lightTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    lightFrame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, lightFrame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lightTexture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (complete) {
      try {
        probe = link('#define PROBE\n'+vertexSource, '#define PROBE\n'+skySource, 'a_probe',
          skyUniforms, 'a_interval');
        const picking = linkTrail('#define PICKUP\n'+trailVertex);
        gl.useProgram(probe.program);
        gl.uniform1i(probe.u_sheet, 0);
        gl.uniform1i(probe.u_samples, 1);
        probeBuffer = gl.createBuffer();
        gl.useProgram(picking.program);
        gl.uniform1i(picking.u_light, 0);
        return picking;
      } catch (error) {
        // Some WebGL 1 drivers advertise vertex fetch but reject the loop.
        console.warn('Drawing without light pickup', error);
        if (probe) gl.deleteProgram(probe.program);
      }
    }
    gl.deleteFramebuffer(lightFrame);
    gl.deleteTexture(lightTexture);
    lightFrame = lightTexture = null;
  }
  // Sample only new contacts, using the same fragment shader that draws
  // the sky. No stars, pointer glow or light from this stroke is present.
  function recordLight(count, previous) {
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, lightFrame);
    gl.viewport(0, 0, columns, rows);
    gl.useProgram(probe.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, probeBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, readings.subarray(0, count*5), gl.STREAM_DRAW);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);
    gl.uniform2f(probe.u_frame, viewWidth, viewHeight);
    describeSky(probe, previous);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.disableVertexAttribArray(1);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  function createMap() {
    trail = createHistory() || linkTrail(trailVertex);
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

  function drawSegments(start, end, clear) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, mapFrame);
    gl.viewport(0, 0, mapWidth, mapHeight);
    if (clear) gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.useProgram(trail.program);
    gl.uniform2f(trail.u_frame, viewWidth, viewHeight);
    gl.uniform1f(trail.u_time, time);
    gl.uniform1f(trail.u_still, reducedMotion.matches ? 1 : 0);
    if (lightFrame) gl.bindTexture(gl.TEXTURE_2D, lightTexture);
    gl.bindBuffer(gl.ARRAY_BUFFER, trailBuffer);
    gl.enableVertexAttribArray(1);
    gl.enableVertexAttribArray(2);
    gl.enableVertexAttribArray(3);
    const bytes = vertexSize * Float32Array.BYTES_PER_ELEMENT;
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, bytes, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, bytes, 16);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, bytes, 32);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, bytes, 48);
    gl.drawArrays(gl.TRIANGLES, start * 6, (end - start) * 6);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.disableVertexAttribArray(3);
    if (lightFrame) gl.bindTexture(gl.TEXTURE_2D, null);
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
    let count = 0, split = first;
    if (dirty) {
      gl.bindBuffer(gl.ARRAY_BUFFER, trailBuffer);
      uploadCurve();
      // New contacts see only older strokes. Split the one additive draw
      // around the sampling pass, so no segment is rendered twice.
      for (let i = first; i < knots.length; i++) {
        const p = knots[i];
        if (!p.fresh || !lightFrame) continue;
        if (!count) {
          split = i;
          while (split > first && knots[split - 1].stroke === p.stroke) split--;
        }
        const k = count++ * 5;
        readings[k] = p.x; readings[k + 1] = p.y; readings[k + 2] = p.slot;
        readings[k + 3] = p.size; readings[k + 4] = p.interval;
        p.fresh = false;
      }
    }
    if (split > first) drawSegments(first, split, true);
    if (count) recordLight(count, split > first);
    drawSegments(split, knots.length, split === first);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  const skyUniforms = ['u_resolution','u_frame','u_time','u_intro','u_touch','u_history',
    'u_seed0','u_seed1','u_seed2','u_seed3','u_seed4','u_seed5','u_sheet','u_drawing','u_samples'];

  function initialize() {
    screen = texture = framebuffer = null;
    skyWidth = skyHeight = 0;
    sky = link(vertexSource, skySource, 'a_position', [...skyUniforms,'u_composite']);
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
    gl.uniform1f(sky.u_composite, composite ? 1 : 0);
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
  function describeSky(program, drawing) {
    gl.uniform1f(program.u_time, time);
    gl.uniform1f(program.u_intro, intro);
    gl.uniform1f(program.u_drawing, drawing ? 1 : 0);
    gl.bindTexture(gl.TEXTURE_2D, mapTexture);
    for (const seed of sheets) {
      const age = time - seed.start;
      const active = !reducedMotion.matches && age < lifetime;
      gl.uniform4f(program[seed.uniform], seed.x, seed.y, active ? age : -1, seed.phase);
    }
  }
  function draw() {
    const drawing = drawMap();
    gl.disable(gl.BLEND);
    if (composite) gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, skyWidth, skyHeight);
    gl.useProgram(sky.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    describeSky(sky, drawing);
    const radius = Math.min(.21, Math.max(.115, .24 * viewWidth / viewHeight));
    gl.uniform4f(sky.u_touch, px, py, gain, radius);
    gl.uniform4f(sky.u_history, recentX, recentY, priorX, priorY);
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
      pen = {x: px, y: py, arc: 0, tx: 0, ty: 0, release: -1, time, history: 0};
    }
  }
  function release(id, complete = false) {
    if (contact !== id) return;
    if (complete && tap) tapSky(tap.x, tap.y);
    else if (complete && pen?.span && !paused) feather(1).forEach(addKnot);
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
    if (pen) { pen.history = 0; pen.lastBirth = undefined; }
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
