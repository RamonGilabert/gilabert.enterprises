"use strict";
const GLSL = Object.freeze({
"advect": String.raw`// Backtrace velocity. Sweep the impulse along the complete input segment so
// fast trackpad gestures stay connected even at low display refresh rates.
void main() {
    vec3 c=location();
    vec4 here=texelFetch(uFlow,ivec2(gl_FragCoord.xy),0);
    vec3 back=backtrace(c,here);
    // A gust disperses as it travels. Measure the distance in shorter
    // screen sides so a crosswind never stretches a touch across a phone.
    float travel=length((back.xy-c.xy)*domain().xy)/min(1.,uAspect);
    vec4 state=airSample(uFlow,back)*exp(-vec4(4.91,4.91,5.67,5.9)*uDt-5.67*travel);
    vec3 vel=state.xyz;
    float energy=state.w;
    if(uMotion.z>0.){
        vec2 stroke=(uMouse.zw-uMouse.xy)*domain().xy;
        vec2 local=(c.xy-uMouse.xy)*domain().xy;
        float along=sat(dot(local,stroke)/max(1.e-7,dot(stroke,stroke)));
        float speed=length(uMotion.xy);
        float fast=1.-exp(-1.32*speed/min(1.,uAspect));
        float contact=uMotion.w;
        // Size the stroke from the shorter side in both orientations.
        // Retain enough samples for a tight roll on small phone grids.
        float radius=max(2.56/uSim.y,min(1.,uAspect)*(.049+.016*fast+.017*contact+.009*max(0.,1.-uAspect)));
        vec2 d=local-stroke*along;
        float amp=uMotion.z*uStrength*(1.23+.82*fast+.19*contact);
        if(dot(d,d)<sq(radius*1.82)){
            float a=1.19+c.z*2.72+uTime*1.47;
            vec3 coord=c*domain()*vec3(1.,1.,.40)-uTravel;
            vec4 n=textureLod(uCloud,coord*1.41,0.)-.5;
            vec4 f=textureLod(uCloud,coord*3.89,0.)-.5;
            vec2 off=vec2(cos(a),sin(1.17*a))*.173+n.ba*.36;
            vec2 x=d/radius-off;
            float r2=dot(x,x);
            float kernel=exp(-1.37*r2)*(1.-smoothstep(1.16,2.32,r2));
            float core=kernel*exp(-2.74*r2);
            float w=amp*(.85+.19*sin(.68*a+1.2));
            float dp=min(.095,length(stroke));
            vec2 direction=uMotion.xy/max(.08,speed);
            float spin=sin(a+.85)*.49+1.32+.85*n.b;
            vec3 axis=normalize(vec3(toView(uVelocity.xy-sight()*uVelocity.z),uVelocity.z));
            vec3 arm=vec3(x,.36*cos(1.31*a));
            vec3 twist=-cross(axis,arm)*spin;
            twist.z*=.106;
            twist.xy+=perp(x)*(.87+.36*sin(a*1.31));
            vec3 force=vec3(n.ba,n.g*.64)+.44*vec3(f.ba,f.g*.65);
            float drive=uDt*(3.03+6.37*fast+3.79*contact)+1.05*dp;
            // A gust pushes material downwind as well as turning it.
            vec3 push=axis*vec3(.36,.36,.042);
            vel+=w*kernel*drive*(push+twist+1.16*force*vec3(1.,1.,.42));
            vel.xy+=direction*w*(.53*kernel+.56*core)*dp*1.27;
            energy+=w*(.7*kernel+.3*core)*(uDt*(4.83+12.47*fast+6.71*contact)+3.37*dp);
        }
    }
    vel*=min(1.,1.30/(length(vel)+1.e-5));
    result=vec4(vel,min(energy,1.2))*falloff(c);
}
`,
"atlas": String.raw`// Precompute a seamless 3D field. One channel carries rounded cells, one
// carries smaller torn edges, and two carry independent low frequency offsets.
float gradient(vec3 i, vec3 f, float period) {
    vec3 dir = hash3(mod(i,period)+vec3(3,9,1))-.5;
    return dot(dir*inversesqrt(dot(dir,dir)+.00001),f);
}
float perlin(vec3 p,float n) {
    vec3 w=p*n, i=floor(w),f=w-i;
    vec3 t=f*f*f*(10.+f*(-15.+6.*f));
    vec2 e=vec2(0.,1.);
    return mix(mix(mix(gradient(i,f,n),gradient(i+e.yxx,f-e.yxx,n),t.x),
                   mix(gradient(i+e.xyx,f-e.xyx,n),gradient(i+e.yyx,f-e.yyx,n),t.x),t.y),
               mix(mix(gradient(i+e.xxy,f-e.xxy,n),gradient(i+e.yxy,f-e.yxy,n),t.x),
                   mix(gradient(i+e.xyy,f-e.xyy,n),gradient(i+e.yyy,f-e.yyy,n),t.x),t.y),t.z);
}
float cells(vec3 p,float n) {
    vec3 w=p*n, i=floor(w), f=w-i;
    float d=2.;
    for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) {
        vec3 g=vec3(x,y,z);
        vec3 r=g+.04+.92*hash3(mod(i+g,n)+vec3(71.,29.,43.))-f;
        d=min(d,dot(r,r));
    }
    return .52-sqrt(d);
}
void main() {
    vec2 tile=floor(gl_FragCoord.xy/uGrid.x);
    vec3 p=vec3(mod(gl_FragCoord.xy,uGrid.x),tile.x+tile.y*uGrid.y+.5)/uGrid.x;
    float a=perlin(p,6.), b=perlin(p,12.), c=perlin(p,24.);
    float w0=cells(p,7.), w1=cells(p,14.), w2=cells(p,29.);
    float r=.5+.63*w0+.45*a+.22*w1+.14*b;
    float g=.5+.56*w1+.35*b+.29*w2+.18*c+.095*perlin(p,52.);
    float u=.5+.85*perlin(p.yzx+.1875,5.)+.31*perlin(p+.25,11.);
    float v=.5+.85*perlin(p.zxy+.375,5.)+.31*perlin(p.yzx,11.);
    result=vec4(r,g,u,v);
}
`,
"chip": String.raw`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 local;
flat in vec3 randoms;
flat in vec4 chip;
flat in vec3 key;
flat in vec3 back;
uniform sampler2D uColor,uNoise;
uniform vec2 uSize;
out vec4 result;
const float turn=6.2831853;
float sat(float x){return clamp(x,0.,1.);}
vec2 unit(float a){return vec2(cos(a),sin(a));}
vec2 perp(vec2 p){return vec2(-p.y,p.x);}
float noise(float id){return fract(13.741*fract(11.789*randoms.z+id*.618035)*fract(21.936*randoms.x+id*.743869));}
void add(inout vec4 dst,vec3 color,float a){
    dst=mix(dst,vec4(color,1.),sat(a));
}
void main(){
    vec2 q=local;
    float pixel=chip.x,energy=chip.y,t=chip.z;
    float r=length(q);
    if(r>(t<.26?7.95:6.9))discard;
    vec2 n=q*inversesqrt(.001+dot(q,q));
    vec2 axis=unit(randoms.x*turn);
    vec2 v=vec2(dot(q,axis),dot(q,perp(axis)));
    vec4 grit=textureLod(uNoise,(q*4.9+randoms.xy*212.)/256.,0.);
    vec4 face=textureLod(uNoise,(q*1.72+randoms.yz*163.)/256.,0.);
    vec3 background=sqrt(back/(.41+back));
    float light=sat(.49+.53*background.r+.16*background.g);
    vec3 shadow=vec3(.026,.023,.021)+.101*background;
    vec3 glint=mix(vec3(.89,.903,.95),vec3(1.,.964,.862),background.r)*light;
    float flash=exp(-28.*t);
    vec4 color=vec4(0.);
    float growth=1.-exp(-42.*(t+.008));
    // A little mineral powder is shed in the direction of the impact.
    // It clears in a fraction of a second and only touches this chip.
    float released=1.-exp(-14.*t);
    float life=1.-smoothstep(.026,.254,t);
    vec2 incident=unit(chip.w*turn);
    if(t<.254){
        vec2 spread=q-incident*released*2.17;
        float dust=length(spread)/(1.+released*4.47);
        float scatter=.5*face.r+.31*grit.r+.19*face.b;
        float amount=life*(1.-smoothstep(.21,1.09,dust+scatter*.25));
        add(color,mix(background,glint,.69),amount*scatter*(.31+.36*energy));
    }
    // Short internal splits emerge at a few weak edges of the crushed glass.
    // Give each its own slope changes. Many of the pits have no splits.
    int rays=energy>.8?2+int(1.27*randoms.y):int(smoothstep(.36,.48,energy));
    for(int i=0;i<3;i++){
        if(i>=rays)break;
        float k=float(i);
        float fraction=noise(k+2.);
        float a=turn*randoms.x+2.46+k*2.32+1.8*(fraction-.5);
        vec2 d=unit(a),across=perp(d);
        float s=dot(q,d);
        float span=(1.64+energy*energy*(.82+4.1*noise(k+23.)))*growth;
        if(s<.19-pixel||s>span+pixel)continue;
        float along=sat(s/span);
        float bend=.12+.37*noise(k+24.);
        float z=dot(q,across)-(fraction-.5)*s*(.47-.32*along);
        z+=bend*(max(0.,s-.36*span)-1.73*max(0.,s-.61*span));
        z+=.101*(face.r-.5)+.072*(grit.y-.5);
        float thick=(.045+.11*noise(k+77.))*(1.-.72*along);
        // Two subpixel reflections meet at the thin tapered end.
        float cut=sat(.5+(thick-abs(z))/pixel);
        float shine=sat(.5+(.57*thick-abs(z-.93*thick-.5*pixel))/pixel);
        float fade=smoothstep(.32,1.1,s)*(1.-smoothstep(.54,1.,along));
        float facet=smoothstep(-.65,.83,dot(across,key.xy)+.52*cos(6.*along+k)+face.y-.5);
        add(color,shadow,fade*cut*(.48+.36*face.a));
        add(color,glint,fade*shine*(.28+.63*facet));
    }
    if(r<2.74+pixel){
        // An off-axis shell has a reflecting lip only through part of its
        // arc. At grazing angles it sees a different part of the storm.
        vec2 shell=(v-vec2(.30,.14-randoms.y*.41))*vec2(.82+.29*randoms.z,1.04+.45*randoms.y);
        float side=dot(n,key.xy);
        float aspect=dot(axis,n);
        float radius=length(shell)+.182*(face.r-.5)+.104*(grit.y-.5);
        float edge=.91+energy*.56+.17*randoms.y;
        float arc=radius-edge;
        float depth=(.18+.49*energy)*smoothstep(-.44,.68,aspect+.19*face.g);
        float occlusion=smoothstep(-.5,.19,aspect+.44*(face.z-.5));
        float crescent=sat(.47+(depth*.51-abs(arc+.5*depth))/pixel);
        float lip=sat(.53+(.055-abs(arc-.26*pixel))/pixel);
        vec2 uv=gl_FragCoord.xy/uSize;
        vec3 reflectance=textureLod(uColor,clamp(uv+n*vec2(.33,.26),.005,.995),0.).rgb;
        reflectance=sqrt(reflectance/(.28+reflectance));
        vec3 silver=mix(reflectance*vec3(.77,.882,.941),glint,sat(.43+.59*side));
        add(color,mix(shadow,reflectance,.26*face.r),crescent*occlusion*(.48+.5*grit.b));
        add(color,silver,lip*occlusion*(.36+.62*grit.a));
        // The contact itself is an angular, frosted flake. The rough
        // boundary and the inner facets are stationary relative to the glass.
        vec2 core=(v+vec2(.105,-.06))*vec2(.91,1.34);
        float theta=atan(core.y,core.x);
        float ridges=.097*sin(3.*theta+randoms.x*turn)+.106*cos(5.*theta+randoms.z*4.);
        float rim=length(core)-(.713+.091*energy+ridges+.46*(face.y-.5)+.30*(grit.x-.5));
        float pit=sat(.5-rim/pixel);
        float frost=sat(.37+.46*side+.93*(face.g-.35)+.93*(grit.g-.46));
        vec3 body=mix(.59*reflectance,glint,frost)+.114*face.r;
        add(color,body,pit*(.67+.33*grit.a));
        float ridge=sat(.52+(.071-abs(rim))/pixel);
        add(color,mix(shadow,glint,smoothstep(-.51,.32,side+.95*(face.b-.5))),ridge*(.51+.36*face.y));
        add(color,vec3(1.,.97,.91),pit*(.54*flash+.73*smoothstep(.51,.866,grit.z)));
        // A few tiny glints on the shoulders of the break, never a halo.
        float dust=smoothstep(.73,.962,grit.x)*smoothstep(.44,.71,face.z);
        add(color,glint,.73*dust*(1.-smoothstep(1.17,2.65,r)));
    }
    if(t<.254){
        // Fragments spring out along the glass. The incoming grain
        // disappears from the moving sand during the next integration.
        for(int i=0;i<8;i++){
            float k=float(i)+27.;
            vec2 d=unit(noise(k)*turn);
            float travel=released*(1.71+3.31*noise(k+5.));
            vec2 p=q-d*travel-incident*released*2.23;
            float fleck=sat(.6+((.12+.19*noise(k+18.))*life-length(p))/pixel);
            add(color,mix(shadow,glint,noise(k+17.)),life*fleck);
        }
    }
    result=color;
}
`,
"chipQuad": String.raw`uniform vec4 uImpact;
uniform sampler2D uGlass;
out vec2 local;
flat out vec3 randoms;
flat out vec4 chip;
flat out vec3 key;
flat out vec3 back;
void main(){
    int i=gl_InstanceID;
    vec4 record=texelFetch(uGlass,ivec2(i,0),0);
    randoms=hash3(vec3(record.zw,133.+uImpact.w+float(i)));
    // Aim the broken lip roughly downrange, preserving the angle of
    // incidence even as the camera banks or the wind changes heading.
    randoms.x=fract(fract(record.z)+.372*(randoms.x-.5));
    vec3 form=hash3(vec3(record.wz,77.+float(i)));
    // Most contacts only take a tiny flake out of the cover. A few larger
    // stones leave short internal splits around the conical pit.
    bool coarse=i==0 || (i>2 && (i%7==4 || form.x>.951));
    float stone=hash3(vec3(record.zw,197.)).y;
    float radius=coarse?3.84+1.49*form.z:1.47+1.67*form.z;
    radius*=.85+.21*stone;
#ifdef PHONE
    radius*=1.16;
#endif
    float strength=coarse?.84+.16*form.y:.13+.56*form.y;
    radius*=max(.68,min(uSize.x,uSize.y)/835.);
    float age=i==int(uImpact.x)-1?uImpact.z:1.;
    chip=vec4(1./radius,strength,age,fract(record.z));
    vec2 corner=vec2((gl_VertexID&1)==1?1.:-1.,(gl_VertexID&2)==2?1.:-1.);
    local=corner*(coarse||age<.26?8.:5.);
    vec2 pos=record.xy+local*radius/uSize;
    gl_Position=vec4(pos*2.-1.,0.,1.);
    vec2 sunRay=toView(vec2(.363,.179)-frame(record.xy));
    key=vec3(sunRay*inversesqrt(dot(sunRay,sunRay)+.001),length(sunRay));
    back=textureLod(uColor,record.xy,0.).rgb;
}
`,
"collision": String.raw`// Intersect an actual particle trajectory with the front of the glass.
// Random numbers affect the mineral's texture, never the impact location.
uniform sampler2D uContact;
out vec2 local;
flat out vec4 material;
flat out vec3 direction;

void main() {
    int nx=textureSize(uGrains,0).x;
    bool chip=uOptions.x>.5, snapshot=uOptions.y>.5;
    ivec2 index=ivec2(gl_InstanceID%nx,gl_InstanceID/nx);
    vec4 record=vec4(0.);
    if(chip){
        record=texelFetch(uContact,ivec2(0),0);
        index=ivec2(record.zw);
    }
    vec4 last=texelFetch(uLastGrains,index,0);
    vec4 now=texelFetch(uGrains,index,0);
    // A respawn has no continuous trajectory and cannot leave a trace.
    // A still has no previous stroke. Expose just the thin layer already
    // against the glass, at the exact visible coordinates of its grains.
    bool crosses=crossesPane(last,now);
    bool close=now.z>.052&&now.z<airDepth.x&&now.a>0.&&now.a<1.;
    if(!chip&&!(snapshot?close:crosses)){
        gl_Position=vec4(2.,2.,0.,1.);
        return;
    }
    float distanceZ=last.z-now.z;
    vec3 landing=paneHit(last,now);
    vec2 hit=chip?record.xy:snapshot?now.xy:landing.xy;
    if(any(greaterThan(abs(hit-.5),vec2(.505)))){
        gl_Position=vec4(2.,2.,0.,1.);
        return;
    }
    vec3 seed=particleSeed(index);
    vec3 arrival=snapshot ? carrier(hit,now.z,airAt(hit,now.z)) : vec3(0.);
    vec2 drift=snapshot?arrival.xy:(hit-last.xy)*vec2(uAspect,1.);
    float speed=length(drift);
    float angle=chip?fract(record.z)*TAU:seed.x*TAU;
    vec2 axis=!chip&&speed>.00001 ? drift/speed : vec2(cos(angle),sin(angle));
    float skim=chip?.59:smoothstep(.09,2.3,snapshot?speed:speed/max(.001,uDt*landing.z));
    float normal=chip?1.5:clamp(snapshot?-arrival.z:distanceZ/max(.0001,uDt),.0,2.);
    vec4 veil=textureLod(uVeil,veilUV(hit),0.);
    float cloud=smoothstep(.045,.65,densityOf(veil).x);
    vec3 q=materialAt(hit,uPlate);
    vec4 a=grainsAt(q);
    float group=packetLoad(a,gritAt(q,a));
    float coarse=pow(seed.y,5.);
    float energy=(.22+.85*cloud+.48*group)*(.39+.61*normal)*(.79+.25*uWind);
    energy*=(snapshot?visibleFraction(now):visibleFraction(last))*(.32+.56*seed.z+.86*coarse);
    if(snapshot)energy*=1.28*(1.-smoothstep(.172,airDepth.x,now.z));
    energy=chip?1.18:energy*adhesion();
    float count=uCount*min(uAspect,1./uAspect);
    float scale=min(uSize.x,uSize.y)/800.*clamp(sqrt(8550./count),.448,1.27);
    float radius=scale*(.67+.51*seed.x+2.23*coarse)*(.83+.23*normal);
    if(chip)radius=3.9*min(uSize.x,uSize.y)/800.;
    float pixels=max(.74,radius);
    energy*=min(1.,sq(radius/pixels));
    vec2 corner=vec2((gl_VertexID&1)==1?1.:-1.,(gl_VertexID&2)==2?1.:-1.);
    local=corner*vec2(5.5+2.7*skim,5.25)+vec2(1.+2.7*skim,0.);
    vec2 at=hit+(local.x*axis+local.y*perp(axis))*pixels/uSize;
    gl_Position=vec4(at*2.-1.,0.,1.);
    material=vec4(energy,pixels,skim,fract(seed.z*71.+seed.x*147.));
    vec2 sunward=normalize(toView(sun().xy));
    direction=vec3(dot(sunward,axis),dot(sunward,perp(axis)),chip?1.:0.);
}
`,
"density": String.raw`void main(){
    vec3 pos=worldAtCell(gl_FragCoord.xy);
#ifdef PHONE
    // Extrude the camera frustum towards the light. A voxel outside
    // this hull can neither be seen nor shadow anything that is seen.
    vec2 slope=.5*vec2(uAspect,1.)/focal();
    vec2 ray=toView(pos.xy-sight()*pos.z);
    vec2 halfView=pos.z*slope;
    vec3 L=sun();
    vec2 move=toView(L.xy-L.z*sight());
    vec2 cone=L.z*slope;
    float pad=.198+.17*smoothstep(1.22,2.44,pos.z);
    vec2 bound=(ray+halfView+pad)/(move+cone);
    float dist=min(min(bound.x,bound.y),(pos.z-.05)/L.z);
    vec2 beyond=ray-halfView-max(move-cone,vec2(0.))*dist;
    if(min(ray.x+halfView.x,ray.y+halfView.y)<-.17||pos.z<.16||max(beyond.x,beyond.y)>pad){
        result=vec4(-.5,0.,0.,0.);
        return;
    }
#endif
    vec3 p=pos;
    vec2 v=project(p);
    vec4 moved=displace(p*frontScale,v);
    p=moved.xyz/frontScale;
    vec3 b;
    float d=body(p,b)+entrain(moved.xyz,moved.w);
    // Store a small offset rather than a growing absolute world position.
    // This maintains subvoxel precision in the half-float cache.
    result=vec4(d,b-pos+frontTravel()*1.013);
}
`,
"deposit": String.raw`// A resolved grain represents a packet of finer airborne sand. Deposit a
// soft, velocity-aligned footprint at the same location in the two nearest
// dust layers. The integral is independent of speed and drawing resolution.
out vec2 offset;
flat out vec4 mass;
void main(){
    int nx=textureSize(uGrains,0).x;
    ivec2 index=ivec2(gl_InstanceID%nx,gl_InstanceID/nx);
    vec4 state=texelFetch(uGrains,index,0);
    vec2 pos=state.xy;
    float z=state.z;
    if(z>=1.18||z<=max(.043,uPlate)||state.w<=0.||state.w>=1.){
        gl_Position=vec4(2.,2.,0.,1.);
        return;
    }
    vec2 velocity=trajectory(index,state)*vec2(uAspect,1.)/veilSpan()*uSize;
    float speed=length(velocity);
    vec2 axis=speed<.001?vec2(1.,0.):velocity/speed;
    vec3 q=materialAt(pos,z);
    vec4 a=grainsAt(q),b=gritAt(q,a);
    float load=packetLoad(a,b);
    float alive=visibleFraction(state);
    float span=max(1.72,uSize.y*.0138)*(.88+.34*particleSeed(index).y);
    vec2 ellipse=vec2(span+min(.064*speed,.102*uSize.y),span);
    vec2 corner=vec2((gl_VertexID&1)==1?1.:-1.,(gl_VertexID&2)==2?1.:-1.);
    offset=corner;
    vec2 p=(corner-vec2(.24,0.))*ellipse;
    pos=veilUV(pos)+(axis*p.x+perp(axis)*p.y)/uSize;
    gl_Position=vec4(pos*2.-1.,0.,1.);
    float intoFar=smoothstep(airDepth.x,airDepth.y,z);
    float weight=alive*(1.-smoothstep(.76,1.18,z))*(.065+1.95*load*load);
    float area=uSize.x*uSize.y/float(uCount);
    float norm=area/(.862*ellipse.x*ellipse.y);
    vec2 amount=weight*norm*vec2(1.-intoFar,intoFar);
    mass=vec4(amount,amount*load);
}
`,
"differential": String.raw`void main() {
    ivec3 i=voxel();
    vec3 h=spacing()*.5;
    vec3 x=h.x*(fetch(uFlow,i+X).xyz-fetch(uFlow,i-X).xyz);
    vec3 y=h.y*(fetch(uFlow,i+Y).xyz-fetch(uFlow,i-Y).xyz);
    vec3 z=h.z*(fetch(uFlow,i+Z).xyz-fetch(uFlow,i-Z).xyz);
    result=vec4(y.z-z.y,z.x-x.z,x.y-y.x,x.x+y.y+z.z);
}
`,
"dust": String.raw`uniform vec3 uTrack;
// Two staggered successions of piled-up fronts. The footprint of a
// front is fixed in space while the eye approaches and crosses it.
float bank(vec3 p, float side, float offset){
    float period=2.438+.061*side;
    float seq=(p.z-offset)/period;
    float index=floor(seq+.5);
    float along=seq-index;
    vec3 h=hash3(vec3(index,side*23.,97.))-.5;
    vec3 f=hash3(vec3(index,side*31.,12.))-.5;
    float x=side*p.x-(1.345+.412*h.x);
    float y=p.y-1.47*h.y+.225*x;
    x=2.12*sin(x/2.12);
    y=1.72*sin(y/1.72);
    float z=along*period+.297*h.z+(.14+.28*f.z)*y+.131*x;
    vec3 u=vec3(x-.45*y*f.y,y,z);
    vec3 r=vec3(.759+.245*h.z,.906+.492*h.x,.582+.213*h.y);
    float base=length(u/r);
    float lip=length((u+vec3(.22+.52*f.x,.66*side,.115))/vec3(.54,.67,.383));
    float high=length((u-vec3(-.082-.47*f.y,.728*side,.148))/vec3(.648,.602,.46));
    float outline=smoothMin(base,smoothMin(lip,high,.215),.231);
    // An attached rolling crest leads the broad front and curls over it.
    vec3 tuft=u+vec3(.566+.11*f.y,.468*side+.821*f.x,.394+.14*h.y);
    float plume=length(tuft/vec3(.331+.142*h.z,.378+.164*h.x,.315+.124*f.y));
    outline=smoothMin(outline,plume,.376);
    return mix(.348*(1.-outline),-.40,smoothstep(.378,.50,abs(along)));
}
// The same material displacement bends large billows and their fine detail.
float body(vec3 p, out vec3 detail) {
    // Deform two slanted shear layers around moving rolls. The coordinate
    // offset stays finite even if the renderer runs for hours.
    p-=rollField(p*frontScale-uTravel,false)/frontScale;
    float chaos=.68+.32*uStrength;
    vec3 drift=p-frontTravel()*.961;
    vec4 cell=volumeNoise(.153*drift+vec3(.368,.772,.189));
    float angle=cell.b*3.31;
    vec3 deflect=vec3(cell.a,-cell.r,cell.g)*.391;
    deflect.xy=rot(angle)*deflect.xy;
    vec3 a=p+deflect-frontTravel()*.985;
    vec3 b=p+deflect-frontTravel()*1.013;
    vec4 v=volumeNoise((p-frontTravel()*.963)*.24+vec3(.727,.315,.725));
    vec3 off=vec3(v.ba,v.g)*.324;
    vec4 curl=volumeNoise((p-frontTravel()*1.036)*.524+off*.55+vec3(.376,.139,.815));
    off+=.109*chaos*vec3(curl.ba,curl.r);
    // Turn the flow as the eddies roll around each other.
    off+=vec3(.068*v.g,-.023*curl.r,.074*curl.a);
    vec3 r=b+off;
    // Sheared layers of windblown dust. The base waves are long and
    // shallow. Only their edges roll up into the smaller billows.
    float bend=.116*v.a+.071*curl.b;
    vec3 sheet=vec3(.67*(a.x+off.x),1.73*(a.y+off.y+bend)+.31*r.x-.14*r.z,.86*r.z);
    vec4 mainBillows=volumeNoise(sheet*.286+vec3(.521,.164,.249));
    vec3 k=r+vec3(mainBillows.ba,mainBillows.g)*.063*chaos;
    vec4 folds=volumeNoise(vec3(k.x*.526,k.y*1.39+.15*k.x,k.z*.697)+vec3(.14,.86,.75));
    detail=k+vec3(folds.ba,folds.r)*.031*chaos;
    // Subtract the principal ray of the portrait lens. Normalize the
    // transverse axes once in 3D, so the same banks cross a narrow view.
    vec3 rel=p-frontTravel();
    vec2 halfFrame=.5*vec2(uAspect,1.)/bankFocal();
    rel.xy=(p.xy-lensShift()*p.z-uTrack.xy/frontScale)/halfFrame;
    vec3 passage=rel;
    rel+=vec3(cell.ba,cell.g)*vec3(.41,.59,.24);
    rel+=vec3(v.ba,v.g)*vec3(.379,.365,.205);
    rel+=vec3(curl.ba,curl.r)*vec3(.182,.239,.109);
    // An undulating shear along the path makes successive encounters
    // lean into the view from different heights and angles.
    float lean=.323*sin(2.02*rel.z+1.31)+.27*cell.g;
    rel.xy+=vec2(lean*rel.y,.23*rel.x*sin(1.39*rel.z+.27));
    rel.xy=rot(.567*sin(.961*rel.z-1.74)+.253*sin(1.872*rel.z+.23))*rel.xy;
    rel.x+=.206*sin(2.33*rel.z-2.8)+.113*cos(.86*rel.z+.616);
    // A smaller roll separates at the trailing edge. It can pass near
    // the eye and briefly hide part of the next, much larger front.
    vec3 roll=rel;
    float flank=smoothstep(-.316,.335,roll.x);
    float phase=roll.z-2.173+.741*flank;
    roll.x=abs(roll.x);
    float dz=2.416*(fract(phase/2.416+.5)-.5);
    roll.x-=.651+.147*cos(phase*2.41);
    roll.y+=.23*roll.x+.142*sin(phase*1.85);
    roll.z=dz+.223*roll.y;
    float trailing=.224*(1.-length(roll/vec3(.332,.694,.492)));
    trailing=mix(trailing,-.49,smoothstep(.88,1.2,abs(dz)));
    float west=bank(rel,-1.,1.541);
    float east=bank(rel,1.,2.725);
    float hull=smoothMax(west,east,.108);
    hull=smoothMax(hull,trailing,.11);
    float detailMass=.428*mainBillows.r+.221*mainBillows.g+.205*folds.r+.109*folds.g;
    detailMass+=.136*v.r+.12*curl.g;
    // A second gathering of smaller rolls behind the advancing fronts
    // preserves texture in gaps, with wisps occasionally cutting across.
    float distant=-.352+.336*smoothstep(1.04,3.04,p.z)+.138*v.r+.129*mainBillows.b;
    float d=smoothMax(hull+.93*detailMass,distant+.692*detailMass,.138);
    // Sheared curtains of coarse dust fold in toward the path from above
    // and below. Their irregular openings lie in the material, so a gust
    // can carry the eye under a lip, around it, or right through it.
    float phaseZ=passage.z+.23*cell.r+.097*curl.a;
    vec2 arc=passage.xy+cell.ba*vec2(.252,.318)+.218*v.ba+.15*curl.ba;
    arc+=vec2(.139*sin(2.44*phaseZ-1.15),.14*sin(2.05*phaseZ+1.73));
    arc=rot(.4*sin(1.47*phaseZ+.667)-.16)*arc;
    arc.x+=.26*arc.y*sin(2.77*phaseZ+.423);
    float gathering=.5+.5*sin(1.523*phaseZ-1.03)+.19*uSquall.y;
    float width=.747+.222*sin(3.14*phaseZ+.42)+.195*cell.g-.212*gathering;
    float height=.881+.223*sin(3.67*phaseZ-1.92)+.169*v.b-.286*gathering;
    float flankDist=abs(arc.x)-width+.057*sin(5.3*arc.y+4.7*phaseZ);
    float brow=abs(arc.y+.24*arc.x)-height+.091*cos(4.43*arc.x+2.85*phaseZ);
    // One ledge folds across the other. Their crests approach from
    // opposite heights and are eroded by the same eddies as the banks.
    float foldAngle=phaseZ*3.73+.79*arc.x+.34*mainBillows.b;
    float curlTop=sin(foldAngle);
    float curlBase=sin(phaseZ*4.816-arc.x*1.16+1.36);
    float upper=arc.y+.237*arc.x-.837+.359*curlTop+.124*cos(6.19*phaseZ-arc.y*2.3);
    float lower=-arc.y+.188*arc.x-.953-.359*curlBase+.154*sin(6.18*phaseZ+arc.y*2.5);
    float ledges=smoothMax(upper,lower,.23);
    ledges-=.268*abs(arc.x+.18*curl.a);
    float cover=smoothMax(flankDist,brow,.363);
    float billows=cover*.446+.914*detailMass+.125*mainBillows.b+.127*folds.g;
    float outside=.094-.75*max(0.,cover-.228)+.739*detailMass+.208*v.g+.149*curl.g;
    float foldsIn=smoothMin(billows,outside,.093);
    float fingers=.43*ledges+.817*detailMass+.111*mainBillows.g+.127*curl.r;
    fingers=smoothMin(fingers,.082+.551*detailMass-.771*max(ledges-.17,0.),.131);
    foldsIn=smoothMax(foldsIn,fingers,.098);
    d=smoothMax(d,foldsIn,.093);
    // On a sideways course, crests in the moving air sweep across
    // the glass. Their phase is independent of the steering angle, so
    // changing direction never snaps an existing crest to a new angle.
    if(uTrack.z>0.){
        float slope=.55*b.y+.123*b.x+.084*cell.g;
        float edge=.089*sin(7.1*slope-2.76*b.z+1.57*v.b);
        float driftMass=detailMass+edge-.135+.179*(p.z-.802)+.064*uSquall.y;
        float rib=.12*sin(4.86*r.x+1.65*r.y+2.31*r.z+2.1*curl.b);
        rib+=.102*cos(6.43*r.y-2.45*r.z+1.93*mainBillows.a);
        float crest=.296*(p.z-1.014)+.883*detailMass+.112*folds.g;
        crest+=rib+.104*v.r+.047*uSquall.y;
        // Leave room behind a crest for scattered light to reach its edge.
        crest=smoothMin(crest,.119-.591*(p.z-.687)+.51*detailMass+.18*curl.b,.119);
        float crosswind=smoothMax(driftMass,crest,.104);
        d=mix(d,crosswind,uTrack.z);
    }
    d+=.024*uSquall.y+.006*uSquall.z;
    d=smoothMin(d,1.27*(p.z-.235),.159);
    return d;
}
float entrain(vec3 p,float e) {
    if(e<.002)return 0.;
    vec4 n=volumeNoise((p-uTravel)*1.24);
    vec4 f=volumeNoise((p-uTravel+.081*vec3(n.ba,n.g))*3.04);
    return e*(.076+.409*n.r+.238*n.g+.183*f.r);
}
float sigma(float d) {
    return 49.*smoothstep(-.041,.183,d);
}
`,
"field": String.raw`// The sun travels on constant slices of this sheared volume. Each slice
// has a texel of padding. This allows hardware bilinear filtering in XY.
uniform vec3 uBoxMin, uBoxA, uBoxB, uBoxMax;
const vec3 bandStart=vec3(.126,.135,.031);
const vec3 bandEnd=vec3(.805,.865,.782);
uniform vec3 uSlope,uLower,uUpper;
vec3 gridPoint(vec3 p) {
    return bandStart+uSlope*(p-uBoxA)
          +min(p-uBoxA,vec3(0.))*uLower
          +max(p-uBoxB,vec3(0.))*uUpper;
}
vec3 gridPosition(vec3 u) {
    vec3 inner=(uBoxB-uBoxA)/(bandEnd-bandStart);
    vec3 lo=(uBoxA-uBoxMin)/bandStart;
    vec3 hi=(uBoxMax-uBoxB)/(1.-bandEnd);
    return uBoxA+inner*(u-bandStart)
          +min(u-bandStart,vec3(0.))*(lo-inner)
          +max(u-bandEnd,vec3(0.))*(hi-inner);
}
vec2 coordInTile(vec2 p,float layer) {
#ifdef PHONE
    float row=floor(layer/uGrid.z);
    vec2 tile=vec2(layer-row*uGrid.z,row);
    return (tile+(clamp(p,vec2(0.),vec2(1.))*uGrid.xy+1.)/(uGrid.xy+2.))/uGrid.zw;
#else
    vec2 tile=vec2(mod(layer,uGrid.z),floor(layer/uGrid.z));
    return (tile*(uGrid.xy+2.)+clamp(p,vec2(0.),vec2(1.))*uGrid.xy+1.)/((uGrid.xy+2.)*uGrid.zw);
#endif
}
vec3 worldAtCell(vec2 frag) {
    vec2 tile=floor(frag/(uGrid.xy+2.));
    vec2 f=clamp((mod(frag,uGrid.xy+2.)-1.)/uGrid.xy,0.,1.);
    vec3 v=vec3(f,(tile.x+tile.y*uGrid.z+.5)/(uGrid.z*uGrid.w));
    vec3 p=gridPosition(v);
    vec3 l=sun();
    p.z+=l.z*p.x/l.x;
    return p;
}
vec4 atPoint(sampler2D tex,vec3 p) {
    vec3 l=sun();
    p.z-=l.z*p.x/l.x;
    vec3 q=gridPoint(p);
    float z=clamp(q.z*(uGrid.z*uGrid.w)-.5,0.,uGrid.z*uGrid.w-1.001);
    float layer=floor(z);
    return mix(textureLod(tex,coordInTile(q.xy,layer),0.),textureLod(tex,coordInTile(q.xy,layer+1.),0.),z-layer);
}
float smoothMax(float a,float b,float k) {
    float h=max(k-abs(a-b),0.);
    return max(a,b)+.25*h*h/k;
}
float smoothMin(float a,float b,float k) { return -smoothMax(-a,-b,k); }
vec4 volumeNoise(vec3 p) { return textureLod(uCloud,p,0.)-.5; }
// Optical depth of the loose sand in front of the storm. Use the same
// extinction for light from a grain and for light from the background.
vec2 densityOf(vec4 v){
    float gust=uSquall.y;
    vec2 strength=vec2(.71,1.05)*(.269+.469*gust)*uSquall.w;
    return strength*(.074+v.rg*v.rg*(1.13+1.54*v.rg)+1.33*v.ba);
}
`,
"finish": String.raw`vec3 film(vec3 x) {
    return (x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
}
vec3 blowingSand(vec3 base,vec3 dir) {
    vec2 at=veilUV(uv);
    vec4 veil=texture(uVeil,at);
    vec2 thickness=densityOf(veil);
    vec2 offset=normalize(toView(sun().xy))/veilSpan();
    vec2 shadow=.43*densityOf(texture(uVeil,at+.019*offset));
    shadow+=.34*densityOf(texture(uVeil,at+.062*offset));
    shadow+=.23*densityOf(texture(uVeil,at+.128*offset));
    vec2 local=exp(-max(vec2(0.),shadow*1.27+thickness*.047));
    vec2 exposure=vec2(atPoint(uShadow,dir*(airDepth.x/frontScale)).x,atPoint(uShadow,dir*(airDepth.y/frontScale)).x);
    vec2 light=exp(-exposure*.119);
    vec2 toward=dir.xy-vec2(.363,.179);
    float d2=dot(toward,toward);
    float f=phase(dot(normalize(dir),sun()),.49);
    float core=1./(1.+35.*d2);
    vec3 key=vec3(.711,.342,.146)*(.31+.414*f);
    key+=vec3(.51,.225,.078)*core;
    vec3 fill=vec3(.035,.0142,.0067)*(.72+.37*f);
    vec2 amount=1.-exp(-thickness);
    vec3 mid=fill+key*(.094+.736*light.y)*local.y;
    vec3 close=fill+key*(.061+.62*light.x)*local.x;
    vec2 scatter=exp(-vec2(.247,.181)*max(thickness-.44,0.));
    mid*=scatter.y;
    close*=scatter.x;
    // Broken sunlight scattered through the near dust clings to the
    // ridges where a blown-out sheet thins toward the light.
    float ridge=smoothstep(-.34,.461,thickness.x-shadow.x);
    close+=vec3(.139,.068,.022)*ridge*(.23+.75*light.x)*local.x;
    base=mix(base,mid,amount.y);
    base=mix(base,close,amount.x);
    return base;
}
uniform sampler2D uResidue;
// Powder scatters a broad patch of the scene. Lodged fragments absorb
// transmitted light and catch a smaller glint on the sunward side.
vec3 dirtyGlass(vec3 base, vec2 dir) {
    vec4 film=texture(uResidue,uv);
    vec2 stepUV=vec2(1./uAspect,1.)*.036*min(1.,uAspect);
    vec3 haze=texture(uColor,uv+stepUV*vec2(.96,.47)).rgb;
    haze+=texture(uColor,uv-stepUV*vec2(.28,.763)).rgb;
    haze+=texture(uColor,uv+stepUV*vec2(-.83,.36)).rgb;
    haze*=.333333;
    vec2 ray=dir-vec2(.363,.179);
    float light=1./(1.+8.*dot(ray,ray));
    float loose=1.-exp(-1.12*film.r);
    float fresh=1.-exp(-1.57*film.a);
    float lip=1.-exp(-1.22*film.b);
    vec3 scatter=vec3(1.,.561,.266)*(.062+.135*light+.072*sqrt(max(0.,haze.r)));
    vec3 dust=mix(base,.26*haze+scatter,loose*.74);
    dust*=exp(-vec3(1.11,1.28,1.42)*film.g);
    dust+=lip*(.48+.41*light)*(scatter*1.51+.225*haze);
    dust=mix(dust,scatter*1.56+.39*haze,fresh*.47);
    return dust;
}

void main() {
    vec2 px=1./vec2(textureSize(uColor,0));
#ifdef PHONE
    // Boost the edges of billows at a wider scale than individual rays.
    px*=1.73;
#endif
    vec3 rgb=texture(uColor,uv).rgb;
    // Recover local contrast at the scales softened by temporal filtering.
    vec3 fine=texture(uColor,uv+px*vec2(1.43,.74)).rgb;
    fine+=texture(uColor,uv+px*vec2(-.74,1.43)).rgb;
    fine+=texture(uColor,uv+px*vec2(-1.43,-.74)).rgb;
    fine+=texture(uColor,uv+px*vec2(.74,-1.43)).rgb;
#ifdef PHONE
    float high=rgb.r-.25*fine.r;
    rgb*=clamp(1.+.385*high/(.078+rgb.r),.78,1.31);
#else
    float width=.009;
    vec2 s=vec2(width/uAspect,width);
    float mean=texture(uColor,uv+s*vec2(.32,.97)).r
              +texture(uColor,uv+s*vec2(-.97,.32)).r
              +texture(uColor,uv-s*vec2(.32,.97)).r
              +texture(uColor,uv-s*vec2(-.97,.32)).r;
    float high=rgb.r-.25*fine.r;
    float low=rgb.r-.25*mean;
    rgb*=clamp(1.+(.59*high+.21*low)/(.06+rgb.r),.76,1.33);
#endif
    rgb=blowingSand(rgb,vec3(frame(uv),1.));
    vec4 grit=texture(uSpecks,uv);
    rgb=rgb*(1.-grit.a)+grit.rgb;
    if(uSoil.x>0.)rgb=dirtyGlass(rgb,frame(uv));
    float vignette=dot(uv-.5,uv-.5);
    float sunFalloff=dot(frame(uv)-vec2(.36,.18),frame(uv)-vec2(.36,.18));
    rgb*=uGlow*(1.-.58*vignette)*mix(1.11,.81,smoothstep(.16,.93,sunFalloff));
    // Keep airborne sand lit even when it covers the opening to the sky.
    rgb*=1.119-.131*uSquall.y;
    // The portrait crop looks through a more strongly backlit part of
    // the storm. Compensate for the higher fraction of sun-facing rays.
    rgb*=mix(.799,1.,smoothstep(.58,1.51,uAspect));
    // Lift the toe off black and let the hottest dust roll into pale straw.
    float key=smoothstep(.055,.73,rgb.r);
    rgb*=.856+.46*key;
    rgb*=mix(vec3(.966,.873,.902),vec3(1.072,1.,.91),key);
    rgb+=vec3(.00083,.0028,.0041);
    vec3 col=pow(clamp(film(rgb),0.,1.),vec3(1./2.2));
    col=mix(col,vec3(dot(col,vec3(.296,.624,.08))),.053);
    vec2 f=gl_FragCoord.xy;
    vec2 jitter=texture(uNoise,(f+floor(217.*fract(uFrame*vec2(.543,.256))))/256.).ba;
    col+=(jitter.x+jitter.y-1.)*.014;
    result=vec4(col,1.);
}
`,
"grain": String.raw`out vec2 footprint;
flat out vec4 pigment;
flat out vec4 shape;
flat out vec4 lighting;
flat out vec3 facet;

void main() {
    int nx=textureSize(uGrains,0).x;
    ivec2 index=ivec2(gl_InstanceID%nx,gl_InstanceID/nx);
    vec4 state=texelFetch(uGrains,index,0);
    bool landing=uPlate>0.&&state.z<=uPlate;
    float contactTime=1.;
    if(landing){
        vec4 previous=texelFetch(uLastGrains,index,0);
        if(uDt<=0.||!crossesPane(previous,state)){
            gl_Position=vec4(2.,2.,0.,1.);
            return;
        }
        vec3 hit=paneHit(previous,state);
        state.xyz=vec3(hit.xy,uPlate);
        contactTime=hit.z;
    }
    vec2 pos=state.xy;
    float z=state.z;
    vec4 light=textureLod(uColor,clamp(pos,.001,.999),0.);
    // The opacity below vanishes outside these bounds. Skip the facet,
    // motion-blur and lighting work for fully hidden grains.
    if(light.w-z<=-.245||state.w<=0.||state.w>=1.||z<=.043){
        gl_Position=vec4(2.,2.,0.,1.);
        return;
    }
    vec3 seed=particleSeed(index);
    vec3 rand=hash3(vec3(index,117));
    vec3 rock=hash3(vec3(index,308));
    float energy=airAt(pos,z).w;
    vec3 q=materialAt(pos,z);
    vec4 a=grainsAt(q),b=gritAt(q,a);
    float concentration=packetLoad(a,b);
    vec2 velocity=trajectory(index,state)*uSize/max(.001,contactTime);
    float speed=length(velocity);
    vec2 axis=speed<.00002?vec2(1.,0.):velocity/speed;
    vec2 across=perp(axis);
    vec2 ray=frame(pos);
    vec3 view=normalize(vec3(ray,1.));
    vec3 key=sun();

    // Turn a mineral fragment about its own fixed oblique axis. Its age
    // advances with the wind, so a pause also freezes the turning facets.
    float coarse=pow(seed.y,5.);
    float phase=TAU*rand.y+state.w*(13.+33.*seed.x)*(1.-.33*coarse)+.38*energy;
    float inclination=1.72*rock.x-.86;
    vec2 pole=vec2(cos(TAU*rock.y),sin(TAU*rock.y));
    vec3 edge=vec3(pole*inclination,sqrt(1.-sq(inclination)));
    vec3 normal=cos(phase)*edge+sin(phase)*vec3(perp(pole),0.);
    vec3 tangent=cos(phase)*vec3(perp(pole),0.)-sin(phase)*edge;
    vec2 projected=toView(normal.xy-ray*normal.z);
    projected*=inversesqrt(.08+dot(projected,projected));
    vec2 face=vec2(dot(projected,axis),dot(projected,across));

    // Project an unequal pair of radii. Convolve the footprint with the
    // pixel filter and the circle of confusion before the shutter sweep.
    float aperture=uSize.y/1030.;
    float size=(.086+.051*rand.z+.225*coarse+.235*pow(seed.y,24.))*aperture/max(.074,z);
    size*=1.+(.092+.137*uSquall.x)*coarse*(1.-smoothstep(.2,.59,z));
    float blur=max(0.,.416/max(.065,z)-1.81)*aperture;
    // The quartic kernel covers almost the same area at every subpixel
    // location at this minimum radius, preventing flicker in the distance.
    float filter2=sq(1.024)+blur*blur;
    float base2=sq(1.27*size);
    float resolved=base2/(base2+filter2);
    float elongation=.37+1.26*rock.z;
    vec2 variance=vec2(filter2)+base2*(.81+elongation*face*face);
    float skew=base2*elongation*face.x*face.y;
    float shear=skew/variance.y;
    vec2 radii=sqrt(vec2(variance.x-skew*shear,variance.y));
    float shutter=mix(.0042,.009,rand.y)*pow(uWind,.70);
    float sweep=.5*speed*shutter;
    float lengthPx=sweep*inversesqrt(1.+sq(sweep/(.035*uSize.y)));
    // Clip the end of the shutter at the surface. The centroid of the
    // exposure trails the impact, so the flying grain cannot overshoot.
    if(landing)lengthPx=min(lengthPx,.5*speed*uDt*contactTime);
    float stretch=max(.015,lengthPx/radii.x);
    float opacity=visibleFraction(state)*(.31+.49*rand.x+.34*coarse)
                 *(.95+.53*energy)*min(1.,.92*size/radii.y+.292);
    opacity*=mix(1.035,.956,smoothstep(.07,.55,resolved));
    if(landing)opacity*=min(1.,uDt*contactTime/max(.001,shutter));
    opacity*=1.-.63*blur*blur/(base2+filter2);

    // Keep the grain inside its strand and fade it behind intervening dust.
    float visibility=smoothstep(-.245,.095,light.w-z);
    float fold=smoothstep(.37,.96,z/max(.36,light.w+.086));
    float forward=1.-.58*smoothstep(.42,1.48,z);
    vec4 fog=textureLod(uVeil,veilUV(pos),0.);
    vec4 medium=atPoint(uShadow,vec3(ray,1.)*(z/frontScale));
    float dust=mix(fog.r+.52*fog.b,fog.g+.52*fog.a,smoothstep(airDepth.x,airDepth.y,z));
    dust=mix(dust,smoothstep(-.244,.084,medium.b),.77*smoothstep(.38*frontScale,.93*frontScale,z));
    float cloud=sat(.39*concentration+1.20*dust+.17*energy+.14*fold);
    float gather=smoothstep(.12,.8,.77*concentration+.79*dust);
    opacity*=(.12+1.46*cloud*sqrt(cloud))*(.36+1.03*gather)*(.89+.3*uSquall.x+.12*uSquall.z);
    vec2 through=smoothstep(airDepth-vec2(.136,.156),airDepth+vec2(.136,.156),vec2(z));
    float haze=dot(densityOf(fog),through);
    opacity*=visibility*forward*exp(-.47*haze-.53*dust*sat(z*1.7)*(.72+uSquall.y));

    // Clumps shed a few coarse fragments just in front of the viewer.
    // Their visibility still follows the intervening dust above.
    float rush=(1.-smoothstep(.15,.43,z))*smoothstep(.25,.82,dust+.25*gather);
    opacity*=1.105+(.72+.44*uSquall.x)*rush;
    // Transmitted light through pale quartz, diffuse light on the rough
    // faces and a small directional reflection where a facet lines up.
    float clear=smoothstep(.414,.974,seed.z);
    float facing=abs(dot(view,normal));
    float sunward=abs(dot(key,normal));
    float exposed=exp(-.124*medium.r-.078*medium.g);
    vec3 halfVec=(key-view)*inversesqrt(.00001+dot(key-view,key-view));
    float gloss=pow(abs(dot(halfVec,normal)),28.)+.51*pow(abs(dot(halfVec,tangent)),48.);
    float sky=.052+.948*exposed;
    vec3 mineral=mix(vec3(.466,.182,.051),vec3(.607,.354,.162),rock.x);
    vec3 transmitted=light.rgb*(.081+.733*clear);
    float diffuse=.032+.070*sunward;
    float backlight=sqrt(max(.0,light.r))*.37;
    float skim=rush*smoothstep(.48,.967,abs(dot(halfVec,tangent)));
    vec3 rimLight=(skim*.173+.048*backlight*rush)*vec3(1.,.52,.257);
    vec3 body=vec3(.006,.0026,.0013)+transmitted+rimLight+
              mineral*sky*(diffuse+clear*(.487+.407*facing));
    vec3 glint=vec3(.924,.623,.302)*exposed*gloss*(.12+.92*sq(rand.z))*(.29+.71*clear);
    body=mix(body+glint,light.rgb,.215*fold);
    // Retain a readable glint on the longest sweeps. Compute this once
    // per vertex instead of raising a power at each covered pixel.
    float exposure=pow(1.+2.35*stretch*stretch,.316);
    pigment=vec4(body,min(.87,opacity*uGrain)*exposure);

    // Rotate the sun and a chipped edge into the frame of the actual path.
    vec2 toward=toView(key.xy-ray*key.z);
    toward*=inversesqrt(.0001+dot(toward,toward));
    vec2 dir=vec2(dot(toward,axis),dot(toward,across));
    float detail=sqrt(resolved);
    // A rough light-facing shoulder is visible even on dark grit.
    facet=mineral*sky*(.229+.58*clear)*detail+glint+rimLight*.68;
    lighting=vec4(dir,detail,dot(face,dir));
    shape=vec4(stretch,resolved,face.x,face.y);
    vec2 corner=vec2((gl_VertexID&1)==1?1.:-1.,(gl_VertexID&2)==2?1.:-1.);
    vec2 offset=corner*vec2(lengthPx+radii.x,radii.y);
    footprint=offset/radii;
    offset.x+=shear*offset.y;
    if(landing)offset.x-=lengthPx;
    pos+=(axis*offset.x+across*offset.y)/uSize;
    gl_Position=vec4(pos*2.-1.,0.,1.);
}
`,
"imprint": String.raw`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uNoise;
in vec2 local;
flat in vec4 material;
flat in vec3 direction;
layout(location=0) out vec4 result;

// Dry, crushed sand has a darker core, a broken lit shoulder, and
// fine fragments carried a little way along the original trajectory.
void main(){
    float energy=material.x, radius=material.y, skim=material.z;
    vec4 grain=textureLod(uNoise,(gl_FragCoord.xy+floor(material.w*619.))/256.,0.);
    vec4 rough=textureLod(uNoise,local*.015+material.w,0.)-.5;
    vec2 p=local;
    p.y+=.23*rough.b+.12*p.x*(material.w-.5);
    p.x-=clamp(p.x,0.,1.+2.32*skim)*(.21+.44*skim);
    float len=length(p);
    float ramp=dot(p,direction.xy)/max(.1,len);
    float aa=.53/radius+.156;
    float edge=len-(.84+.43*rough.g+.25*(grain.a-.5));
    float core=1.-smoothstep(-aa,aa,edge);
    float lip=(1.-smoothstep(0.,aa+.125,abs(edge+.11)))*smoothstep(-.11,.93,ramp);
    float tail=1.+.57*skim*max(0.,local.x);
    vec2 track=vec2(local.x/tail,p.y);
    float dust=exp(-.29*dot(track,track))*smoothstep(-4.5,-1.,p.x)
              *(1.-smoothstep(3.+4.*skim,6.+5.*skim,local.x));
    float fragments=smoothstep(.72,.91,grain.g+.29*rough.r);
    float shell=mix(1.,smoothstep(.46,1.14,len),direction.z);
    float powder=dust*(.089+.24*grain.r+.62*fragments)*shell;
    float solid=(.46+.68*grain.a)*core*shell+fragments*dust*.54;
    float rim=(.3+.7*grain.b)*lip*shell+powder*(.052+.17*grain.b);
    float fresh=dust*(.46+.44*grain.b);
    result=energy*vec4(powder,solid,rim,fresh);
}
`,
"integrate": String.raw`// Each grain has a position in the camera frustum and an age. Advance depth
// first, then project onto the new ray. Re-seed departures in the volume to
// avoid build-up along the edges when the wind is aimed directly at the eye.
// Convert the local perspective derivative back into world velocity,
// advance in space, then project. The denominator shrinks on approach.
uniform sampler2D uContact;
vec3 advance(vec3 start,vec3 at,vec3 velocity,float dt){
    vec2 lateral=toWorld(velocity.xy)*max(.055,at.z)/focal()+frame(at.xy)*velocity.z;
    vec3 p=vec3(frame(start.xy),1.)*start.z+dt*vec3(lateral,velocity.z);
    return vec3(project(p),p.z);
}
void main(){
    ivec2 index=ivec2(gl_FragCoord.xy);
    vec3 seed=particleSeed(index);
    vec4 last=texelFetch(uGrains,index,0);
    float age=last.a+uDt*(.16+.201*seed.z);
    bool outside=any(greaterThan(abs(last.xy-.5),vec2(.565)));
    bool spawn=uOptions.y>.5 || age>=1. || last.z<max(.037,uPlate) || last.z>1.73 || outside;
    // The grain that hit the cover stops here, leaving the pit behind.
    if(uOptions.z>.5)spawn=spawn||all(equal(ivec2(texelFetch(uContact,ivec2(0),0).zw),index));
    if(spawn){
        vec3 a=hash3(vec3(index,3.+mod(uFrame,1048576.)));
        vec3 b=hash3(vec3(index,211.+mod(uFrame,1048576.)));
        last=vec4(a.xy*1.096-.048,.135+1.385*pow(a.z,.794),0.);
        // Replace some departures with particles entering from deeper in
        // the storm. Their full route through the focus plane is visible.
        // Favor the central rays slightly when coming straight at the eye.
        float axial=1.-smoothstep(.025,.24,length(uVelocity.xy-lensShift()*uVelocity.z));
        if(uOptions.y<.5 && b.z<.395*axial) {
            float launch=.763+.629*a.z;
            float radius=length(last.xy-.5);
            float spread=.57+.31*smoothstep(.06,.71,radius);
            last.xyz=vec3(.5+(last.xy-.5)*spread,launch);
        }
        if(outside && uOptions.y<.5 && uVelocity.z>-.192){
            if(abs(uVelocity.x)>abs(uVelocity.y))last.x=uVelocity.x>0.?-.037:1.037;
            else last.y=uVelocity.y>0.?-.037:1.037;
        }
        age=uOptions.y>.5?b.x:0.;
    }
    vec4 flow=airAt(last.xy,last.z);
    vec3 v=carrier(last.xy,last.z,flow);
    // Midpoint integration keeps the path inside small, rapidly turning
    // vortices, even when presentation frames are far apart.
    vec3 mid=advance(last.xyz,last.xyz,v,.5*uDt);
    vec3 speed=carrier(mid.xy,mid.z,airAt(mid.xy,mid.z));
    vec3 p=advance(last.xyz,mid,speed,uDt);
    if(uStir>0. && flow.w>.001 && uDt>0.){
        // Reconcile the forward trajectory with the actual displacement of
        // the material map. This includes wake decay and numerical diffusion.
        vec3 oldP=vec3(frame(last.xy),1.)*last.z;
        vec3 newP=vec3(frame(p.xy),1.)*p.z;
        vec3 a=airSample(uBefore,vec3(last.xy,sliceAt(last.z))).xyz;
        vec3 b=airSample(uWarp,vec3(p.xy,sliceAt(p.z))).xyz;
        vec3 eddy=rollField((oldP+newP)*.5-uTravel,true);
        vec2 turn=uTurn.xy+uTurn.z*perp(frame(last.xy)-sight());
        vec3 error=oldP-newP+uDt*(uVelocity+eddy-vec3(turn*last.z,0.))+b-a;
        float correction=.74*sat(flow.w*2.5);
        correction*=min(1.,.29*uDt/(length(error)+.000001));
        newP+=correction*error;
        p=vec3(project(newP),newP.z);
    }
    result=vec4(p,age);
}
`,
"light": String.raw`void main(){
    vec3 p=worldAtCell(gl_FragCoord.xy);
    // Only integrate sunlight at locations reachable by a camera ray or
    // its short forward lighting probe. Offscreen dust can still cast shadows.
    vec2 dist=abs(toView(p.xy-p.z*sight()))-.5*vec2(uAspect,1.)*p.z/focal();
    if(max(dist.x,dist.y)>.10+.14*smoothstep(1.2,2.3,p.z)||p.z>3.28) {
        result=vec4(0.);
        return;
    }
    vec2 tile=floor(gl_FragCoord.xy/(uGrid.xy+2.));
    vec3 L=sun();
    vec2 origin=tile*(uGrid.xy+2.)+1.;
    vec2 invSize=1./((uGrid.xy+2.)*uGrid.zw);
    float trans=0., span=.017, x=0.;
    float local=0.,contact=0.;
#ifdef PHONE
    const int probes=12;
#else
    const int probes=15;
#endif
    for(int j=0;j<probes;j++){
        vec2 at=gridPoint(p+L*(x+.48*span)).xy*uGrid.xy;
        if(any(lessThan(at,vec2(0.)))||any(greaterThan(at,uGrid.xy))) break;
        float dAlong=textureLod(uMap,(origin+at)*invSize,0.).r;
        if(j==1)contact=dAlong;
        float s=sigma(dAlong+.008);
        trans+=s*span;
        if(j==4)local=trans;
        if(trans>45.) break;
        x+=span;
#ifdef PHONE
        span*=j<4?1.25:1.49;
#else
        span*=1.25;
#endif
    }
    vec4 field=texelFetch(uMap,ivec2(gl_FragCoord.xy),0);
    // Reuse the second light sample to resolve contact shadows in the
    // camera pass. This removes two filtered atlas reads at each step.
    result=vec4(trans,local,field.r,contact);
}
`,
"march": String.raw`// Integrate extinction and in-scattered light front to back.
void main() {
    vec2 v=uv+uJitter/uSize;
#ifdef PHONE
    float y=gl_FragCoord.y+uJitter.y;
    float edge=uBands.y-uBands.z;
    float outside=min(y,edge)+max(0.,y-uSize.y+edge);
    v.y=(y+outside*uBands.w)/uBands.x;
#endif
    vec3 dir=vec3(frame(v),1.), rd=normalize(dir);
    float zEnd=3.03;
    vec3 bg=deepDust(dir);
#ifdef PHONE
    // Move the blue-noise tile each frame. A small uncorrelated component
    // keeps its lattice out of bright, optically thick folds.
    vec2 shift=mod(floor(uFrame)*vec2(37.,19.),64.);
    vec2 scramble=textureLod(uNoise,(gl_FragCoord.xy+vec2(0.,uBands.z)+shift)/256.,0.).gr;
    float noise=fract(scramble.x+.618034*uFrame+.56*(scramble.y-.5));
    float z=.2035+.01*(noise-.5);
    float ds=.023;
#else
    float noise=fract(textureLod(uNoise,gl_FragCoord.xy/256.,0.).g+.618034*uFrame);
    float z=.186+.031*noise;
    float ds=.036;
#endif
    vec3 col=vec3(0.);
    float T=1.;
    vec3 L=sun();
    float rim=phase(dot(rd,L),.67);
    float wide=phase(dot(rd,L),.37);
    vec3 direct=vec3(1.09,.487,.193)*(.24+.19*min(4.,rim))*mix(1.,.71,uMode);
    vec3 indirect=vec3(.312,.11,.038)*(.41+.245*wide)*mix(1.,.55,uMode);
    vec3 ambient=mix(vec3(.021,.0086,.0047),vec3(.009,.0036,.0024),uMode);
    float weightZ=0.;
    float rise=smoothstep(-.56,.62,dir.x+.53*dir.y);
    vec3 bounce=vec3(.867,.402,.184)*(.54+.74*rise);
    for(int i=0;i<STEPS;i++){
        if(z>=zEnd||T<.013)break;
        ds=min(zEnd-z,ds);
#ifdef PHONE
        vec3 pos=dir*(z+(.5+.195*(noise-.5))*ds);
#else
        vec3 pos=dir*(z+(.30+.4*noise)*ds);
#endif
        // The two caches share coordinates. Compute their slices just once.
        vec3 loc=pos;
        loc.z-=L.z*loc.x/L.x;
        vec3 grid=gridPoint(loc);
        float layer=clamp(grid.z*(uGrid.z*uGrid.w)-.5,0.,uGrid.z*uGrid.w-1.001);
        vec2 s0=coordInTile(grid.xy,floor(layer));
        vec2 s1=coordInTile(grid.xy,floor(layer)+1.);
        float blend=fract(layer);
        // Density is already present in the shadow cache. In an empty
        // interval there is no need to fetch material displacement.
        vec4 light=mix(textureLod(uShadow,s0,0.),textureLod(uShadow,s1,0.),blend);
        float baseDensity=light.b;
        float d=baseDensity;
        if(d>-.114){
            vec3 warp=mix(textureLod(uMap,s0,0.).yzw,textureLod(uMap,s1,0.).yzw,blend);
            vec3 q=pos+warp-frontTravel()*1.013;
            float details=0.;
            if(d<.238) {
                vec3 billow=q-.02076*frontTravel();
                vec4 lump=volumeNoise(billow*vec3(1.36,3.17,1.78));
                details=dot(lump.rg,vec2(.146,.091));
                vec3 thread=q+.018*vec3(lump.ba,lump.r)+.02365*frontTravel();
                vec4 grit=volumeNoise(thread*vec3(3.86,9.1,5.67));
                details+=dot(grit.rg,vec2(.083,.054));
                if(pos.z<1.32){
                    vec4 closeGrain=volumeNoise(thread*vec3(9.32,20.71,14.6)+.108*grit.bag);
                    details+=dot(closeGrain.rg,vec2(.052,.033))*(1.-smoothstep(.71,1.32,pos.z));
                }
                details*=smoothstep(-.114,-.066,d)*(1.-smoothstep(.162,.238,d));
            }
            d+=details;
            float rho=sigma(d);
            // Use a short first attenuation interval after crossing an empty gap.
            float stepLen=min(ds,.021*STEP_SCALE+.012);
            if(rho>.001){
                float contact=sigma(light.a+.008);
                vec4 close=volumeNoise((q+L*.014-.02076*frontTravel())*vec3(1.36,3.17,1.78));
                float nearSample=d+.443*(light.a-light.b)-.72*details+dot(close.rg,vec2(.101,.054));
                float local=.006*rho+.021*sigma(nearSample)+.028*contact;
                float regional=max(.0,light.g-sigma(light.b+.008)*.022);
                float far=max(.0,light.r-light.g);
                float tau=local+regional*.38;
                float broad=exp(-.049*far);
                float thin=exp(-.85*tau-.256*far);
                float thick=exp(-.43*tau);
                float occl=exp(-.43*local);
                vec3 radiance=ambient*(.56+.84*occl+.48*broad)+(.441+.735*rise)*(direct*thin+indirect*(.106+.91*broad)*(.78*thick+.22*occl));
                // Sunlight scattered through surrounding dust reaches the
                // lip of a billow more readily than a deeply recessed fold.
                float curlShade=exp(-.35*regional-.585*local);
                float lip=smoothstep(-.062,.078,d-nearSample);
                radiance+=bounce*(.253+.747*broad)*curlShade*(.194+2.12*lip);
                // The nearest dust is largely in the shadow of the uprush.
                // Hold the warm light in the recesses behind its silhouette.
                float shade=1.-smoothstep(.24,.982,pos.z);
                radiance*=1.-shade*(.337+.212*(1.-broad));
                float trans=exp(-rho*stepLen/rd.z);
                float a=T*(1.-trans);
                col+=a*radiance;
                weightZ+=a*z;
                T*=trans;
            }
        }
        z+=ds;
#ifdef PHONE
        ds=mix(.018,.115,smoothstep(.044,.232,-baseDensity));
        ds=max(ds,(zEnd-z)/max(1.,float(STEPS-1-i))*.328);
#else
        ds=mix(.0125,.081,smoothstep(.032,.263,-d))*STEP_SCALE;
        ds=max(ds,(zEnd-z)/max(1.,float(STEPS-1-i))*.42);
#endif
    }
    col+=T*bg;
    // Extinction on the camera ray decides how much collimated sunlight
    // survives. The broader aureole persists after the disc has disappeared.
    vec2 cone=dir.xy-vec2(.363,.179);
    float angle2=dot(cone,cone);
    float disc=1.-smoothstep(.000025,.000058,angle2);
    float halo=1./(1.+517.*angle2);
    float scatter=1./(1.+36.*angle2);
    float directSun=5.11*disc+.53*halo+.21*scatter;
    col+=vec3(1.,.654,.315)*directSun*pow(T,.77)*exp(-3.08*uSquall.y);
    // Thin dust fills the gaps between dense billows and catches light
    // transmitted along the same rays as the volumetric shadows.
    float range=weightZ+T*zEnd;
    vec2 rays=vec2(0.);
#ifdef PHONE
    const int shafts=5;
#else
    const int shafts=8;
#endif
    for(int i=0;i<shafts;i++){
#ifdef PHONE
        vec3 pos=dir*range*((float(i)+mix(.5,noise,.442))/float(shafts));
#else
        vec3 pos=dir*range*((float(i)+noise)/float(shafts));
#endif
        float tau=atPoint(uShadow,pos).r;
        rays+=exp(-vec2(.368,.061)*tau);
    }
    rays*=1./float(shafts);
    vec3 fogLight=ambient*1.43+direct*rays.x*.33+indirect*rays.y*.455;
    fogLight+=bg*(.13+.15*rays.y);
    col=mix(col,fogLight,1.-exp(-(.15+.117*uSquall.y)*range/rd.z));
    result=vec4(col,range*frontScale);
}
`,
"packet": String.raw`#version 300 es
precision highp float;
in vec2 offset;
flat in vec4 mass;
out vec4 result;
void main() {
    result=mass*exp(-3.56*dot(offset,offset));
}
`,
"pressure": String.raw`void main() {
    ivec3 i=voxel();
    vec3 h=spacing();h*=h;
    float x=fetch(uPressure,i+X).x+fetch(uPressure,i-X).x;
    float y=fetch(uPressure,i+Y).x+fetch(uPressure,i-Y).x;
    float z=fetch(uPressure,i+Z).x+fetch(uPressure,i-Z).x;
    float div=texelFetch(uAux,ivec2(gl_FragCoord.xy),0).a;
    float pressure=(dot(h,vec3(x,y,z))-div)/((h.x+h.y+h.z)*2.+.013);
    result=vec4(pressure,0.,0.,1.);
}
`,
"project": String.raw`float curlAt(ivec3 i){return length(fetch(uAux,i).xyz);}
void main() {
    ivec3 i=voxel();
    vec3 h=spacing()*.5;
    vec3 pressureGradient=h*vec3(fetch(uPressure,i+X).x-fetch(uPressure,i-X).x,
                                fetch(uPressure,i+Y).x-fetch(uPressure,i-Y).x,
                                fetch(uPressure,i+Z).x-fetch(uPressure,i-Z).x);
    vec3 eta=h*vec3(curlAt(i+X)-curlAt(i-X),curlAt(i+Y)-curlAt(i-Y),curlAt(i+Z)-curlAt(i-Z));
    vec3 curl=texelFetch(uAux,ivec2(gl_FragCoord.xy),0).xyz;
    vec3 confinement=cross(eta/(length(eta)+.00022),curl);
    vec4 s=texelFetch(uFlow,ivec2(gl_FragCoord.xy),0);
    vec3 v=s.xyz-pressureGradient+confinement*(uDt*18.);
    // The storm front entrains nearby suspended dust. Keep the wake
    // coherent across the visible depth, while retaining each roll in Z.
    vec4 front=airSample(uFlow,vec3(location().xy,sliceAt(.875)));
    float entrained=(1.-exp(-uDt*4.6))*sat(front.w*1.46);
    v.xy=mix(v.xy,front.xy,entrained);
    // Pressure is global, but the disturbance belongs to the air touched
    // by the stroke. Do not let vorticity continually feed its own wake.
    float support=smoothstep(.003,.069,s.w);
    v*=support*min(1.,.94/(length(v)+1.e-5));
    result=vec4(v,min(1.12,s.w+support*uDt*length(curl)*.45));
}
`,
"residue": String.raw`// Integrate suspended fines striking each point on the cover. The actual
// moving foreground layer supplies the powder. Glass roughness only
// determines how much of it sticks. Old deposits stay in glass space.
void main(){
    vec4 flow=airAt(uv,airDepth.x);
    vec3 wind=carrier(uv,airDepth.x,flow);
    vec2 along=wind.xy*inversesqrt(.031+dot(wind.xy,wind.xy));
    vec2 at=veilUV(uv);
    vec2 drift=along/veilSpan();
    vec4 front=textureLod(uVeil,at,0.);
    vec4 upstream=textureLod(uVeil,at-.013*drift,0.);
    // Subtract ambient extinction. Air alone must leave clean glass,
    // even during a strong pressure pulse at maximum speed.
    vec2 haze=densityOf(.74*front+.26*upstream)-densityOf(vec4(0.));
    float depth=textureLod(uColor,uv,0.).a;
    float bank=1.-smoothstep(.4,1.07,depth);
    float dust=.87*haze.x+.13*haze.y;
    float incoming=smoothstep(.019,.571,dust)*(.57+.62*bank+.54*flow.w);
    float normal=clamp(-wind.z,0.,1.63);
    float shear=length(uVelocity.xy-lensShift()*uVelocity.z);
    float flux=normal*incoming*(.83+.24*uWind);
    // A glancing current scours the exposed face. A dense eddy can
    // deliver powder and remove the older, loosely bound portion.
    float loss=.177+.136*normal+1.57*shear+.52*flow.w+.216*flux;
    float removed=1.-exp(-uDt*loss);
    float dose=.392*flux*adhesion()*removed/loss;
    vec2 px=gl_FragCoord.xy;
    vec4 coarse=textureLod(uNoise,px*(.043/256.),0.);
    vec4 mid=textureLod(uNoise,px*(.331/256.),0.);
    vec4 fine=textureLod(uNoise,px/256.,0.);
    float grip=smoothstep(.146,.837,.473*coarse.b+.335*mid.r+.192*fine.g);
    float flecks=smoothstep(.867,1.036,.68*fine.r+.29*mid.g+.09*coarse.g);
    float stain=grip*(.19+.83*fine.b+.37*mid.a);
    float grit=grip*(.024+.137*fine.a+1.78*flecks);
    result=vec4(dose*vec3(stain,grit,grit*(.087+.21*fine.g)),removed);
}
`,
"sand": String.raw`// Fine suspended sand and resolved grains share the same local eddy field.
// Both the haze and its resolvable grains use the same material sample.
vec4 grainsAt(vec3 q) {
    return textureLod(uCloud,q*.833+vec3(.563,.208,.139),0.)-.5;
}
vec4 gritAt(vec3 q,vec4 a) {
    return textureLod(uCloud,q*2.21+.154*vec3(a.ba,a.g),0.)-.5;
}
vec3 materialAt(vec2 v,float z) {
    vec3 p=displace(vec3(frame(v),1.)*z,v).xyz-uTravel;
    return p-rollField(p,false);
}
// No per-grain direction or random velocity. The two positions used for
// motion blur and dust deposition come from the actual integration step.
vec2 trajectory(ivec2 index,vec4 state) {
    vec4 prev=texelFetch(uLastGrains,index,0);
    if(state.a>prev.a && prev.z>.035 && uDt>0.)
        return (state.xy-prev.xy)/uDt;
    return carrier(state.xy,state.z,airAt(state.xy,state.z)).xy/vec2(uAspect,1.);
}
float packetLoad(vec4 a,vec4 b) {
    return sat(.409+.95*a.r+.67*b.r+.49*b.g+.36*a.b);
}
float visibleFraction(vec4 state) {
    return smoothstep(0.,.031,state.a)*(1.-smoothstep(.89,1.,state.a))*smoothstep(.043,.114,state.z);
}
vec3 particleSeed(ivec2 index) {return hash3(vec3(index,197));}

// Both the last airborne streak and the mark left on the pane must end
// at the same intersection. Interpolate before perspective division.
bool crossesPane(vec4 last,vec4 now) {
    return last.z>uPlate&&now.z<=uPlate&&now.a>last.a&&last.a>0.&&last.a<1.;
}
vec3 paneHit(vec4 last,vec4 now) {
    float t=sat((last.z-uPlate)/max(.000001,last.z-now.z));
    return vec3(mix(last.xy*last.z,now.xy*now.z,t)/max(.001,uPlate),t);
}
`,
"shared": String.raw`#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2D;
in vec2 uv;
layout(location=0) out vec4 result;
uniform float uTime, uAspect, uDt, uFrame, uMode, uWind, uGlow, uStrength, uStir, uGrain, uCount;
uniform vec2 uSize, uJitter;
uniform float uPlate;
uniform vec2 uSoil;
float adhesion(){return smoothstep(0.,1.,uSoil.x);}
uniform sampler2D uFlow, uWarp, uBefore, uMap, uShadow, uPrev, uColor, uNoise, uAux, uPowder, uLastGrains, uPressure, uGrains, uSpecks, uVeil;
uniform sampler3D uCloud;
uniform vec4 uGrid, uSim, uSquall;
uniform vec3 uTravel, uVelocity;
uniform vec4 uMouse, uMotion, uOptions;
// The atlas is in units of a large dust bank. World units are used by
// the wind, the grains, the foreground dust and the wake.
const float frontScale=1.09;
const vec2 airDepth=vec2(.244,.475);
vec3 frontTravel(){return uTravel/frontScale;}
const float PI = 3.141592654;
const float TAU = 6.283185307;
float sat(float x) { return clamp(x,0.,1.); }
float sq(float x) { return x*x; }
vec2 perp(vec2 v) { return vec2(-v.y, v.x); }
vec3 hash3(vec3 p) {
    uvec3 a=uvec3(ivec3(p));
    a=a*1664525u+1013904223u;
    a.x+=a.y*a.z; a.y+=a.z*a.x; a.z+=a.x*a.y;
    a^=a>>16u;
    a.x+=a.y*a.z; a.y+=a.z*a.x; a.z+=a.x*a.y;
    return vec3(a)*(1./4294967296.);
}
mat2 rot(float a) {
    float c=cos(a), s=sin(a);
    return mat2(c,s,-s,c);
}
#ifdef PHONE
uniform vec4 uLens;
// Logical ray height, edge width, rows removed per edge and expansion.
uniform vec4 uBands;
float focal(){return uLens.x;}
float bankFocal(){return uLens.w;}
vec2 lensShift(){return uLens.yz;}
#else
float focal() {
    return 1.28*clamp(.74+.15*uAspect,.79,1.24);
}
float bankFocal(){return focal();}
vec2 lensShift(){
    return vec2(.206,.039)*(1.-smoothstep(.44,1.5,uAspect));
}
#endif
// Camera roll and displacement of the principal ray. The pressure grid
// remains in screen coordinates while the material lives in world space.
uniform vec4 uHead;
uniform vec3 uTurn;
vec2 toWorld(vec2 p){return p*uHead.x+perp(p)*uHead.y;}
vec2 toView(vec2 p){return p*uHead.x-perp(p)*uHead.y;}
vec2 sight(){return lensShift()+uHead.zw;}
vec2 frame(vec2 v) {
    return toWorld((v-.5)*vec2(uAspect,1.)/focal())+sight();
}
// Trace the near air beyond the frame. Its farthest light probe
// reaches .128 picture heights toward the sun. Without this border a
// whole strip of pixels would share a single row or column of shadow.
vec2 veilSpan(){return vec2(uAspect,1.)+vec2(.154,.096);}
vec2 veilUV(vec2 screen){return (screen*vec2(uAspect,1.)+.017)/veilSpan();}
vec2 fromVeil(vec2 p){return (p*veilSpan()-.017)/vec2(uAspect,1.);}
vec2 project(vec3 p) {
    return toView(p.xy/max(p.z,.025)-sight())*focal()/vec2(uAspect,1.)+.5;
}
// Perspective derivative for a parcel carried by wind in world space.
// With a negative z velocity, grains on opposite sides of the lens separate.
vec2 projectedSpeed(vec2 v,float depth,vec3 velocity){
    vec2 linear=(velocity.xy-frame(v)*velocity.z)/max(.055,depth);
    return toView(linear-uTurn.xy)*focal()-uTurn.z*perp((v-.5)*vec2(uAspect,1.));
}
// A small, zero-mean turnover field modifies the material coordinates.
// Its time derivative is shared with the grain and filament integrators.
vec3 rollField(vec3 material, bool derivative) {
    vec4 v=textureLod(uCloud,material*.655+vec3(.21,.454,.613),0.)-.5;
    float a=1.316*uTime+v.r*3.5;
    float c=cos(a),s=sin(a);
    vec3 p=v.bag;
    vec3 q=vec3(v.g,v.a,-v.b);
    float amplitude=.127*uStrength;
    vec3 roll=amplitude*(derivative?1.316*(c*p-s*q):(s*p+c*q));
    // Retain the small rolls that break up the radial streaks without
    // letting a passing wave drag the center of expansion sideways.
    vec3 phase=vec3(dot(material,vec3(.28,6.97,1.8)),
                    dot(material,vec3(-1.04,15.72,3.1)),
                    dot(material,vec3(6.6,1.24,-.94)));
    vec3 rate=vec3(2.33,-2.85,2.14);
    phase+=rate*uTime+vec3(.19,2.21,1.3)+1.48*v.bga;
    vec3 wave=(derivative?rate*cos(phase):sin(phase))*vec3(.023,.010,.016)*uStrength;
    return roll+vec3(wave.x+wave.y,wave.z+.073*wave.y,-.27*wave.x+.4*wave.z);
}
vec3 sun() {
    return normalize(vec3(1.,mix(.51,.35,uMode),mix(.81,.51,uMode)));
}
`,
"sky": String.raw`// Henyey-Greenstein phase, with both rays pointing away from the camera.
float phase(float ct,float g) {
    float k=max(.001,1.+g*g-2.*g*ct);
    return (1.-g*g)/(k*sqrt(k));
}
vec3 deepDust(vec3 rd) {
    vec3 sunRay=normalize(vec3(.402,.183,1.));
    float f=phase(dot(normalize(rd),sunRay),.67);
    vec3 p=rd*3.7-frontTravel();
    vec4 advected=textureLod(uCloud,p*.18+vec3(.275,.416,.308),0.)-.5;
    float w=.61*advected.b+.27*advected.g;
    return (vec3(.222,.075,.027)+vec3(.147,.079,.029)*f)*exp(2.2*w)*mix(1.,.24,uMode);
}
`,
"solver": String.raw`// Velocities are measured in picture heights per second. Finite differences
// account for the different voxel size along the depth axis.
ivec3 voxel() {
    vec2 tile=floor(gl_FragCoord.xy/uSim.xy);
    return ivec3(mod(gl_FragCoord.xy,uSim.xy),tile.x+tile.y*uSim.z);
}
ivec2 address(ivec3 i) {
    ivec3 q=clamp(i,ivec3(0),ivec3(simCount())-1);
    int w=int(uSim.z);
    return q.xy+ivec2(q.z%w,q.z/w)*ivec2(uSim.xy);
}
vec4 fetch(sampler2D tex,ivec3 i) {
    return texelFetch(tex,address(i),0);
}
vec3 spacing() {
    return simCount()/(domain()*padding*uSim.y);
}
vec3 location() { return fromGrid((vec3(voxel())+.5)/simCount()); }
float falloff(vec3 c) {
    vec3 q=toGrid(c);
    vec3 a=min(q,1.-q)*simCount();
    return smoothstep(.0,2.5,min(min(a.x,a.y),a.z));
}
const ivec3 X=ivec3(1,0,0), Y=ivec3(0,1,0), Z=ivec3(0,0,1);
`,
"speck": String.raw`#version 300 es
precision highp float;
in vec2 footprint;
flat in vec4 pigment;
flat in vec4 shape;
flat in vec4 lighting;
flat in vec3 facet;
out vec4 result;

void main() {
    // Integrate a softened grain over the fraction of the shutter during
    // which it covers this pixel. The moments avoid sampling a row of dots.
    float y=footprint.y;
    float h=shape.x, sharp=shape.y;
    float r2=max(0.,1.-y*y);
    float r=sqrt(r2);
    float bevel=sharp*.48;
    float lo=min(0.,-r+bevel*max(0.,r-.51+shape.z*y));
    float hi=max(0., r-bevel*max(0.,r-.67-shape.w*y));
    vec2 range=clamp(footprint.x+vec2(-h,h),lo,hi);
    float width=range.y-range.x;
    float x=.5*(range.y+range.x);
    float w2=width*width;
    float m2=x*x+w2/12.;
    float m4=x*x*(x*x+.5*w2)+w2*w2/80.;
    float k=mix(r2*r2-2.*r2*m2+m4,r2-m2,.81*sharp);
    float coverage=.5*width/h;
    // A softly opening shutter puts the exposure near the actual grain,
    // fading at both ends. Wide near-lens blur takes precedence over edges.
    float t=(footprint.x-x)/(h+.38);
    float pulse=max(0.,1.-t*t);
    float shutter=mix(1.,pulse*(1.21+.29*shape.z*t),h/(h+.59));
    float a=min(.92,pigment.a*max(0.,k)*coverage*shutter);
    float side=dot(vec2(x,y),lighting.xy)+.12*t*shape.w;
    float ridge=smoothstep(.055,.71,side+.23*lighting.w);
    float face=dot(vec2(x,y),shape.zw);
    float tone=.82*side+.12*smoothstep(-.13,.13,face)-.153;
    vec3 color=pigment.rgb*max(.24,1.+lighting.z*tone)+facet*ridge;
    result=vec4(color*a,a);
}
`,
"strike": String.raw`// Resolve a small, irregular sample of the live grains on the GPU.
// Pick a visible coarse one near the cover, away from existing dimples.
uniform vec4 uImpact;
uniform sampler2D uGlass;
void main(){
    int count=int(uCount), stride=textureSize(uGrains,0).x;
    vec3 draw=hash3(vec3(uFrame+298.,uImpact.x,uImpact.w));
    vec2 scale=vec2(uAspect,1.)/min(1.,uAspect);
    float best=1.e5;
    vec4 impact=vec4(0.);
    for(int i=0;i<768;i++){
        // Random offsets avoid repeatedly hitting the same subset when
        // the active particle count is a multiple of a fixed stride.
        float offset=hash3(vec3(i,draw.xy*65536.)).x;
        int k=min(count-1,int(offset*float(count)));
        ivec2 index=ivec2(k%stride,k/stride);
        vec4 grain=texelFetch(uGrains,index,0);
        vec2 p=grain.xy;
        vec2 margin=min(p,1.-p)*scale;
        float center=length((p-.5)*scale);
        float depth=abs(grain.z-.109);
        if(depth>=best)continue;
        float loss=depth+.133*(1.-hash3(vec3(index,197.)).y);
        loss+=.145*(1.-smoothstep(.014,.045,grain.w))+.12*smoothstep(.85,.97,grain.w);
        if(min(margin.x,margin.y)<.069||center<.149)loss+=4.;
        if(grain.z<max(.073,uPlate)||grain.w>.963)loss+=1.;
        if(uImpact.x<.5)loss+=.16*abs(center-.368);
        if(loss>=best)continue;
        for(int j=0;j<int(uImpact.x);j++){
            vec2 distance=(p-texelFetch(uGlass,ivec2(j,0),0).xy)*scale;
            if(dot(distance,distance)<.0081)loss+=.61;
        }
        if(loss<best){best=loss;impact=vec4(p,vec2(index));}
    }
    // The grain texture is 256 columns wide. Each column's integer ID
    // and three additional bits for the incident direction are exactly
    // representable in a half float. The integrator only reads the ID.
    vec4 last=texelFetch(uLastGrains,ivec2(impact.zw),0);
    vec2 v=(impact.xy-last.xy)*scale;
    if(last.z<=.035||dot(v,v)<1.e-11)
        v=projectedSpeed(impact.xy,.109,uVelocity);
    float angle=dot(v,v)>1.e-10?atan(v.y,v.x):TAU*draw.z;
    impact.z+=.125*floor(8.*fract(angle/TAU+.0625));
    result=impact;
}
`,
"temporal": String.raw`#ifdef PHONE
// Reconstruct on a stable, finer grid. The ray origin is jittered so the
// current sample and its history must agree on the same camera ray.
void main(){
    vec2 stepUV=1./vec2(textureSize(uColor,0));
    vec2 at=uv-stepUV*uJitter;
    // Undo the row spacing only when reading new rays. History, velocity
    // and depth stay in screen coordinates, even when the toolbar moves.
    float y=uv.y*uBands.x;
    float outside=min(y,uBands.y)+max(0.,y-uBands.x+uBands.y);
    at.y=(y-outside*uBands.z/max(1.,uBands.y)-uJitter.y)*stepUV.y;
    vec4 cur=textureLod(uColor,at,0.);
    // The four diagonal taps cover adjacent rays with bilinear weights.
    // Only filter the volume. Grains and the glass are composited later.
    // Keep the filter's width in screen space at smaller ray budgets.
    float tapRadius=clamp(.265+.482*sqrt(uBands.x/(395000.*stepUV.x)),.535,.747);
    vec2 off=stepUV*tapRadius;
    vec4 a=textureLod(uColor,at+off,0.);
    vec4 b=textureLod(uColor,at+vec2(-off.x,off.y),0.);
    vec4 c=textureLod(uColor,at-off,0.);
    vec4 d=textureLod(uColor,at+vec2(off.x,-off.y),0.);
    vec4 mean=.25*(a+b+c+d);
    float variance=max(.0,.25*(a.x*a.x+b.x*b.x+c.x*c.x+d.x*d.x)-mean.x*mean.x);
    float dev=sqrt(variance);
    float fine=smoothstep(.09,.49,(dev+abs(cur.r-mean.r))/(.075+mean.x));
    vec3 current=mix(cur.rgb,mean.rgb,.805+.082*fine);
    float z=max(.38*frontScale,mix(cur.w,mean.w,.28));
    if(uDt<=0.||uFrame<1.5){
        result=mix(vec4(current,z),textureLod(uPrev,uv,0.),uOptions.x);
        return;
    }
    vec4 air=airAt(uv,z);
    vec3 movement=carrier(uv,z,air);
    float dt=uDt*z/max(.25*frontScale,z-movement.z*uDt);
    vec2 before=uv-movement.xy*dt/vec2(uAspect,1.);
    vec4 last=textureLod(uPrev,before,0.);
    float change=smoothstep(.065,.44,abs(last.w+movement.z*uDt-z)/z);
    vec3 radius=(1.58*dev+.41*abs(cur.r-mean.r))*vec3(1.,.61,.42)+vec3(.009,.004,.002);
    vec3 history=clamp(last.rgb,current-radius,current+radius);
    float keep=.843-.186*sat(.84*air.w+length(air.xyz))-.29*change;
    vec2 inside=min(before,1.-before)*vec2(uAspect,1.);
    float prev=smoothstep(.001,.024,min(inside.x,inside.y));
    result=vec4(mix(current,history,min(uOptions.x,keep)*prev),mix(z,last.w+movement.z*uDt,.42*prev));
}
#else
// Use the extinction-weighted depth to reproject wind motion. Limit history
// to the local range when high speed flow reveals new material.
void main() {
    vec4 cur=texture(uColor,uv);
    float z=max(.35*frontScale,cur.w);
    if(uDt<=0. || uFrame<1.5) {
        result=mix(cur,texture(uPrev,uv),uOptions.x);
        return;
    }
    vec4 air=airAt(uv,z);
    vec3 movement=carrier(uv,z,air);
    float dt=uDt*z/max(.25*frontScale,z-movement.z*uDt);
    vec2 delta=movement.xy*dt/vec2(uAspect,1.);
    vec4 last=texture(uPrev,uv-delta);
    vec2 e=1./uSize;
    vec3 m=vec3(0.),m2=vec3(0.);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
        vec3 c=textureLod(uColor,uv+vec2(x,y)*e,0.).xyz;
        m+=c; m2+=c*c;
    }
    m*=1./9.;
    vec3 sigma=sqrt(max(vec3(0.),m2*(1./9.)-m*m));
    vec3 r=1.76*sigma+vec3(.004,.0018,.0008);
    vec3 prior=clamp(last.rgb,m-r,m+r);
    float high=sat(air.w*1.16+length(air.xyz)*1.7);
    float mismatch=smoothstep(.08,.65,abs(last.w+movement.z*uDt-z)/z);
    float keep=mix(.857,.44,high)-mismatch*.18;
    float residual=smoothstep(.042,.26,sigma.r/(.039+m.r));
    vec3 color=mix(cur.rgb,m,.32+.10*high+.461*residual);
    vec2 inside=min(uv-delta,1.-uv+delta)*vec2(uAspect,1.);
    float prev=smoothstep(.001,.024,min(inside.x,inside.y));
    result=vec4(mix(color,prior,min(keep,uOptions.x)*prev),mix(cur.w,last.w+movement.z*uDt,.45*prev));
}

#endif
`,
"transport": String.raw`// Backtrace the material map along the same trajectory as the grains.
// Store offsets in world space. A change in depth also changes the position
// of the ray in XY, which is significant for wind coming toward the eye.
void main() {
    vec3 c=location();
    vec4 flow=texelFetch(uFlow,ivec2(gl_FragCoord.xy),0);
    vec3 back=backtrace(c,flow);
    vec4 old=airSample(uWarp,back);
    float root=.30+1.50*c.z;
    float vz=flow.z*3.*root/.55;
    vec3 local=vec3(toWorld(flow.xy)*(root*root/focal())+frame(c.xy)*vz,vz);
    local+=uVelocity*(.47*flow.w);
    float travel=length((back.xy-c.xy)*domain().xy)/min(1.,uAspect);
    vec3 moved=old.xyz*exp(-uDt*5.73-5.67*travel)+uDt*local;
    // Clamp projected deflection, allowing a parcel to move along
    // the viewing ray without consuming the whole lateral allowance.
    float limit=.061*min(uAspect,1.)*max(.18,root*root)/focal();
    vec2 across=moved.xy-frame(c.xy)*moved.z;
    moved*=min(1.,limit/(length(across)+1.e-5));
    float energy=mix(flow.w,old.w,exp(-uDt*19.));
    result=vec4(moved,energy)*falloff(c)*smoothstep(.002,.049,energy);
}
`,
"triangle": String.raw`#version 300 es
precision highp float;
out vec2 uv;
void main() {
    uv=vec2(float((gl_VertexID<<1)&2), float(gl_VertexID&2));
    gl_Position=vec4(uv*2.0-1.0,0.0,1.0);
}
`,
"turnPane": String.raw`// Rotate old marks with the physical glass when the device turns.
void main(){
    float c=uOptions.x,s=uOptions.y;
    if(uOptions.w>.5){
        vec4 mark=texelFetch(uPrev,ivec2(gl_FragCoord.xy),0);
        vec2 p=mark.xy-.5;
        mark.xy=.5+c*p+s*perp(p);
        mark.z=floor(mark.z)+fract(mark.z+uOptions.z);
        result=mark;
    }else{
        vec2 p=uv-.5;
        result=textureLod(uPrev,.5+c*p-s*perp(p),0.);
    }
}
`,
"veil": String.raw`// Integrate the loose sand between the eye and the heavier dust front.
// Nearby and distant deposits are carried separately so that they can
// cross, alternately scattering light and obscuring the farther current.
#ifdef PHONE
const int taps=3;
#else
const int taps=5;
#endif
vec2 sheet(float depth, float spanZ, bool front) {
    vec2 v=fromVeil(uv);
    vec4 flow=airAt(v,depth);
    vec3 speed=carrier(v,depth,flow);
    vec2 velocity=speed.xy;
    vec2 material=vec2(0.);
    // Keep the depth lattice continuous as a bank crosses the lens.
    vec3 q=materialAt(v,depth);
    vec4 a=grainsAt(q),b=gritAt(q,a);
    // Each depth sample moves toward the eye with the material. It fades
    // to zero weight at both ends, so wrapping the interval stays continuous.
    float stride=spanZ/float(taps);
    float phase=fract(uTravel.z/stride+.337*a.b+.193*a.a)-.5;
    float weight=0.;
    for(int j=0;j<taps;j++){
        float offset=(float(j)+.5+phase)/float(taps)-.5;
        float z=depth+spanZ*offset;
        float w=1.-smoothstep(.18,.5,abs(offset));
        weight+=w;
        vec3 here=materialAt(v,z);
        vec4 grains=grainsAt(here);
        vec3 p=here+.102*vec3(grains.ga,grains.b);
        p.y+=.102*p.x+.052*p.z+.053*grains.r-.049*grains.a;
        vec4 bank=volumeNoise(p*vec3(.809,2.26,.886)+vec3(.641,.886,.137));
        vec3 r=here+.083*vec3(bank.ba,grains.a)+.065*vec3(grains.ba,grains.g);
        r.y+=.066*r.x+.024*r.z+.055*bank.a;
        vec4 edge=volumeNoise(r*vec3(2.27,6.42,2.56));
        float band=.311+.67*grains.r+.42*grains.b+1.13*bank.r+.56*bank.g;
        float ridge=band+.66*edge.r+.35*edge.g;
        material+=w*vec2(smoothstep(-.008,.835,ridge),sat(.37+bank.b+1.3*edge.r+.62*grains.g));
    }
    material/=weight;
    vec3 fine=q*5.86+.286*vec3(a.ba,a.g)+.16*vec3(b.ba,b.r);
    vec4 c=volumeNoise(fine);
    vec2 along=velocity*inversesqrt(dot(velocity,velocity)+.008);
    vec4 streak=volumeNoise(fine-.077*vec3(along,0.));
    float grit=sat(.34+1.4*b.r+.54*a.b+.91*c.r+.46*streak.r+.42*c.g);
    // Smaller strings of moving grains catch light along the rolled edge.
    vec3 thread=q+.057*vec3(a.gb,a.r)+.018*vec3(b.ba,b.r);
    thread.y+=.065*thread.x+.052*thread.z;
    vec4 stringer=volumeNoise(thread*vec3(2.48,9.15,2.63)+.62);
    float band=smoothstep(-.31,.42,.73*a.r+.43*a.b+1.53*stringer.r+.75*stringer.g+.16*grit);
    float mass=material.x*(.66+.36*band+.25*grit+.49*flow.w);
    float strands=(.14+.86*grit)*(.71*material.y+.38*band);
    strands*=.23+1.11*material.x+.72*flow.w;
    vec4 medium=textureLod(uPowder,uv,0.);
    vec2 packet=front?medium.rb:medium.ga;
    float powder=1.-exp(-dot(packet,vec2(1.62,1.36)));
    mass+=.15*powder+.132*flow.w;
    strands+=powder*(.21+.31*flow.w)+.19*flow.w;
    // As we run through a bank, material breaking away from its surface
    // enters the faster near currents. Sample the bank a short distance
    // upstream in the same 3D coordinates the particles travel in.
    vec3 point=vec3(frame(v),1.)*depth-uVelocity*(front?.164:.082);
    float wall=atPoint(uMap,point/frontScale).r;
    float skim=smoothstep(-.164,.107,wall+.034*b.r);
    float gritLoad=skim*skim*(.84+.32*uSquall.y)*(.29+.54*band+.33*grit);
    mass+=gritLoad*(front?.41:.355);
    strands+=gritLoad*(.207+.42*grit+.13*powder);
    // Transport the accumulated grains through this interval. The dust
    // changes faster when air passes through the interval head-on.
    // Follow the previous position at its previous depth. The incoming
    // material was farther from the eye and closer to the center.
    float dt=uDt*depth/max(.065,depth-speed.z*uDt);
    vec2 departure=uv-velocity*dt/veilSpan();
    vec2 extent=velocity*min(.009,uDt*.26)/veilSpan();
    vec4 trail=.62*textureLod(uVeil,departure,0.)
               +.19*textureLod(uVeil,departure-extent,0.)
               +.19*textureLod(uVeil,departure+extent,0.);
    vec2 old=front?trail.rb:trail.ga;
    vec2 inbound=mix(1.-departure,departure,greaterThan(velocity,vec2(0.)));
    inbound*=veilSpan();
    float keep=smoothstep(.001,.024,min(inbound.x,inbound.y))*(1.-uOptions.y);
    vec2 rate=vec2(6.76,5.21)+abs(uVelocity.z)*vec2(4.54,3.87);
    return mix(vec2(mass,strands),old,keep*exp(-uDt*rate));
}
void main(){
    vec2 nearAir=sheet(airDepth.x,.273,true);
    vec2 farAir=sheet(airDepth.y,.313,false);
    result=vec4(nearAir.x,farAir.x,nearAir.y,farAir.y);
}
`,
"volume": String.raw`// A camera frustum volume is stored in an atlas of z slices. Square-root
// spacing keeps more velocity samples in the fast moving air close to us.
// Extend the air simulation beyond the view. A wake convects off the
// screen before the edge conditions can damp its velocity and displacement.
const vec3 padding=vec3(1.166,1.166,1.);
vec3 domain() { return vec3(uAspect,1.,.55); }
vec3 toGrid(vec3 c) { return (c-.5)/padding+.5; }
vec3 fromGrid(vec3 c) { return (c-.5)*padding+.5; }
vec3 simCount() { return vec3(uSim.xy,uSim.z*uSim.w); }
float sliceAt(float z) { return (sqrt(max(0.,z))-.30)/1.5; }
vec2 sliceTile(float j) { return vec2(mod(j,uSim.z),floor(j/uSim.z)); }
vec4 airSample(sampler2D tex,vec3 c) {
    vec2 xy=clamp(toGrid(c).xy,.5/uSim.xy,1.-.5/uSim.xy);
    float n=uSim.z*uSim.w;
    float z=clamp(c.z*n-.5,0.,n-1.0001);
    float a=floor(z);
    return mix(textureLod(tex,(sliceTile(a)+xy)/uSim.zw,0.),
               textureLod(tex,(sliceTile(a+1.)+xy)/uSim.zw,0.),z-a);
}
// A single velocity drives the depth slices, dust filaments, particles and
// reprojection. XY is in picture heights per second and Z in world units.
vec3 carrier(vec2 v,float z,vec4 flow) {
    vec3 material=vec3(frame(v),1.)*z-uTravel;
    vec3 wind=uVelocity*(1.+.47*flow.w)+rollField(material,true);
    return vec3(projectedSpeed(v,z,wind)+flow.xy,
                wind.z+flow.z*3.*sqrt(max(.09,z))/.55);
}
vec4 airAt(vec2 v,float z) {
    return uStir>0.?airSample(uFlow,vec3(v,sliceAt(z))):vec4(0.);
}
// Divide by the derivative of world depth with respect to slice position.
vec3 backtrace(vec3 c,vec4 flow) {
    float root=.30+1.50*c.z;
    vec3 speed=carrier(c.xy,root*root,flow);
    return c-uDt*speed/vec3(domain().xy,3.*root);
}
vec4 displace(vec3 p,vec2 v) {
    if(uStir<=0.)return vec4(p,0.);
    float edge=max(abs(v.x-.5),abs(v.y-.5));
#ifdef PHONE
    if(edge>=.583)return vec4(p,0.);
#endif
    vec4 w=airSample(uWarp,vec3(v,sliceAt(p.z)));
    w*=1.-smoothstep(.533,.583,edge);
    return vec4(p-w.xyz,w.w);
}
`
});

/** Self-contained WebGL2 volumetric sandstorm. No remote assets or libraries. */
class Sandstorm {
  constructor(canvas, mobile = false) {
    this.mobile=mobile;
    this.compact=false;
    this.inset=0;
    this.lens=[1,0,0,1];
    this.canvas=canvas;
    const g=this.gl=canvas.getContext("webgl2",{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:"high-performance",preserveDrawingBuffer:false});
    this.fullPrecision=!!g?.getExtension("EXT_color_buffer_float");
    if(!g||(!this.fullPrecision&&!g.getExtension("EXT_color_buffer_half_float")))
      throw new Error("Sandstorm needs WebGL 2 with floating-point color buffers. Enable hardware acceleration and reload.");
    this.limit=g.getParameter(g.MAX_TEXTURE_SIZE);
    g.disable(g.DEPTH_TEST);g.disable(g.BLEND);g.disable(g.DITHER);
    this.programs={};this.textures={};
    this.time=0;this.frame=0;this.mode=0;this.wind=1;this.glow=1;this.strength=1;this.grain=1;
    this.squall=[0, 0, 0, 0];
    // Occupied slots, chip limit, time since the last strike (-1 for
    // clear glass) and sequence number for the next run.
    this.impact=[0,24,-1,0];
    this.nextHit=0;this.retireGrain=false;
    // Collection starts enabled on an empty pane. Nothing is preloaded.
    this.dirty=true;
    this.soil=[0,0];
    this.exposure=0;this.snapshot=false;this.orientation=0;
    // Travel through the storm along the ray at the middle of the view.
    // Steering tilts this relative velocity, preserving existing particles.
    this.target=[0,0];this.aim=this.target.slice();
    this.track=[0,0,0];
    this.drift=[0,0];this.ride=[0,0];this.lean=0;
    this.head=[1,0,0,0];this.turn=[0,0,0];
    this.buffet=1;
    this.travel=[0,0,0];this.velocity=[0,0,-.326];this.traced=0;
    this.jitter=[0,0];this.options=[0,0,0,0];this.mouse=[-1,-1,-1,-1];this.motion=[0,0,0,0];
    this.grid=[128,96,12,8];this.dt=0;
    this.shader("atlas");
    this.shader("density",["field","dust","volume"]);this.shader("light",["field","dust"]);
    this.shader("temporal",["volume"]);this.shader("finish",["field","sky"]);
    this.shader("veil",["field","volume","sand"]);
    this.shader("integrate",["volume","sand"]);
    this.shader("packet",["volume","sand"],"","packet","deposit");
    this.shader("speck",["volume","sand","field"],"","speck","grain");
    this.shader("residue",["field","volume"]);
    this.shader("imprint",["field","volume","sand"],"","imprint","collision");
    this.shader("turnPane");
    this.shader("strike");
    this.shader("chip",[],"","chip","chipQuad");
    this.stir=0;
    for(const k of ["advect","differential","pressure","project","transport"])this.shader(k,["volume","solver"]);

    // Queue the complete set before querying link status. Browsers can
    // compile the independent shaders concurrently while we build the tile.
    if(mobile)this.prepareMarch(0);
    for(const tag of Object.keys(this.programs))this.link(tag);
    this.noise();
  }
  prepareMarch(quality) {
    const steps=this.mobile?39:[36,52,77,146][quality],ds=this.mobile?1.03:[1.68,1.21,.818,.465][quality];
    this.marchTag="march"+quality;
    if(!this.programs[this.marchTag])this.shader("march",["sky","field","dust","volume"],"#define STEPS "+steps+"\n#define STEP_SCALE "+ds.toFixed(3),this.marchTag);
    if(this.textures.cloud)this.link(this.marchTag);
  }
  shader(name,includes=[],defines="",tag=name,vertex=null) {
    const g=this.gl;
    const compile=(kind,src)=>{
      const h=g.createShader(kind);
      g.shaderSource(h,src);g.compileShader(h);
      return h;
    };
    const program=g.createProgram();
    // The shared lens helpers and the material code need the same defines.
    const common=this.mobile ? GLSL.shared.replace("#version 300 es","#version 300 es\n#define PHONE 1") : GLSL.shared;
    const source=[common,defines,...includes.map(k=>GLSL[k]),GLSL[name]].join("\n");
    const vertexSource=vertex?[common.replace("in vec2 uv;","").replace("layout(location=0) out vec4 result;",""),defines,...includes.map(k=>GLSL[k]),GLSL[vertex]].join("\n"):GLSL.triangle;
    const vs=vertex?compile(g.VERTEX_SHADER,vertexSource):(this.triangle??=compile(g.VERTEX_SHADER,vertexSource));
    const fs=compile(g.FRAGMENT_SHADER,vertex?GLSL[name]:source);
    g.attachShader(program,vs); g.attachShader(program,fs);
    g.linkProgram(program);
    this.programs[tag]={program,vs,fs};
  }
  link(tag) {
    const g=this.gl, entry=this.programs[tag];
    if(entry.values)return;
    const {program,vs,fs}=entry;
    if(!g.getProgramParameter(program,g.LINK_STATUS)){
      throw new Error(tag+" "+[g.getShaderInfoLog(vs),g.getShaderInfoLog(fs),g.getProgramInfoLog(program)].join(" "));
    }
    if(vs!==this.triangle)g.deleteShader(vs);
    g.deleteShader(fs);
    g.useProgram(program);
    // Sampler units never change between frames. Only the textures bound
    // to those units can change as the simulation exchanges buffers.
    const samplers=[],values=[];
    const count=g.getProgramParameter(program,g.ACTIVE_UNIFORMS);
    const setter={[g.FLOAT]:"uniform1f",[g.FLOAT_VEC2]:"uniform2fv",[g.FLOAT_VEC3]:"uniform3fv",[g.FLOAT_VEC4]:"uniform4fv"};
    for(let i=0;i<count;i++){
      const {name:key,type}=g.getActiveUniform(program,i);
      const loc=g.getUniformLocation(program,key);
      const v=key[1].toLowerCase()+key.slice(2);
      if(type===g.SAMPLER_2D||type===g.SAMPLER_3D){
        g.uniform1i(loc,samplers.length);
        samplers.push(v);
      } else values.push([v,loc,setter[type]]);
    }
    this.programs[tag]={program,samplers,values};
  }
  alloc(key,w,h,format,wrap,data) {
    const g=this.gl;
    let old=this.textures[key];
    if(old){g.deleteTexture(old.tex);if(old.fb)g.deleteFramebuffer(old.fb);}
    const tex=g.createTexture(), target=g.TEXTURE_2D;
    g.bindTexture(target,tex);
    g.texStorage2D(target,1,format||g.RGBA16F,w,h);
    const filter=format===g.RGBA32F?g.NEAREST:g.LINEAR;
    g.texParameteri(target,g.TEXTURE_MIN_FILTER,filter);
    g.texParameteri(target,g.TEXTURE_MAG_FILTER,filter);
    g.texParameteri(target,g.TEXTURE_WRAP_S,wrap||g.CLAMP_TO_EDGE);
    g.texParameteri(target,g.TEXTURE_WRAP_T,wrap||g.CLAMP_TO_EDGE);
    if(data)g.texSubImage2D(target,0,0,0,w,h,g.RGBA,g.UNSIGNED_BYTE,data);
    const fb=g.createFramebuffer();
    g.bindFramebuffer(g.FRAMEBUFFER,fb);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,target,tex,0);
    if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw new Error("Could not allocate "+key);
    return this.textures[key]={tex,w,h,fb,target};
  }
  draw(tag,out,bindings={},overrides={}) {
    const g=this.gl,{program,values,samplers}=this.programs[tag], textures=this.textures;
    const dst=out?textures[out]:{w:this.canvas.width,h:this.canvas.height,fb:null};
    this.size=[dst.w,dst.h];
    g.bindFramebuffer(g.FRAMEBUFFER,dst.fb);
    g.viewport(0,0,dst.w,dst.h);
    g.useProgram(program);
    for(let i=0;i<samplers.length;i++){
      const key=samplers[i],src=textures[bindings[key]||key];
      if(!src)throw new Error("Missing in "+tag+": "+key);
      g.activeTexture(g.TEXTURE0+i);
      g.bindTexture(src.target,src.tex);
    }
    for(const [key,loc,fn] of values){
      const v=overrides[key]??this[key];
      if(v===undefined)throw new Error("Missing uniform "+key);
      g[fn](loc,v);
    }
    if(tag==="residue"){
      // Deposit plus the surviving part of the previous coat. A fresh puff
      // loses contrast much faster than the minerals caught on the glass.
      g.enable(g.BLEND);
      g.blendColor(0,0,0,Math.exp(-8.6*overrides.dt));
      g.blendFuncSeparate(g.ONE,g.ONE_MINUS_SRC_ALPHA,g.ZERO,g.CONSTANT_ALPHA);
      g.drawArrays(g.TRIANGLES,0,3);
      g.disable(g.BLEND);
    }else if(tag==="speck"||tag==="packet"||tag==="chip"||tag==="imprint"){
      if(tag==="speck"||tag==="packet"){
        g.clearColor(0,0,0,0);
        g.clear(g.COLOR_BUFFER_BIT);
      }
      g.enable(g.BLEND);
      g.blendFunc(g.ONE,tag==="packet"||tag==="imprint"?g.ONE:g.ONE_MINUS_SRC_ALPHA);
      const instances=tag==="chip"?this.impact[0]:tag==="imprint"&&overrides.options[0]?1:this.count;
      g.drawArraysInstanced(g.TRIANGLE_STRIP,0,4,instances);
      g.disable(g.BLEND);
    }else g.drawArrays(g.TRIANGLES,0,3);
  }
  noise() {
    const g=this.gl;
    let s=2676321;
    const rnd=()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return s&255;};
    const data=new Uint8Array(256*256*4);
    for(let i=0;i<data.length;i++)data[i]=rnd();
    // The same blue-noise tile for every visit. Rank it once in build.py.
    const ranks=atob("cteHaT/JD6VPd5hK2pCz8MlN/DvIIDFaBN8t0W8IR5K5BNtFJdgHOZ8PjLqbx9ySrSjPXqE9iWLbNKfNh9oh/jyxHfaYKeA60RjyuAl4MFmED7NniqXU92yyifqhW+l1H1WA9WSyV/ttyuJnMVUfR+wQjS569cwomhJ8PxdPro3hV8wMULR5Yp+JNlui+L0bntct5AtPfkKeEVY+IsAyqvzJN6IQh80bfypMEvGIpnfDVeS6TRiuce/EVvaYyWIMdyigbOmMBfYi3W7IJUZt4kNvkFrC8hq6LOPDepbchg1jliDA4TBHpLztmK9v1Af4MphtANWHWAhDiiWsdC/vvUD5hcEy0kC3UKkMhOiUzgSr8xmvPZdt6pNmHu0Aak/SPeB3TmuS8WUDPlvNJ0C4ZRywQfufM8HntGjkANdJFZDZAV1HGaNfgM0z/lYZN16AL1TReSfYClI21LBDpvgguIsUqvQJuSTUjd56DoPpUpPfx34lYN11IpQ1y16HtmqjJsuv63bcJvARcZCz2qG6+smaEOtetIjIeBSLYMYymm/uXSvNQqF7UByxL/TCnBN2OwlVzo4LpVL4EKJB/RziUnOLL5oIvI1LnME/A2xJJw1rP4KjRvwjpfJM2iZ/UuAOSMCQfWLmNb3+bKJHYTLWrPWG56tH8zrRgm7BJZp8N8AR22dS/zlo1hvtX+G+fOuMsOIrygd2OmEDvJzpCM+JrTbbCvgeyAWYXBLWkAO3bE0pnBZuILllF7JG5VrRB+qqQPIYx4KiDbJ1LqcflzTFVRZMuGjlns7ggixoQbVlHPx2nk6nO45u20PGKuV6+xnbv2Q+xeF9me0ujguncUiOXZ55skQi3ln2Q86FTfwKZdmd+Y4iUocYSK/1kRbvnTBYvSZn2LVT7Besim9NpDqSfAeo/ostVArEW9P2M77xKdAANI/ocLcxgJoG52vKiawkOHQL7KstwnANV9N3T8x+5wKK8RF4JbuAM/MKvB3GWu5I01kTr9Y3qXUZflOXEmq1/GDWC1SU0hXDVao1FEXxfshcvETVYvib4zmjJbAMP5fWSMc3mvxDZcxWl+pp3S6dH4c1c+6RavtEnroh5IbZTYK/Jqn4G0ls7yV92JS2WQDgoS95lQM+fh2/h/1s37peLKmAYb8DkOMUqStBiAStb8vrpL8BSyDMCOY2zV88ox04mXM8hb3loT6zYfYcc9Q7jBr2xyDhuVPRYQZKM4Qc9XAU7SLeVrAohvl217RT+T4VUSZe24G5mlKIaqoF9HHK5gju0VsueQGOzgtJviym7VBur0xnhKUq8pWv6MilUZPPuE6edzzLcEy7DmAhyXiUuoPSlTv0LnHvJ9ZIfbcVVq9oS6IOs9dj/jGGoOhjhRDBmAfcNP0NcUQaeCdoDtc5Bogz0xH3lQjaMZDrnzMP5GIL/20XpVwPw6IT7JQ00oopxB5x9ohNGL5W3m48GdBWNPApicBUzIzqutpPnPd6rF79abKCK2PqoFjPQG31qEfGNK1KwNSL3jN7W8EgZfpBnOGMzTck6qd3IqwSyJH1rH/VXaB2HastVwGIM8MbRd8nxh/oV6bDRRt4rgGJUdEjgJzZJnwHQK9P+Yw94KkLdlgDRapemMY+kNBO+HlKKGwJQ7YQ6kXfl9Bpq+VZkLZsmkuPAj3YD4a8/yfivxeSZOwBU47kZfN1GbsCnnJMxeu4gP0V5XoGaxTmLpsDuZjdx473N65iCXc8+yJ8DfE1CO29eM2Zc/U0aEyYYH0y3rg/cfOzOaQkldVp5CzPFI8nOdFvMLNI1Pq4YYHDVus6FlBlI3TOhvHEF7dLoMp01IVBGFvwIkqvj9MJyj7wqFQUos0cYA/PUbYxSKtWgPdjqBOYUMGOHqFTJqo/4hxmgv6nvuSbGU0qo1qL3TdgI1Gq250ytW3dEynoo3Qe0AV1/YQ2kr186YsG/4UP6rwfQuNn8wzbY+w4e5bzCXWwz54udwA+Wtq7j0DpbBOp+ZS/EGb/gAmiWcR+Xja6iFyTu0Qj40/5JkJfx3LYmTZuo4W+JH2tLYUFus8VXMaUKEgL1Uzyja8QcP0C0CjDfwdE7X0qSsbZPPOVQ/sV20f1NNlrxqkEbq/ZoBo9WyHOUgrWTefFPVv7o21D5ok03mHoirFfySN84zBdrXmZUeawcTLOs5QdVYonALuocJEKrSCgDVR805U3C4L0u6fuirH5NJMCbJvRGE7aKXSuURu5czzuEps4wE6eyiFG9jViIdifWQHsbrrmeNVkI9BQ4ntk5or3Ox5h78RqUSZ9AkF1FmG1SvIfebSTDsL4As2b+xWkK4HbaPcLdeeItxLSi8BJGeODQaMRN51N8DueGsI4tUorvprltUojk+I4yGTcwp7fgCisVd468VyESZFqNoBY1G26Rx6Lsz8VVtlspwR2/JVquyn1zGqxDo915mCD/QDScBlYgQ93qtMRpfqQLFcgP8eWzwqNInC8MKcg7toKsUP2CKHkWdOW8jGfJkzhKas6DdZOiVol+ccsuQeuLlWkjfKx2zDL/jtYhmlJDrjsjfxpOnv3YsmdEuTSY7ZHlsohjWHEfi8Ebr5hgfm/kV/HU+10nwbhl0V/WdZH75fMFTteCUaiZ5IF6MMa15w2cgiwGei7LaVC7lR7QAeDK1923jTrGkH/rknaF7AKdDjwFYawJMU/vG4U56YXiG8gZ+x6qcmH7CRQs3IprXznYsyF1VpuFFHhBIUqt5TqxaH9DZ1Us3GfzYIikDnrR9capW3QNVz9gyGq0Dll+zDD3US8HuIvbRe/5DaZ9D5VILFNJkSb2rGQcrzYYvoba00W0kW/hAXWUQ5jwuNynVy3ik/iBJPZEWbmTo0DmbdMkgWlhliWS/aqWoPKGF/SkfoM4KbzAYBC/x46mRGmOdGufzZo5iz1O5bqNqdUAccie/IutEF0qEWcwSv2d9UkfO1cNP4Rz7gBjj4Mat+FA78zeY5qvjTOJF2j0E5/3VmNJ/S2khqtZH+7I3fxHYn8NtQLmV/4xBfvfAlfrj9Z5hSrx3jWQWYrctfC/KUntkOdYMg8E1eVZ7ToCGz0McIB5XIQV9x5TMwT312P0EizY6NEcMwchSpTuTHezoUPvZ1GayoNsZuD855PIX03VvJx3A/rpNT3Gd9Je8iTFrFvmUi+pjDIAfuYNKtDBqAv4AyC7LBT4KRp449wQpkl8XQwz/SN5VIj3RI66mK1l9MUrSyBVSVFfqEMjDglV+lGIfszYe+CRqEnW+1yyfpmwHhQwhYxkQI8yw6rGv1Rs2PhkwJZtj11xV25p4oF4x5rjk3B/5S2bsUxvvuk3cB/qNWExwiWGelxuoYKkxxShhLxKprZavzAePRKX8GCBss7HU6/gRij9wV+RibRdku/PNsGaT4W4gTqXXMYTWsENWURU6N01lXCNeFL2cAv5bI/qNNcQIgeR58tkuol3Geietam/TjgaCyP7cpn/hec9Hyo7pfPelmqQZkr17KG7py84i7zH0GraQynGm09onbOJI9uBe6tzlu3CWuwQZsv9RKKXg10xErYrDgRllWyLGAMMlMcsSjYihvyoV8PO9EdS4tqt5HlJv+Te++wW/cCYkn/HLl7MhDqfd/HGHTUWb1G7Cu0kCSdFldwtN07fcTfjNW9iGDoOLxRfD7D95VVevwG2kYQYoPNOlYr0Ycil+B+wpxO3qRvkiM9V4j6AJEfqWvJP+lh+YHL6CqEAutOHqxqQ/IAmW8My+CJIXO5LMWpOZ95xq1PAbnfmAlLyTirEjFgzCQ/+k/XoO4ytUjIfeUKm1XTA69BDpNLwaRrmjf7E4Esykn+qGQTr0nnAGbfG1zPKPk03KBmGnPzuGnrVdeK8wiUZ8UAu2MNl2bmJV8113gfhzZzvWPwG1/4F9CEWcGl4HO1II8v8dJcpo1EmHHwiwpqjhV990WmLoETkihwtER547AbinUrsdwWg6L4k0qy9sOe5SnRp3rXLUa1Cd1AZBA6hVjfQ24LM8Uf98EUQrJSvetMzDG801riQLL6Csorp1Qx1ELxy0x4PNJQB78pZg9FXBiPTgY6spV86GiSJfWcxe4HzbiX+4Xcd1gwntV14jikI16UDIUdoMp1UKBl6Q6B+JlapRqR/LgtrHPbiOSkfu/KZv2C41Yey1Myrs2HUylspBt7KKNlPgm0g+oDLJUQgde0cNxP/WcAMdsfiUrWux9vCuc3aAZYjOwhQFgWzDkFrC2fFMRv8wed/xxwANm2QItd5lESu+2W0kVorlvC+GY+AvQorDqX67d9xfIwml88zrB72pvE4RNpx5m4/W2Uvktx3UaqMou3Q33DSO56Ff7RrjjHiUgdYSj/Gst+QiGx5Z1XwnvPGYdYQhJrrBZ57JEtTLsiRXqnTPUEeC1QH+2DzSCQYucjZt4RlmImrJdQLARx9Gmr3sJ4p40155/TUHcciUEOY98pqPiVvlLjxgBX/hdhifcz1ySPPK/UndpgCz32vAPJT6HML+i21DZnwH/ZnCbTB38yUAXVVBVrCIwxxuml8pJKxm8FOtwpjEWmvYPcqdACtGWAut9eDX9AtoyoWnQ1hvkYeVuHB1SE5BHwVrc/mFz4oOm7b/CVv/ys3F4JbDC9FYHos2WDDfNpIDltDz9yVJYZ6VMVc/CpGvoq5RGa4K5tPbLwRKb6HbJHMIwN7R3KRBCLJEKuLV08Hkm4gNJRrf82VB7Polix05DoyaHuJ73zQsswoMQqUchpes5SwCBLC9mMFMApaZbQdajIZHytLnK3Y96BFs145IOeF+woiQJkndiORPoue0AGYCVLktWDEKl2kfZFhuGUAUafM4Rl6aDELVLjf9o9AF35FuNLh+/YlzjDUPWRAahS9GxCot7Geye6CHa2E+DBnPm1dwljM1vkH2YGsBhkNe+u4Bb7yTl+Wv50nw5YueuGKps5vF4TTh/8CqRnPdkqywyPwV0ZO/BL4mDrO5RqIlOCMuGj9rbOmUnB3FrQm7h/I2F2kwazIZgCsznLji+mSsNw1gOlyX+xXI0u57VXc7c52i37cpOrDoegJMhO763ZDMtYHUJ7Ai7/ijh9J/oUVNi/QKtR72TYSepoIfd5C90cV436cyrnO9N2xhGAHPmWXXqtBbpUzG031VepB4g1dEmVr2/bklOucg6k501yxTePDPQq0HIvwBiC0qJOvWOW9KovRheOZJsE8Eeb3apED+4hT4HpLxv1uRJ+/WbPGrnmI/4NwiTs1F67HciRBKhk46FdhBed4oupMloS5TzVLHUPzuG18cUbVrUjYDNryoKmxeGaQtWPWZpG3R49n/Ffizp+XKY+hBM18khoK/DSgSdKtOnERAhPbvG+lXYbjLJHvoRaBk0wquRxiP6+AeYoZD0QayKoeQPncLSRxHpME6vG2CvvZ5/Dd5yE3rRbQxj/cwM3Zn//th3YBUi1/l0E7Wg1oQ==");
    for(let y=0;y<256;y++)for(let x=0;x<256;x++)
      data[(y*256+x)*4+1]=ranks.charCodeAt((y%64)*64+x%64);
    this.alloc("noise",256,256,g.RGBA8,g.REPEAT,data);
    const N=128;
    const atlas=this.alloc("tiles",16*N,8*N,g.RGBA8);
    this.draw("atlas","tiles",{},{grid:[N,16,8,1]});
    const tex=g.createTexture(),target=g.TEXTURE_3D;
    g.bindTexture(target,tex);
    g.texStorage3D(target,1,g.RGBA8,N,N,N);
    for(const axis of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T,g.TEXTURE_WRAP_R])g.texParameteri(target,axis,g.REPEAT);
    g.texParameteri(target,g.TEXTURE_MIN_FILTER,g.LINEAR);
    g.texParameteri(target,g.TEXTURE_MAG_FILTER,g.LINEAR);
    for(let z=0;z<N;z++)g.copyTexSubImage3D(target,0,0,0,z,(z%16)*N,(z>>4)*N,N,N);
    g.deleteFramebuffer(atlas.fb);g.deleteTexture(atlas.tex);delete this.textures.tiles;
    this.textures.cloud={tex,target};

  }
  // A point on the unit disk is a heading on the forward hemisphere.
  // Integrate the path. A change of direction must never rotate old texture
  // coordinates or relocate particles that are already airborne.
  setDirection(x,y,instant=false) {
    const k=Math.max(1,Math.hypot(x,y));
    this.target=[x/k,y/k];
    if(instant)this.aim=this.target.slice();
  }
  // A continuous gust field, with independent channels for each axis.
  // The derivative of the cubic is continuous through cell boundaries.
  gustAt(x,channel) {
    const i=Math.floor(x),u=x-i;
    const sample=j=>{
      let a=(j+channel*213347)|0;
      a=Math.imul(a^(a>>>16),0x7feb352d);
      a=Math.imul(a^(a>>>15),0x846ca68b);
      return ((a^(a>>>16))|0)/2147483648;
    };
    const a=sample(i-1),b=sample(i),c=sample(i+1),d=sample(i+2);
    return b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*b-3*c+d-a)));
  }
  // Move the eye inside the volume. Nearby particles see a much larger
  // parallax shift than the distant front. Banking follows with inertia.
  fly(dt,forward,load) {
    if(dt<=0)return;
    // Start near the center of a bend with low lateral acceleration.
    const t=this.time+879.89, n=(rate,ch)=>this.gustAt(rate*t+.287*ch,ch);
    const gust=.63+.77*load;
    const sail=n(.62,1),rise=n(.76,2);
    const shove=n(1.61,3),heave=n(1.91,4);
    const fine=n(4.16,5),lift=n(4.72,6);
    const width=Math.min(1,.61+.31*this.aspect);
    const force=this.buffet*forward*forward;
    const dx=width*force*(.154*sail+gust*(.061*shove+.015*fine));
    const dy=force*(.097*rise+gust*(.053*heave+.014*lift));
    const target=[dx,dy];
    let smooth=1-Math.exp(-dt*9);
    // A sudden steering change must not snap the eye back to the axis.
    const changeSpeed=smooth*Math.hypot(dx-this.ride[0],dy-this.ride[1])/dt;
    smooth/=Math.pow(1+(changeSpeed/.327)**4,.25);
    for(let i=0;i<2;i++){
      const delta=(target[i]-this.ride[i])*smooth;
      this.ride[i]+=delta;
      this.velocity[i]+=delta/dt;
    }
    const damp=1-Math.exp(-dt*5.73);
    const bank=force*(.045*shove+.026*sail+.011*gust*fine);
    const change=(bank-this.lean)*damp;
    this.lean+=change;
    const yaw=.027*force*(.78*sail+.54*shove+.16*fine);
    const pitch=.022*force*(.74*rise+.52*heave+.19*lift);
    const ax=(yaw-this.head[2])*damp,ay=(pitch-this.head[3])*damp;
    this.head=[Math.cos(this.lean),Math.sin(this.lean),this.head[2]+ax,this.head[3]+ay];
    this.turn=[ax/dt,ay/dt,change/dt];
  }
  updateWind(dt) {
    if(!this.time){
      this.travel=[0,0,0];this.track=[0,0,0];this.traced=0;
      this.drift=[0,0];this.ride=[0,0];this.lean=0;
      this.head=[1,0,0,0];this.turn=[0,0,0];
    }
    const blend=1-Math.exp(-Math.min(.1,dt/Math.max(.001,this.wind))*7.8);
    const a=this.aim;
    for(let i=0;i<2;i++){
      a[i]+=blend*(this.target[i]-a[i]);
      if(Math.abs(this.target[i]-a[i])<.0005)a[i]=this.target[i];
    }
    const r=Math.min(1,Math.hypot(...a)),angle=r*Math.PI*.5;
    // Pressure pulses overlap on different time scales. A fast leading edge
    // picks up dust, followed by a slower, denser wake that shades the sun.
    const t=this.time, s=Math.sin;
    const front=x=>.52*s(1.11*x-.78)+.29*s(2.38*x-1.64)+.18*s(4.19*x+.26)+.23*s(.453*x+1.7);
    const pulse=x=>Math.max(0, Math.min(1, .334+.76*front(x)));
    const gust=pulse(t), load=.76*pulse(t-.39)+.24*pulse(t-1.37);
    const intensity=Math.log2(Math.max(.2,this.wind));
    // A narrow front strikes before the heavy dust arrives. The same
    // impulse moves the banks, loose grains and spray along the glass.
    const strike=gust*gust*gust;
    const g=.923+.651*gust+.176*strike+.047*s(6.65*t)+.027*s(13.71*t);
    this.squall=[gust,load,intensity,1+.246*intensity];
    const speed=.356*Math.sin(angle)*g/Math.max(1e-8,r);
    // A steady forward component carries us through lulls between gusts.
    // The asymmetric portrait framing needs its principal ray offset in XY.
    const forward=Math.cos(angle);
    const z=-forward*(.615*g+.226*forward*forward+.084*this.buffet*this.gustAt(1.916*t,7));
    this.velocity=[a[0]*speed+this.lens[1]*z,a[1]*speed+this.lens[2]*z,z];
    const elapsed=this.time-this.traced;
    this.traced=this.time;
    this.fly(elapsed,forward,load);
    for(let i=0;i<3;i++)this.travel[i]+=this.velocity[i]*elapsed;
    // Local cross-track drift for the bank silhouettes. Keep the material's
    // path continuous through long crosswinds and portrait lens changes.
    const fall=.74+1.63*forward*forward;
    const gain=1-Math.exp(-elapsed*fall);
    for(let i=0;i<2;i++){
      this.drift[i]+=gain*(a[i]*speed/fall-this.drift[i]);
      this.track[i]=this.drift[i]+this.ride[i];
    }
    const cross=Math.max(0,Math.min(1,(r-.31)/.53));
    this.track[2]+=(1-Math.exp(-elapsed*2.64))*(cross*cross*(3-2*cross)-this.track[2]);
  }
  resetAir() {
    const g=this.gl;
    this.stir=0;
    const ny=[72,112,144,160][this.quality];
    const [tx,ty]=[[4,4],[6,4],[6,5],[8,5]][this.quality];
    const nx=Math.min(Math.floor(this.limit/tx),ny*4,Math.max(48,Math.round(ny*this.aspect)));
    this.sim=[nx,ny,tx,ty];
    for(const k of ["flow","next","warp","moved","aux","pressure","temp"]){
      this.alloc(k,nx*tx,ny*ty,(k==="pressure"||k==="temp")?g.R16F:g.RGBA16F);
    }
  }
  advanceAir(dt,input) {
    this.mouse=input?.segment||[-1,-1,-1,-1];
    this.motion=input?.force||[0,0,0,0];
    this.stir=this.motion[2]>0?1.4:Math.max(0,this.stir-dt);
    if(!this.stir||dt<=0)return;
    this.draw("advect","next");
    this.draw("differential","aux",{flow:"next"});
    const passes=this.quality===0?5:8;
    for(let k=0;k<passes;k++){
      this.draw("pressure","temp");
      this.swap("pressure","temp");
    }
    this.draw("project","flow",{flow:"next"});
    this.draw("transport","moved");
    this.swap("warp","moved");
  }
  resize(w,h,scale=1,quality=1) {
    w=Math.max(1,Math.round(w));h=Math.max(1,Math.round(h));
    if(!Number.isInteger(quality)||quality<0||quality>3)throw new RangeError("Detail must be 0, 1, 2 or 3.");
    if(!Number.isFinite(w+h)||Math.max(w,h)>this.limit)throw new RangeError("Invalid drawing size.");
    if(this.limit<4640&&quality===3)quality=2;
    if(this.limit<3616&&quality===2)quality=1;
    this.canvas.width=w;this.canvas.height=h;this.view=[w,h];this.aspect=w/h;
    this.frame=0;this.quality=quality;
    const k=Math.min(1,Math.max(0,(this.aspect-.44)/1.06));
    const shift=1-k*k*(3-2*k);
    // The camera aperture and the physical span of the storm are
    // independent. A wider phone view reveals more of each bank.
    const reference=1.28*Math.min(1.24,Math.max(.79,.74+.15*this.aspect))-(this.mobile ? .143*shift : 0);
    const zoom=this.mobile ? .85-.24*shift : 1;
    this.lens=[reference*zoom,(this.mobile ? .137 : .206)*shift,.039*shift,reference];
    if(this.mobile){
      // Pack the finest voxels where the camera sees the leading folds.
      // The two outer ranges retain long shadows beyond the view.
      const tall=this.aspect<.93;
      this.boxMin=tall?[-1.47,-1.65,-.03]:[-2.16,-1.28,-.03];
      this.boxA=tall?[-.406,-.780,.077]:[-1.16,-.63,.092];
      this.boxB=tall?[.892,.88,1.52]:[1.13,.72,1.74];
      this.boxMax=tall?[2.16,1.88,3.95]:[2.16,1.52,4.35];
    }else{
      this.boxMin=[-1.76,-1.16,-.12];
      this.boxA=[-.985,-.694,.062];
      this.boxB=[1.304,.822,2.57];
      this.boxMax=[2.16,1.52,3.72];
    }
    // Extend the outer tiles to the actual far corners, including the
    // shear of the light-aligned atlas. Keep the high-resolution core.
    // Account for both sides of the bank angle at the far corners.
    const sx=(.5*this.aspect+.045)/this.lens[0]+.032;
    const sy=(.5+.045*this.aspect)/this.lens[0]+.026;
    const left=this.lens[1]-sx,right=this.lens[1]+sx;
    this.boxMin[0]=Math.min(this.boxMin[0],3.08*left-.057);
    this.boxMin[1]=Math.min(this.boxMin[1],3.08*(this.lens[2]-sy)-.053);
    this.boxMin[2]=Math.min(this.boxMin[2],3.08*(1-.81*right)-.092);
    this.boxMax[0]=Math.max(this.boxMax[0],3.08*right+.125);
    this.boxMax[1]=Math.max(this.boxMax[1],3.08*(this.lens[2]+sy)+.104);
    this.boxMax[2]=Math.max(this.boxMax[2],3.08*(1-.81*left)+.104);
    const a=[.126,.135,.031], b=[.805,.865,.782];
    this.slope=a.map((x,i)=>(b[i]-x)/(this.boxB[i]-this.boxA[i]));
    this.lower=a.map((x,i)=>x/(this.boxA[i]-this.boxMin[i])-this.slope[i]);
    this.upper=b.map((x,i)=>(1-x)/(this.boxMax[i]-this.boxB[i])-this.slope[i]);
    this.resetAir();
    const g=this.gl;
    this.prepareMarch(quality);
    this.allocateField();

    this.count=Math.max(256,Math.round([39000,76000,108000,152000][quality]*Math.min(1.35,this.aspect/1.78)));
    if(this.mobile)this.count=Math.max(12600,Math.min(30500,Math.round(26800*this.aspect)));
    for(const k of ["grains","newGrains"])this.alloc(k,256,Math.ceil(this.count/256),this.fullPrecision?g.RGBA32F:g.RGBA16F);
    this.alloc("specks",w,h);
    const veilAspect=(this.aspect+.154)/1.096;
    const powderHeight=Math.min(h,[157,232,295,360][quality]);
    this.alloc("powder",Math.max(1,Math.round(powderHeight*veilAspect)),powderHeight);
    const veilHeight=Math.min(h,this.mobile?Math.min(518,Math.round(Math.sqrt(168000/this.aspect))):[360,524,768,1080][quality]);
    for(const k of ["veil","newVeil"])this.alloc(k,Math.max(1,Math.round(veilHeight*veilAspect)),veilHeight);
    this.scaleVolume(scale);
  }
  allocateField() {
    if(this.mobile){
      const tall=this.aspect<.93;
      this.grid=this.compact?(tall?[80,84,12,8]:[100,70,12,8]):(tall?[96,100,16,7]:[120,88,16,7]);
    }
    if(!this.mobile)this.grid=[[112,80,12,8],[160,112,12,10],[224,152,16,11],[288,184,16,14]][this.compact?0:this.quality];
    const [x,y,cols,rows]=this.grid;
    for(const k of ["map","shadow"])this.alloc(k,(x+2)*cols,(y+2)*rows);
  }
  // A sustained slowdown can come from lighting and fill rate, too. Changing
  // these two buffers leaves the fluid, grain trajectories and history intact.
  setCompact(enabled,w,h) {
    if(enabled===this.compact)return;
    this.compact=enabled;
    this.allocateField();
    if(w===this.canvas.width&&h===this.canvas.height)return;
    this.canvas.width=w;this.canvas.height=h;this.view=[w,h];
    this.alloc("specks",w,h);
  }
  scaleVolume(scale) {
    const [w,h]=this.view;
    if(!Number.isFinite(scale)||scale<=0||Math.round(scale*Math.max(w,h))>this.limit)
      throw new RangeError("Invalid volume scale.");
    if(this.mobile){
      const ratio=Math.min(1,Math.sqrt(680000/(w*h)));
      const x=Math.max(1,Math.round(w*ratio)),y=Math.max(1,Math.round(h*ratio));
      const old=this.textures.prev;
      if(!this.frame||!old||old.w!==x||old.h!==y){
        this.samples=0;
        this.alloc("history",x,y);this.alloc("prev",x,y);
      }
      // Store fewer rows beyond the viewport. Integer offsets preserve
      // both the viewing rays and the noise phase in the visible image.
      const width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
      const band=Math.floor(height*this.inset), trim=Math.floor(.71*band);
      this.bands=[height,band,trim,trim/Math.max(1,band-trim)];
      const rows=height-2*trim, color=this.textures.color;
      if(!color||width!==color.w||rows!==color.h)this.alloc("color",width,rows);
    }else{
      // Sample the last frame at its original resolution. Replace its
      // storage only after temporal reprojection has read it once.
      const x=Math.max(1,Math.round(w*scale)),y=Math.max(1,Math.round(h*scale));
      this.alloc("color",x,y);
      this.alloc("history",x,y);
      if(!this.frame||!this.textures.prev) {
        this.samples=0;
        this.alloc("prev",x,y);
      }
    }
  }
  swap(a,b){
    const t=this.textures;
    [t[a],t[b]]=[t[b],t[a]];
  }
  render(dt=0,still=false,input) {
    if(!this.view)throw new Error("Call resize before rendering.");
    if(!Number.isFinite(dt)||dt<0)throw new RangeError("Expected a nonnegative time step in seconds.");
    const fn=this.frame++;
    if(this.dirty)this.prepareDirt();
    const substeps=Math.min(4,Math.max(1,Math.ceil(dt/.045)));
    const tick=dt/substeps;
    if(!still||!fn){
      // Move the particles and advect the wake in small steps, even at 3x.
      // Subdivide the input stroke too, so its impulse is only applied once.
      for(let j=0;j<substeps;j++) {
        this.time+=tick;
        this.dt=tick;
        this.updateWind(tick);
        let part=input;
        if(input && substeps>1){
          const [x,y,x1,y1]=input.segment;
          const dx=(x1-x)/substeps,dy=(y1-y)/substeps;
          part={segment:[x+dx*j,y+dy*j,x+dx*(j+1),y+dy*(j+1)],force:input.force};
        }
        this.advanceAir(tick,part);
        if(tick>0||!fn){
          this.draw("integrate","newGrains",{before:"moved",contact:this.retireGrain?"contact":"noise"},
            {options:[0,fn||j?0:1,this.retireGrain?1:0,0]});
          this.retireGrain=false;
          this.swap("grains","newGrains");
          // A fast frame can span several integration steps. Save each
          // crossing before its pair of grain positions is overwritten.
          if(this.dirty&&j+1<substeps&&(fn||j))this.imprint(tick);
        }
      }
      // The leading folds supply loose sand to the two nearby currents.
      this.draw("density","map");
      if(dt>0||!fn) {
        this.draw("packet","powder",{lastGrains:"newGrains"});
        this.dt=dt;
        this.draw("veil","newVeil",{},{options:[0,fn?0:1,0,0]});
        this.swap("veil","newVeil");
      }
      this.draw("light","shadow");
    }
    this.dt=dt;
    this.jitter=fn?[(fn*.754877666)%1-.5,(fn*.569840296)%1-.5]:[0,0];
    this.draw(this.marchTag,"color");
    this.samples=still?this.samples+1:Math.min(8,this.samples+1);
    this.options=[Math.min(still?1:.86,1-1/this.samples),0,0,0];
    const {color,history}=this.textures;
    if(!this.mobile&&(color.w!==history.w||color.h!==history.h))this.alloc("history",color.w,color.h);
    this.draw("temporal","history");
    this.draw("speck","specks",{color:"history",lastGrains:"newGrains"},{dt:tick});
    this.swap("history","prev");
    if(this.dirty && !still && dt>0){
      this.exposure+=dt;
      // Build up adhesion during the first few seconds of travel. The
      // existing film never brightens or thickens without new contacts.
      this.soil[0]=Math.min(1,this.soil[0]+dt/2.6);
      if(fn||substeps>1)this.imprint(tick);
    }
    if(this.impact[2]>=0){
      const seconds=dt/Math.max(.001,this.wind);
      this.impact[2]=Math.min(1,this.impact[2]+seconds);
      // Strong gusts make impacts more likely, but even at 3x speed leave
      // several seconds of quiet travel between individual bits of grit.
      this.nextHit-=seconds*(.8+.46*this.squall[0])*Math.pow(this.wind,.26);
    }
    this.present();
  }
  setDirt(on,instant=false) {
    if(this.dirty===on)return;
    this.dirty=on;
    // When paused, expose the current dust column once. Further still
    // frames and repaints must leave the film completely unchanged.
    this.snapshot=on&&instant;
    this.exposure=this.snapshot ? 1.7 : 0;
    if(on){
      this.soil=[instant?1:0,this.soil[1]+1];
    }else{
      this.soil[0]=0;
      const map=this.textures.residue;
      if(map){
        this.gl.deleteFramebuffer(map.fb);
        this.gl.deleteTexture(map.tex);
        delete this.textures.residue;
      }
    }
  }
  get plate() {
    return this.dirty ? .109 : 0;
  }
  orientPane(angle) {
    const current=Math.round(angle/90);
    const turn=(current-this.orientation+8)%4;
    this.orientation=current;
    if(!turn)return false;
    if(this.textures.residue)this.prepareDirt(turn);
    // The record carries the original grain ID and incidence direction.
    // Turn its origin and direction together with the corresponding print.
    if(this.impact[0]&&this.textures.glass){
      const g=this.gl,glass=this.textures.glass;
      const temp=this.alloc("turned",glass.w,glass.h);
      this.turnMap("glass",turn,true);
      g.bindTexture(g.TEXTURE_2D,glass.tex);
      g.copyTexSubImage2D(g.TEXTURE_2D,0,0,0,0,0,glass.w,glass.h);
      this.saveGlass();
      g.deleteTexture(temp.tex);g.deleteFramebuffer(temp.fb);
      delete this.textures.turned;
    }
    return true;
  }
  turnMap(key,turn,marks) {
    const cs=[[1,0],[0,1],[-1,0],[0,-1]][turn];
    this.draw("turnPane","turned",{prev:key},{options:[...cs,turn/4,marks?1:0]});
  }
  prepareDirt(turn=0) {
    // Resizing the cloud buffer never changes the physical pane.
    const old=this.textures.residue;
    if(!turn&&old?.aspect===this.aspect)return;
    const g=this.gl,[w,h]=this.view;
    const scale=Math.min(1,Math.sqrt((this.mobile?1030000:1800000)/(w*h)));
    const next=this.alloc("turned",Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    if(old){
      this.turnMap("residue",turn,false);
      g.deleteTexture(old.tex);g.deleteFramebuffer(old.fb);
    }else{
      g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);
    }
    next.aspect=this.aspect;
    this.textures.residue=next;
    delete this.textures.turned;
  }
  imprint(dt,chip=false,snapshot=false) {
    this.draw("imprint","residue",{lastGrains:"newGrains",contact:chip?"contact":"noise"},
      {dt,options:[chip?1:0,snapshot?1:0,0,0]});
  }
  setGlass(on,instant=false) {
    if(on===(this.impact[2]>=0))return;
    this.retireGrain=false;
    if(on){
      this.impact=[0,this.impact[1],instant?1:0,this.impact[3]+1];
      this.nextHit=0;
    }else{
      this.impact[0]=0;
      this.impact[2]=-1;
      for(const key of ["glass","contact"]){
        const old=this.textures[key];
        if(old){
          this.gl.deleteTexture(old.tex);
          this.gl.deleteFramebuffer(old.fb);
          delete this.textures[key];
        }
      }
    }
  }
  allocateGlass(saved) {
    const g=this.gl;
    // One record per real contact. No full-size image to store or filter.
    this.alloc("contact",1,1);
    const glass=this.alloc("glass",this.impact[1],1);
    this.impact[0]=saved ? saved.length/4 : 0;
    if(saved){
      g.texSubImage2D(g.TEXTURE_2D,0,0,0,this.impact[0],1,g.RGBA,g.FLOAT,saved);
      glass.saved=saved;
    }
  }
  saveGlass() {
    // Mobile browsers can reclaim the context in the background. Copy at
    // most 384 bytes per strike, without waiting on the GPU in the draw loop.
    if(!this.fullPrecision)return;
    const glass=this.textures.glass,n=this.impact[0];
    this.readRow(glass.fb,0,new Float32Array(4*n),saved=>{
      if(this.textures.glass===glass&&n===this.impact[0])glass.saved=saved;
    });
  }
  // Read a single scanline asynchronously. The GPU can finish the frame
  // before the browser collects the pixels for a tint or a chip snapshot.
  readRow(framebuffer,y,pixels,ready) {
    const g=this.gl;
    const buffer=g.createBuffer();
    if(!buffer)return;
    const type=pixels instanceof Float32Array ? g.FLOAT : g.UNSIGNED_BYTE;
    g.bindFramebuffer(g.FRAMEBUFFER,framebuffer);
    g.bindBuffer(g.PIXEL_PACK_BUFFER,buffer);
    g.bufferData(g.PIXEL_PACK_BUFFER,pixels.byteLength,g.STREAM_READ);
    g.readPixels(0,y,pixels.length/4,1,g.RGBA,type,0);
    g.bindBuffer(g.PIXEL_PACK_BUFFER,null);
    const fence=g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(!fence){g.deleteBuffer(buffer);return;}
    const collect=()=>{
      if(g.isContextLost()||!g.isSync(fence))return;
      const status=g.clientWaitSync(fence,0,0);
      if(status===g.TIMEOUT_EXPIRED){requestAnimationFrame(collect);return;}
      if(status!==g.WAIT_FAILED){
        g.bindBuffer(g.PIXEL_PACK_BUFFER,buffer);
        g.getBufferSubData(g.PIXEL_PACK_BUFFER,0,pixels);
        g.bindBuffer(g.PIXEL_PACK_BUFFER,null);
      }
      g.deleteSync(fence);
      g.deleteBuffer(buffer);
      if(status!==g.WAIT_FAILED)ready(pixels);
    };
    requestAnimationFrame(collect);
  }
  strike() {
    const g=this.gl;
    if(!this.textures.glass)this.allocateGlass();
    if(this.impact[0]>=this.textures.glass.w)return;
    this.draw("strike","contact",{lastGrains:"newGrains"});
    g.bindTexture(g.TEXTURE_2D,this.textures.glass.tex);
    g.copyTexSubImage2D(g.TEXTURE_2D,0,this.impact[0],0,0,0,1,1);
    if(this.impact[0]>0)this.impact[2]=0;
    if(this.dirty)this.imprint(0,true);
    this.retireGrain=true;
    this.impact[0]++;
    this.saveGlass();
    const n=this.impact[0];
    const gap=Math.sin(n*19.753+this.impact[3]*31.327)*7643.47;
    this.nextHit=n===this.textures.glass.w ? Infinity :
      3.75+3.52*(gap-Math.floor(gap))+Math.min(n,16)*.21;
  }
  present() {
    if(this.dirty){
      this.prepareDirt();
      if(this.snapshot){
        this.imprint(0,false,true);
        this.snapshot=false;
      }
      if(this.exposure>=.036){
        this.draw("residue","residue",{color:"prev"},{dt:this.exposure});
        this.exposure=0;
      }
    }
    if(this.impact[2]>=0&&(this.nextHit<=0||!this.textures.glass))this.strike();
    this.draw("finish",null,{color:"prev",residue:this.dirty?"residue":"noise"});
    if(this.impact[2]>=0)this.draw("chip",null,{color:"prev"});
  }
  dispose() {
    const g=this.gl;
    g.bindFramebuffer(g.FRAMEBUFFER,null);
    g.useProgram(null);
    for(const {fb,tex} of Object.values(this.textures)){
      if(fb)g.deleteFramebuffer(fb);
      g.deleteTexture(tex);
    }
    for(const {program} of Object.values(this.programs))g.deleteProgram(program);
    g.deleteShader(this.triangle);
    this.textures={};this.programs={};this.view=null;
  }
}


const canvas = document.getElementById("storm");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const coarse = matchMedia("(pointer: coarse)");
const mobile = coarse.matches || navigator.maxTouchPoints > 1 && matchMedia("(any-pointer: coarse)").matches;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
let storm, restoreView;
let running = !reduce.matches;
let raf = 0, lastFrame = 0, pausedSteps = 0, resizeTimer, cursorTimer;
const autoQ = mobile ? 0 : 1;
let area = 0, measured = 0, elapsed = 0;
let pointer = null, inputAge = Infinity, locked = false;
let stable = 0, busy = 0;
let layout = "";

// Three steps per octave. Smooth the actual air speed, never the clock
// or the pointer coordinates. Repeated taps in opposite directions cancel.
let speedLevel = 0, speedTarget = 1, lastRepeat = -Infinity;
const fingers = new Map();
let speedDrag = null, savedHeading, firstContact;

function speedTo(level) {
  speedLevel = clamp(level, -6, 3 * Math.log2(3));
  speedTarget = 2 ** (speedLevel / 3);
}
function speedKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
  const plus = e.key === "+" || e.key === "=" || e.code === "NumpadAdd";
  const minus = ["-", "–", "−", "_"].includes(e.key) || e.code === "NumpadSubtract";
  const reset = e.key === "0" || e.code === "Numpad0";
  if (!plus && !minus && !reset) return false;
  e.preventDefault();
  const now = performance.now();
  if (!e.repeat || now - lastRepeat >= 112) {
    speedTo(reset ? 0 : speedLevel + (plus ? 1 : -1));
    lastRepeat = now;
  }
  return true;
}

function releaseInput() {
  pointer = null;
  speedDrag = null;
  fingers.clear();
}

function toggleGlass() {
  if (!storm) return;
  storm.setGlass(storm.impact[2] < 0, !running || reduce.matches);
  if (!running && storm.frame) storm.present();
}

function toggleDirt() {
  if (!storm) return;
  storm.setDirt(!storm.dirty, !running);
  if (!running && storm.frame) storm.present();
}

function midpointY() {
  let y = 0;
  for (const finger of fingers.values()) y += finger.y;
  return y / fingers.size;
}
function touchStart(e) {
  if (e.isPrimary) {
    releaseInput();
    savedHeading = storm.target.slice();
    firstContact = e.timeStamp;
  }
  fingers.set(e.pointerId, {x0:e.clientX, y0:e.clientY, x:e.clientX, y:e.clientY, moved:false});
  if (fingers.size === 2 && !speedDrag) {
    const quick = e.timeStamp - firstContact < 200;
    if (savedHeading && quick) storm.setDirection(...savedHeading);
    pointer = null;
    speedDrag = {y:midpointY(), axis:0, level:speedLevel, wipe:false,
      tap:quick && ![...fingers.values()].some(f => f.moved)};
    for (const f of fingers.values()) f.x0 = f.x;
  } else if (speedDrag) {
    speedDrag.tap = speedDrag.wipe = false;
    speedDrag.axis = -1;
  }
  return !!speedDrag;
}
function touchMove(e) {
  const finger = fingers.get(e.pointerId);
  if (finger) {
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (Math.hypot(e.clientX - finger.x0, e.clientY - finger.y0) > 9) finger.moved = true;
  }
  if (!speedDrag) return false;
  if (finger?.moved) speedDrag.tap = false;
  if (fingers.size === 2 && !speedDrag.tap) {
    // Lock the axis after the first deliberate movement. A horizontal
    // wipe needs two fingers travelling together, never a pinch.
    const [a,b] = fingers.values();
    const ax = a.x - a.x0, bx = b.x - b.x0;
    const dx = (ax + bx) * .5;
    const dy = speedDrag.y - midpointY();
    if (!speedDrag.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
      speedDrag.axis = Math.abs(dx) > 1.28 * Math.abs(dy) ? 1 : 2;
    }
    if (speedDrag.axis === 1) {
      const threshold = clamp(innerWidth * .116, 40, 77);
      if (ax * bx > 0 && Math.min(Math.abs(ax), Math.abs(bx)) > .65 * threshold &&
          Math.abs(dx) >= threshold && Math.abs(dx) > 1.25 * Math.abs(dy)) {
        speedDrag.wipe = true;
      }
    } else if (speedDrag.axis === 2) {
      const span = clamp(innerHeight * .26, 88, 208);
      speedTo(speedDrag.level + 3 * Math.sign(dy) * Math.max(0, Math.abs(dy) - 6) / span);
    }
  }
  return true;
}
function touchEnd(e) {
  const adjusting = !!speedDrag;
  if (adjusting) touchMove(e);
  fingers.delete(e.pointerId);
  if (!fingers.size) {
    if (speedDrag?.wipe) toggleDirt();
    else if (speedDrag?.tap && e.timeStamp - firstContact < 305) toggleGlass();
    speedDrag = null;
  }
  return adjusting;
}

function steer(x, y) {
  if (Math.abs(y) < .086 * Math.abs(x)) y = 0;
  if (Math.abs(x) < .086 * Math.abs(y)) x = 0;
  const radius = Math.hypot(x, y);
  const gain = radius < .113 ? 0 : clamp((radius - .113) / .887, 0, 1) / radius;
  storm.setDirection(x * gain, y * gain);
}

// A short stroke, hold, or small circle stirs the sand in place.
// A longer directional drag also steers the wind unless locked.
function record(e, down = false, up = false) {
  if (!running || !storm || !e.isPrimary) return;
  if (pointer?.pressed && pointer.id !== e.pointerId) return;
  const rect = canvas.getBoundingClientRect();
  const x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
  const y = clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1);
  if (!pointer || pointer.id !== e.pointerId || down || (!pointer.pressed && inputAge > 1.7)) {
    pointer = {id:e.pointerId, x, y, oldX:x, oldY:y, startX:x, startY:y,
      path:0, started:e.timeStamp, steering:false, pressed:false, dirty:false};
  }
  if (!locked && pointer.pressed) {
    const short = Math.min(rect.width, rect.height);
    const length = (dx, dy) => Math.hypot(dx * rect.width, dy * rect.height) / short;
    pointer.path += length(x - pointer.x, y - pointer.y);
    const distance = length(x - pointer.startX, y - pointer.startY);
    if (distance > .235 && distance > pointer.path * .83) pointer.steering = true;
    const tap = up && pointer.path < .036 && e.timeStamp - pointer.started < 330;
    const center = length(x - .5, y - .5) < .065;
    // Steering uses the visible edges. Stirring uses the entire canvas,
    // including any pixels extending under the browser bars.
    const tx = e.clientX / innerWidth, ty = e.clientY / innerHeight;
    const edge = Math.min(tx, 1 - tx, ty, 1 - ty) < .091;
    if (pointer.steering || (tap && (center || edge))) {
      if (center) storm.setDirection(0, 0);
      else steer((x - .5) * rect.width / (.414 * short), (y - .5) * rect.height / (.414 * short));
    }
  }
  pointer.x = x;
  pointer.y = y;
  pointer.dirty = true;
  if (down) pointer.pressed = true;
  if (up) {
    pointer.released = pointer.pressed;
    pointer.pressed = false;
  }
  inputAge = 0;
}

function sample(dt) {
  if (!pointer) return;
  const p = pointer;
  inputAge += dt;
  const down = p.pressed || p.released;
  const drive = down || p.dirty ? 1 : Math.exp(-inputAge * 21);
  if (drive < .007) {
    pointer = null;
    return;
  }
  const vx = (p.x - p.oldX) * storm.aspect / Math.max(.006, dt);
  const vy = (p.y - p.oldY) / Math.max(.006, dt);
  const segment = [p.oldX, p.oldY, p.x, p.y];
  const force = [vx, vy, drive, down ? 1 : 0];
  p.oldX = p.x;
  p.oldY = p.y;
  p.dirty = false;
  if (p.released) pointer = null;
  return {segment, force};
}

function outputSize(compact) {
  const px = canvas.clientWidth, py = canvas.clientHeight;
  const maxPixels = mobile ? 1500000 : (compact ? 1820000 : 3460000);
  const scale = Math.min(clamp(devicePixelRatio || 1, 1, 2),
    Math.sqrt(maxPixels / Math.max(1, px * py)),
    Math.min(4096, storm.limit) / Math.max(1, px, py));
  return [Math.max(2, Math.round(px * scale)), Math.max(2, Math.round(py * scale))];
}

// A negative canvas offset alone is clipped at the start of a Safari
// document. Put the tab in the middle of the image so both bars have
// real moving content behind them, without making the scene scrollable.
const phone = mobile && /iPhone|iPod/.test(navigator.userAgent);
const safari = phone && navigator.userAgent.match(/Version\/(\d+)\S* .*Safari\//);
const tab = safari && !navigator.standalone && matchMedia("(display-mode: browser)").matches;
const theme = document.querySelector('meta[name="theme-color"]');
let overlap = 0, extent = 0, tinting = false;
let nextSample = 0, nextTint = 0, edgeColor, edgeTarget;
function centerTab() {
  if (tab && overlap && Math.abs(scrollY - overlap) > .5) scrollTo(0, overlap);
}
function fitPhone() {
  if (!phone) return;
  const h = innerHeight, upright = h > innerWidth;
  const height = (upright ? Math.max : Math.min)(screen.width, screen.height);
  if (!tab) {
    canvas.style.setProperty("--screen", Math.min(h*1.4,height)+"px");
    return;
  }
  // Allow for the toolbar being taller on one side than on the other.
  // Keep the same render size when Safari collapses its controls.
  const extra = Math.min(h*.5, height-h+(upright ? 92 : 34));
  overlap = Math.max(0,Math.ceil(extra/2));
  extent = h+2*overlap;
  const page = document.documentElement;
  page.style.setProperty("--extent", extent+"px");
  page.style.setProperty("--overlap", overlap+"px");
  page.classList.add("safari-tab");
  // Landscape has no clock strip. It can show the image up to the URL bar.
  tinting = upright && Number(safari[1]) <= 18 && !!theme;
  page.classList.toggle("status-tint", tinting);
  if (!tinting) edgeTarget = null;
  centerTab();
  requestAnimationFrame(centerTab);
}
if (tab) {
  history.scrollRestoration = "manual";
  addEventListener("pageshow",centerTab);
  addEventListener("scroll",centerTab,{passive:true});
}

// In iOS 18 and earlier the status bar only accepts a solid tint. Sample
// the actual edge of the finished image. Let Liquid Glass handle its own
// compositing on newer iOS, with no readback or gradient on those devices.
function blendTint() {
  if (!edgeTarget) return;
  const amount = edgeColor && running ? .34 : 1;
  const color = edgeTarget.map((target,i) => {
    if (amount === 1) return Math.round(target);
    return edgeColor[i] + Math.round(clamp((target-edgeColor[i])*amount,-9,9));
  });
  if (edgeColor && color.every((v,i) => Math.abs(v-edgeColor[i]) < 2)) return;
  edgeColor = color;
  const tint = "#"+color.map(c => c.toString(16).padStart(2,"0")).join("");
  theme.content = tint;
  canvas.parentElement.style.setProperty("--skyline",tint);
}
function tintStatus(stamp) {
  if (!tinting || !overlap) return;
  if (running && stamp >= nextTint) {
    nextTint = stamp+31;
    blendTint();
  }
  if (running ? storm.frame<3 || stamp<nextSample : pausedSteps) return;
  nextSample = stamp+96;
  const source = storm, edge = overlap;
  const y = Math.min(canvas.height-1, Math.round((1-edge/extent)*canvas.height));
  source.readRow(null,y,new Uint8Array(canvas.width*4),row => {
    if (!tinting || source!==storm || edge!==overlap || !source.view) return;
    const rgb = [0,0,0];
    for(let i=0; i<row.length; i+=4) {
      rgb[0]+=row[i]; rgb[1]+=row[i+1]; rgb[2]+=row[i+2];
    }
    // Limit bright flashes so Safari needn't switch the clock color
    // back and forth during a burst of sunlight.
    const average = rgb.map(x => 4*x/row.length);
    const scale = Math.min(1,144/(.299*average[0]+.587*average[1]+.114*average[2]+.001));
    edgeTarget = average.map(v => v*scale);
    if (!running || !edgeColor) blendTint();
  });
}

// Only the cloud rays and, under heavier load, the lighting volume
// change on a phone. Keep the canvas, particles and wake at full size.
const budgets = [120000,152000,184000,232000,282000];
class MobileBudget {
  constructor() {
    this.level = 3;
    this.trial = -1;
    this.capped = false;
    this.hold = this.recent = 0;
    this.reset();
  }
  reset() {
    this.steady = this.slow = 0;
    this.seconds = this.frames = this.thirty = this.late = 0;
  }
  sample(dt) {
    if (!(dt > 0 && dt < .4)) return;
    // Bound the effect of a single pause, e.g. a page returning to view.
    this.seconds += Math.min(dt, .085);
    this.frames++;
    if (Math.abs(dt - 1/30) < .0025) this.thirty++;
    if (dt > .022) this.late++;
    const urgent = this.frames >= 7 && this.seconds > .043 * this.frames;
    if (!urgent && this.seconds < .74) return;
    const ms = 1000 * this.seconds / this.frames;
    const fixed = this.thirty >= .86 * this.frames && Math.abs(ms - 1000/30) < 1.65;
    const smooth = ms < 17.8 && this.late <= .045 * this.frames;
    const uneven = ms > 17.9 && this.late > .067 * this.frames;
    this.seconds = this.frames = this.thirty = this.late = 0;
    this.steady = smooth ? this.steady + 1 : 0;
    this.slow = ms > 18.9 || uneven ? this.slow + 1 : 0;
    this.hold = Math.max(0, this.hold - 1);
    this.recent = Math.max(0, this.recent - 1);
    let next = this.level;
    if (fixed) {
      // A browser may itself be limited to 30 Hz. Try less work once.
      // If the cadence is identical, restore the detail and stop probing.
      if (this.trial >= 0) {
        next = this.trial;
        this.trial = -1;
        this.capped = true;
      } else if (!this.capped && this.level > 1) {
        this.trial = Math.min(this.level, 3);
        next = 1;
      } else if (this.capped && !this.hold) {
        next = 3;
      }
    } else {
      this.trial = -1;
      if (this.steady >= 2) this.capped = false;
      if (ms > 20 || this.slow >= 2) {
        next = ms > 37 ? 0 : Math.max(0, this.level - (ms > 25 ? 2 : 1));
      } else if (!this.hold && this.steady >= 4) {
        next = Math.min(this.level + 1, budgets.length - 1);
      }
    }
    if (next === this.level) return;
    // Back off longer if a quality increase immediately cost frames.
    this.hold = next < this.level ? (this.recent && next === this.level - 1 ? 24 : 6) : 4;
    this.recent = next > this.level ? 4 : 0;
    this.level = next;
    this.steady = this.slow = 0;
    return budgets[next];
  }
}
const mobileBudget = mobile ? new MobileBudget() : null;

function sizeScene() {
  if (!storm) return;
  fitPhone();
  const [w, h] = outputSize(storm.compact);
  // The same rays feed the page and Safari's frosted controls. Leave a
  // buffer for the reconstruction filter before thinning the outer rows.
  const inset = tab && extent ? Math.max(0, overlap - 12) / extent : 0;
  const insetChanged = storm.inset !== inset;
  storm.inset = inset;
  const angle = mobile ? (screen.orientation?.angle ?? window.orientation ?? 0) : 0;
  const nextLayout = [w, h, autoQ].join("/");
  if (layout === nextLayout && storm.frame > 0) {
    if (insetChanged) storm.scaleVolume(Math.sqrt(area / (w * h)));
    const turned = storm.orientPane(angle);
    if (!running && (tinting || insetChanged || turned)) drawStill();
    return;
  }
  layout = nextLayout;
  mobileBudget?.reset();
  if (mobile) storm.compact = mobileBudget.level < 2;
  const initial = mobile ? budgets[mobileBudget.level] : (storm.compact ? 382000 : 704000);
  area = Math.min(w * h, initial);
  storm.resize(w, h, Math.sqrt(area / (w * h)), autoQ);
  storm.orientPane(angle);
  lastFrame = elapsed = measured = stable = busy = 0;
  if (!pointer?.pressed) pointer = null;
  if (!running) drawStill();
}

function calibrate(dt) {
  if (mobile) {
    if (storm.frame < 8) return;
    const next = mobileBudget.sample(dt);
    if (next) {
      const [w,h] = storm.view;
      storm.setCompact(mobileBudget.level < 2, w, h);
      area = Math.min(w*h, next);
      storm.scaleVolume(Math.sqrt(area / (w*h)));
    }
    return;
  }
  if (dt <= 0 || dt > .18 || storm.frame < 28) return;
  elapsed += dt;
  measured++;
  if (elapsed < 1.8 || measured < 18) return;
  const ms = 1000 * elapsed / measured;
  let target = area;
  elapsed = measured = 0;
  // Only enter the smaller field if the frame rate falls below a
  // steady 30 fps. The fluid and grain positions stay in the same volume.
  const floor = 416000;
  stable = ms < 18.3 ? stable + 1 : 0;
  // A single mixed window is common when the display changes cadence.
  busy = ms > 21 && ms < 30 ? busy + 1 : 0;
  const slow = ms > 53 || (ms > 39 && area <= floor * 1.04);
  if ((slow && !storm.compact) || (storm.compact && stable >= 5)) {
    const compact = !storm.compact;
    const [w, h] = outputSize(compact);
    storm.setCompact(compact, w, h);
    layout = [w, h, autoQ].join("/");
    stable = 0;
    target = compact ? 382000 : 635000;
  } else if (ms > 37.5) {
    target *= clamp(32 / ms, .7, .82);
  } else if (stable) {
    target *= 1.1;
  } else if (busy >= 2) {
    target *= clamp(17 / ms, .72, .88);
  }
  target = clamp(target, storm.compact ? 252000 : floor, storm.compact ? 524000 : 995000);
  const pixels = canvas.width * canvas.height;
  target = Math.min(pixels, target);
  if (Math.abs(target / area - 1) > .065) {
    area = target;
    storm.scaleVolume(Math.sqrt(area / pixels));
  }
}

function later() {
  if (storm && !raf && !document.hidden) raf = requestAnimationFrame(loop);
}

function loop(stamp) {
  raf = 0;
  if (!storm || document.hidden || storm.gl.isContextLost()) return;
  const gap = lastFrame ? (stamp - lastFrame) * .001 : 0;
  lastFrame = stamp;
  try {
    if (running) {
      const dt = clamp(gap || 1/60, .001, .055);
      // Resize before drawing. A canvas resize clears the drawing buffer.
      calibrate(gap);
      storm.wind += (speedTarget - storm.wind) * (1 - Math.exp(-10 * dt));
      if (Math.abs(storm.wind - speedTarget) < .0005) storm.wind = speedTarget;
      storm.render(dt * storm.wind, false, sample(dt));
      later();
    } else if (pausedSteps > 0) {
      storm.render(0, pausedSteps !== 7);
      if (--pausedSteps) later();
    }
    if (tinting) tintStatus(stamp);
    if (storm.frame >= (mobile ? 3 : 1) && canvas.style.visibility !== "visible") {
      canvas.style.visibility = "visible";
    }
  } catch (error) {
    fallback(error);
  }
}

function drawStill() {
  if (!storm) return;
  storm.samples = 0;
  pausedSteps = 7;
  later();
}

function play(value) {
  running = value;
  lastFrame = 0;
  pointer = null;
  if (running) later();
  else {
    if (storm && storm.impact[2] >= 0) storm.impact[2] = 1;
    drawStill();
  }
}

function fallback(error) {
  cancelAnimationFrame(raf);
  raf = 0;
  canvas.style.visibility = "hidden";
  storm?.dispose();
  storm = null;
  if (error) console.warn("Sorra", error.message);
}

function init() {
  try {
    storm = new Sandstorm(canvas, mobile);
    if (restoreView) {
      Object.assign(storm,restoreView.flight);
      if (storm.dirty && !running && storm.soil[0] > 0) {
        storm.snapshot = true;
        storm.exposure = 1.7;
      }
      if (storm.impact[2] >= 0) {
        storm.impact[2] = 1;
        if (restoreView.chips) storm.allocateGlass(restoreView.chips);
      }
      restoreView = null;
    }
    sizeScene();
    play(running);
  } catch (error) {
    fallback(error);
  }
}

canvas.addEventListener("pointerdown", e => {
  if (!storm || e.button !== 0 || (!e.isPrimary && e.pointerType !== "touch")) return;
  if (!running) play(true);
  try { canvas.setPointerCapture(e.pointerId); } catch { /* A short tap may already have ended. */ }
  if (e.pointerType === "touch" && touchStart(e)) return;
  record(e, true);
});
canvas.addEventListener("pointermove", e => {
  if (e.pointerType === "touch" && touchMove(e)) return;
  if (e.pointerType === "mouse") {
    canvas.style.cursor = "auto";
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => { canvas.style.cursor = "none"; }, 1350);
  }
  if (e.pointerType !== "touch" || pointer?.pressed) record(e);
});
canvas.addEventListener("pointerup", e => {
  if (e.pointerType === "touch" && touchEnd(e)) return;
  record(e, false, true);
});
canvas.addEventListener("pointerleave", () => {
  if (!pointer?.pressed && !pointer?.released) pointer = null;
});
canvas.addEventListener("pointercancel", releaseInput);
window.addEventListener("blur", releaseInput);
function queueResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    try { sizeScene(); } catch (error) { fallback(error); }
  }, 125);
}
window.addEventListener("resize", queueResize);
if (mobile) screen.orientation?.addEventListener("change",queueResize);
window.addEventListener("keydown", e => {
  if (!storm || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || speedKey(e) || e.repeat) return;
  switch (e.code) {
    case "Space": play(!running); break;
    case "KeyL": locked = !locked; break;
    case "KeyC": toggleGlass(); break;
    case "KeyD": toggleDirt(); break;
    case "Home": storm.setDirection(0, 0); break;
    case "ArrowLeft": storm.setDirection(-1, 0); break;
    case "ArrowRight": storm.setDirection(1, 0); break;
    case "ArrowUp": storm.setDirection(0, 1); break;
    case "ArrowDown": storm.setDirection(0, -1); break;
    case "KeyF":
      if (document.fullscreenEnabled) {
        const task = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        task?.catch(() => {});
      }
      break;
    default: return;
  }
  e.preventDefault();
});
document.addEventListener("visibilitychange", () => {
  releaseInput();
  lastFrame = 0;
  if (!document.hidden) (running ? later : drawStill)();
});
reduce.addEventListener("change", e => { if (e.matches) play(false); });
canvas.addEventListener("webglcontextlost", e => {
  e.preventDefault();
  if (storm) {
    // Only retain the motion state and completed chip records. All GPU
    // objects, including the particle and fluid fields, will be rebuilt.
    const flight = {};
    for (const key of ["time","traced","target","aim","drift","ride","lean","head",
                       "travel","velocity","track","wind","squall","impact","nextHit","dirty","soil","orientation"]) {
      flight[key] = storm[key];
    }
    restoreView = {flight, chips:storm.textures.glass?.saved};
  }
  releaseInput();
  cancelAnimationFrame(raf);
  raf = 0;
  canvas.style.visibility = "hidden";
  storm = null;
});
canvas.addEventListener("webglcontextrestored", init);
init();
