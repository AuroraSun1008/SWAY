import * as T from './vendor/three/three.module.min.js';
import { makeLayers, advanceLayers } from './layers.js';
import { columns, makeResonance } from './resonance.js';

// The mirrored palm, not the fingertip or its bank, selects the screen half.
// A small central dead zone avoids flutter when the hand is at rest.
export function updateWavePush(push, anchors, dt) {
  let left = 0,
    right = 0;
  for (const hand of anchors) {
    const x = hand?.palmX;
    if (!Number.isFinite(x)) continue;
    const distance = Math.min(1, Math.max(0, (Math.abs(x - 0.5) - 0.035) / 0.375));
    const pull = distance * distance * (3 - 2 * distance);
    if (x < 0.5) left = Math.max(left, pull);
    else right = Math.max(right, pull);
  }
  const k = 1 - Math.exp(-dt * 15);
  push.x += (left - push.x) * k;
  push.y += (right - push.y) * k;
}

// The top scan line holds the current oscilloscope trace. Older lines form its wake.
export const showUniforms = `
uniform sampler2D samples;
uniform sampler2D displacement;
uniform float waveLink, echoLink;
uniform float fusion, beat, exposure, historyPhase;
uniform vec2 wavePush;
uniform vec2 lift, distanceIn, burst, epicenter, originL, originR;
float traceAt(float x, float age) {
  return texture2D(samples,vec2((.5+127.*clamp(x,0.,1.))/128.,(.5+max(0.,age-historyPhase))/8.)).r*2.-1.;
}
// x is signed distance from the fixed stage center. Stretch by sampling a
// shorter interval of the original signal, leaving the opposite half intact.
float pushAt(float x) { return x<0. ? wavePush.x : wavePush.y; }
float waveCoord(float x) { return x / (1.+1.68*pushAt(x)); }
float waveLine(float x,float age,float t,float energy) {
  float d=abs(x), push=pushAt(x);
  float coord=waveCoord(x);
  float audio=traceAt(.5+.5*coord,age);
  float windowed=smoothstep(0.,.13,d)*(1.-smoothstep(.54,1.,d));
  float crest=sin(20.5*abs(coord)-t*3.7+.175*age);
  float body=.285*audio*(1.+.59*push);
  float swell=push*crest*(.255+.16*energy);
  return windowed*(body+swell+.009*age*sin(3.*t+3.14*d));
}
vec2 unit(float t){ return vec2(cos(t),sin(t)); }
float scopeSpan(float aspectRatio){ return min(.93,2.84/aspectRatio); }
// Screen X is sampled after projection: at a crossing, the trace, particle
// ridge and ring all receive exactly the same signed vertical displacement.
vec2 flexAt(float screenX,float aspectRatio){
  float x=clamp(screenX/scopeSpan(aspectRatio),-1.,1.);
  float u=.5+.5*x*(${columns - 1}./${columns}.);
  return texture2D(displacement,vec2(u,.5)).rg*clamp(.60+aspectRatio*.31,.74,1.);
}
float orbitBend(vec2 flex,float offAxis){
  float farSide=smoothstep(.015,.53,abs(offAxis));
  return mix(flex.x,flex.y,farSide)*(1.-.75*farSide);
}
`;

// One particle system per hand. Parametric surfaces share vertex order so each
// grain can move into the next shape, including the common surface at fusion.
const shape = `
uniform float rightBank, mode, weight, density, presence, harmony;
uniform float links[5];
attribute float rank;
vec3 noteTone(float side){
  vec3 primary=mix(beam,trail,side);
  vec3 accent=mix(spark,mix(trail,beam,side),.67);
  return mix(primary,accent,harmony*.80);
}
vec2 layerShape(vec2 p,float phase){
  // A new line opens out of the core, while notes already held stay in motion.
  float arrival=1.-presence;
  p*=1.-.28*arrival;
  return rotate2(p,arrival*.22*sin(phase+mode)+harmony*.055*sin(tick*.87+mode));
}
// Two pressure fronts ride the same radii and beat phase as the Dub loops.
float echoPhase(float r) { return 4.*PI*((r-.215)/.60-beat*.19); }
// A held note drives its neighbours through its own spatial pattern. The
// per-voice links leave solos, handoffs, open palms and fists unchanged.
vec2 interact(vec2 p,float v) {
  float r=length(p);
  if(rightBank<.5){
    // Echo fronts radiate back through the low-cut ribbon and other voices.
    // Bound the radial displacement so adjacent grains cannot fold over.
    p*=1.+links[1]*.024*sin(echoPhase(r))/(r+.25);
    p.y+=links[2]*.114*sin(4.*p.x+3.6*v-3.*tick);
    if(links[3]>.001){
      float angle=atan(p.y,p.x+.00001);
      p*=1.+links[3]*(.17+.055*low)*cos(5.*angle+.9*sin(tick));
    }
    p.x+=links[4]*.095*sin(floor(26.*p.y)*9.+floor(tick*11.));
  }else{
    // Bass pressure, square roll, radial jets, shutters and reverse spiral.
    p*=1.+links[0]*(.105+.08*low)*sin(14.*sqrt(r)-tick*4.27);
    float angle=atan(p.y,p.x+.00001);
    float spin=tick*(.33+mid*.21);
    p*=1.-links[1]*.14*cos(4.*(angle-spin-.95*r));
    p*=1.+links[2]*.115*cos(8.*(angle+.32*tick)-4.*r+1.48*beat);
    p.y*=1.-links[3]*.43*smoothstep(-.4,.4,sin(PI*4.*beat+floor(p.x/.054)*PI));
    p=rotate2(p,links[4]*.42*sin(4.6*r-4.*spin));
  }
  return p;
}
vec2 projectNote(vec2 p,float v,float depth){
  float scale=(.57+depth*.86)*min(1.,aspect*.92);
  vec2 focus=mix(originL,originR,rightBank);
  p=layerShape(p,tick);
  if(links[0]+links[1]+links[2]+links[3]+links[4]>0.) p=interact(p,v);
  p=p*scale/vec2(aspect,1.)+focus;
  if(rightBank<.5 && (links[0]>.0 || (waveLink>.0 && mode==1.))){
    vec2 flex=flexAt(p.x,aspect);
    if(mode==1.) p.y+=waveLink*flex.x;
    else p.y+=links[0]*orbitBend(flex,(p.y-focus.y)/scale);
  }
  return p;
}
attribute vec4 cell;
varying vec3 tint;
vec2 field(float mode, float u, float v, float w, float s, float sound, float size) {
  float t=tick, a=u*2.*PI, h=2.*v-1.;
  float edge=sin(u*PI);
  float spin=t*(.33+mid*.21);
  float snap=exp(-fract(beat*2.)*5.);
  float f=mode;
  if(f<.5){
    // Both sides keep their span. Only their ripple spacing and height change.
    float d=fract(v+.094*t);
    float k=.19+.91*d*d;
    float x=2.*u-1.;
    float span=1.95*k*(.57+.86*mix(distanceIn.x,distanceIn.y,rightBank))*min(1.,aspect*.92)/aspect;
    float origin=mix(originL.x,originR.x,rightBank);
    float screenX=x*span+origin;
    float power=pushAt(screenX)*smoothstep(.0,.17,abs(screenX));
    float phase=(waveCoord(screenX)-origin)/span;
    float y=.31+.42*x*x+(.097+.16*power)*cos(12.*phase-8.*d+2.*t)+.048*sin(17.*d-t+.9*sound);
    y+=.048*sound+.043*low+power*(.09+.11*low);
    return rotate2(vec2(1.95*k*x,(w<.5?-1.:1.)*y*k),.18*sin(.67*t)+.35*turn);
  }
  if(f>6.5){
    // Two strands become a single, rotating magnetic surface.
    float lon=a+1.8*h+.48*sin(h*5.+t)+s*.21;
    float lat=1.55*h;
    float wave=.038*sin(lon*5.+h*8.+t*2.)+.047*sound;
    float k=.54+wave+.104*low;
    vec3 q=vec3(cos(lat)*unit(lon),sin(lat));
    q.yz=rotate2(q.yz,.8+.47*sin(t*.5));
    q.xz=rotate2(q.xz,t*.65);
    q.xy=rotate2(q.xy,.24*t+s*.1);
    if(w>.83){
      return rotate2(vec2(1.,.24)*unit(a+t*h)*(.77+.20*v+.074*sound+.13*low),s*.37+.31*sin(t*.55));
    }
    return k*q.xy/(1.-.16*q.z);
  }
  if(s<0.){
    if(f<1.5){
      // Low cut: a levitating stack of oscilloscope ridges.
      float x=(u-.5)*2.3;
      float z=fract(v+.14*t);
      float y=.17*sin(5.*x+z*7.+t)+.13*sin(x*9.+t*1.2+z*2.)+.21*sound;
      vec2 ridge=rotate2(vec2(x*(1.+.36*z),.92*(z-.5)+y*edge),-.16);
      // Pull the stack into a waveguide. Its thickness ripples at the same
      // spacing and speed as the dub spools passing through it.
      float along=x*(1.24+.12*z);
      float echo=cos(echoPhase(abs(along)));
      vec2 ribbon=vec2(along,((z-.5)*(.24+.123*links[1]*echo)+.055*y)*smoothstep(.0,.43,edge));
      return mix(ridge,ribbon,waveLink);
    }
    if(f<2.5){
      // Dub: each translucent spool is delayed by a fraction of a beat.
      float k=fract(v+beat*.19);
      float r=mix(.038+.77*k+.034*sound,.215+.60*k+.025*sound,links[0]);
      float alpha=a+.9*k+spin;
      float squash=mix(.73+.27*sin(k*8.+t),1.,links[0]);
      return rotate2(vec2(r*cos(alpha)*squash,r*sin(alpha)),spin)
             +vec2(.34*k*sin(k*5.-t),.15*cos(k*4.-t))*(1.-links[0]);
    }
    if(f<3.5){
      // Flanger: two counter-rotating braided ribbons.
      float phase=10.4*u+v*3.6-3.*t+(w>.5?PI:0.);
      float amp=.26+.13*mid+.07*sound;
      return rotate2(vec2(2.65*(u-.5)+.12*cos(phase),amp*sin(phase)+.18*h),.52*sin(t*.48));
    }
    if(f<4.5){
      // Reverb: slowly unfolding petals with a vibrating edge.
      float r=.49+.23*cos(5.*a+.9*sin(t)+1.6*h)+.11*h+.068*sound+.07*low;
      return unit(a+spin*.46+.20*h)*r*vec2(1.18,1.);
    }
    if(f<5.5){
      // Drive: quantized, torn scan lines.
      float phase=floor(27.*v);
      float offset=.22*sin(phase*9.+floor(t*11.));
      vec2 p=vec2((u-.5)*1.98+offset,h*.51+.19*sound+.16*cos(u*8.+t*4.));
      return vec2(p.x,floor(p.y*44.)/44.+.01*w);
    }
    float r=.29+.155*cos(3.*a+t+h)+h*.07+.05*sound;
    vec2 q=unit(a-spin+h)*r;
    return rotate2(q*vec2(.62,1.+.44*low),1.4*h+spin);
  }
  if(f<1.5){
    // Bass: variable diameter woofer with concentric shock fronts.
    float k=fract(v+.34*t);
    float r=.06+.89*k*k+.092*low+.067*sound;
    return unit(a)*r*vec2(1.,.82+.12*cos(6.*k+t));
  }
  if(f<2.5){
    // Quarter roll: tumbling square tunnel.
    float r=1./max(abs(sin(a)),abs(cos(a)));
    float k=fract(v+.107*beat);
    r*=.085+.94*k*k+.023*sound+.024*snap;
    return rotate2(unit(a)*r,spin+.95*k+.16*sin(t));
  }
  if(f<3.5){
    // Eighth roll: radial jet spokes.
    float k=fract(v+beat*.235);
    float angle=floor(54.*u)/54.*2.*PI+.034*sin(8.*k+5.*u+t);
    float r=.085+k*(.62+.3*cos(angle*8.)+.078*sound+.14*high);
    return unit(angle-.32*t+.031*w)*r;
  }
  if(f<4.5){
    // Gate: alternating shutters, their heights cut by the measured waveform.
    float x=floor(40.*v);
    float scale=.18+.39*abs(sin(x*.36+t*2.+.51*sound))+.18*low;
    scale*=mix(.26,1.,step(.5,fract(beat*2.+x*.5)));
    return vec2((x-19.5)*.054+w*.022,(u-.5)*scale*2.);
  }
  if(f<5.5){
    float theta=a-spin*4.+floor(v*4.)*(PI*.5);
    float r=.03+fract(u+.34*t)*(.81+.18*fract(v*4.)+.061*sound);
    return unit(theta+4.6*r+v*.22)*r;
  }
  // Captured half beat: a tight, pulsing cage.
  float r=.21+.068*low+.068*snap+.05*sound;
  return rotate2(vec2(1.,.24+.42*w)*unit(a)*r,PI*v+t*.57);
}
`;
const performV =
  shape +
  `
void main(){
  float side=rightBank*2.-1.;
  float t=tick;
  float power=weight/max(.02,density);
  power*=1.-smoothstep(density*.77,density,rank);
  float depth=mix(distanceIn.x,distanceIn.y,rightBank);
  float shock=mix(burst.x,burst.y,rightBank);
  float u=cell.x,v=cell.y,w=cell.z,size=cell.w;
  float sound=traceAt(u,floor(7.99*v));
  vec2 p=field(mode,u,v,w,side,sound,size);
  float ratio=min(1.,aspect*.92);
  vec2 focus=mix(originL,originR,rightBank);
  p=projectNote(p,v,depth);
  if(fusion>.001){
    vec2 sphere=field(7.,u,v,w,side,sound,size)*ratio/vec2(aspect,1.);
    p=mix(p,sphere+epicenter,fusion);
  }
  float dust=smoothstep(.79,1.,w);
  p+=unit(size*35.+t*side)*(dust*(.046+.13*high)+.002*size)/vec2(aspect,1.);
  if(shock>.001){
    float age=1.-shock;
    vec2 blast=focus+unit(u*2.*PI)*(age*(1.4+.2*size)+.06*v)/vec2(aspect,1.);
    float pulse=smoothstep(0.,.17,age)*(1.-smoothstep(.57,1.,age));
    p=mix(p,blast,step(.66,w)*pulse);
  }
  vec3 core=noteTone(rightBank);
  vec3 hue=mix(core,spark,.05+.76*pow(v,3.));
  float lights=.23+.67*pow(size,3.)+.2*high+.11*low;
  hue+=vec3(.58,.57,.54)*pow(size,13.);
  float gain=mode>5.5?.36:1.;
  if(side<0. && mode==1.) gain*=mix(1.,smoothstep(.0,.43,sin(u*PI)),waveLink*(1.-fusion));
  tint=hue*lights*power*gain*(1.-.17*fusion)*(.76+depth*.54);
  gl_PointSize=dpr*(1.16+1.18*pow(size,5.)+.45*depth+high*.36);
  gl_Position=vec4(p,0.,1.);
}
`;

// Translucent light bands share the landmarks of the particles. Broad, dim
// surfaces and razor-thin travelling highlights keep the silhouettes legible.
const bandV =
  shape +
  `
varying vec3 pigment;
varying vec3 strip;
void main(){
  float s=rightBank*2.-1.;
  float gain=weight;
  float depth=mix(distanceIn.x,distanceIn.y,rightBank);

  float u=uv.x, side=uv.y*2.-1., n=position.z;
  float v=(n+.5)/16.;
  float alt=mod(n,2.);
  float seed=alt*.52+.22;
  float t=tick;
  float sound=traceAt(u,mod(n,8.));
  float shadeFX=.45;
  float extent=.011;
  float beta=0.;
  vec2 p;
  if(mode>6.5){
    float a=u*PI*2.;
    float spin=.5*sin(t*.52);
    float bend=.22+.09*sin(4.*a+3.*v+t*2.);
    float radius=.77+.19*v+.048*sound+.12*low+side*.014;
    p=rotate2(vec2(1.,bend)*unit(a)*radius,s*.37+spin);
    p=p*min(1.,aspect*.92)/vec2(aspect,1.)+epicenter;
    shadeFX=.19+.4*step(14.,n);

  }else{
    // Bend strips parallel to the surface, never across a sawtooth wrap.
    float vv=v;
    if(mode<.5){
      extent=.041;
      beta=.019;
      shadeFX=.52;
      seed=alt;
    }else if(s<0.){
      if(mode<1.5){
        extent=mix(.037,.014,waveLink);
        beta=.018;
        shadeFX=.73*mix(1.,smoothstep(.0,.43,sin(u*PI)),waveLink);
      }
      else if(mode<2.5){extent=.018;shadeFX=.48;}
      else if(mode<3.5){beta=.064;extent=.015;shadeFX=.64;}
      else if(mode<4.5){extent=.032;beta=.021;shadeFX=.51;}
      else if(mode<5.5){extent=.016;shadeFX=.78;}
      else {extent=.02;shadeFX=.35;}
    }else{
      if(mode<1.5){extent=.029;shadeFX=.71;}
      else if(mode<2.5){extent=.016;shadeFX=.48+.37*step(.7,fract(v+.107*beat));}
      else if(mode<3.5){extent=.015;shadeFX=.65;}
      else if(mode<4.5){extent=.014;shadeFX=.99;}
      else if(mode<5.5){extent=.015;shadeFX=.53;}
      else {extent=.019;shadeFX=.39;}
    }
    vv+=beta*side;
    if(mode<.5 || (s<0. && mode<1.5)) {
      float phase=fract(v+t*(mode<.5?.094:.14));
      shadeFX*=smoothstep(.021,.09,min(phase,1.-phase));
    }
    if(s>0. && mode>2.5 && mode<3.5){
      // Radial slivers in the eighth-roll star.
      float angle=floor(v*54.)/54.*2.*PI-.32*t;
      p=rotate2(vec2(u*(.74+.22*cos(8.*angle)+.18*high)+.06,side*.025*u),angle);
    }else{
      p=field(mode,u,vv,seed,s,sound*.52,.5);
      vec2 normal=normalize(p+vec2(.000001));
      if(mode<.5 || (s<0. && (mode<1.5||abs(mode-3.)<.5||abs(mode-5.)<.5))) normal=vec2(0.,1.);
      if(s>0. && abs(mode-4.)<.5)normal=vec2(1.,0.);
      p+=side*normal*extent;
    }
    p=projectNote(p,v,depth);
    gain*=1.-fusion;
  }
  float focus=pow(.5+.5*sin(u*PI*5.+v*7.-tick*1.6),4.);
  vec3 color=noteTone(rightBank);
  color=mix(color,spark,.39*focus+.23*v);
  pigment=(color+focus*.14)*gain*shadeFX*(.66+.48*mid+.42*focus);
  strip=vec3(side,u,v);
  gl_Position=vec4(p,0.,1.);
}
`;
const bandF = `
varying vec3 pigment;
varying vec3 strip;
void main(){
  float s=strip.x;
  float glow=.18*(1.-s*s)+.11*pow(.5+.5*sin(7.*s+13.*strip.y),2.);
  float rim=1.-smoothstep(.0,max(.09,fwidth(s)),abs(s-.73));
  float lit=glow+rim*.93;
  gl_FragColor=vec4(pigment*lit,1.);
}
`;

// Ribbon meshes with signed time-domain displacement. Each instrument has
// a current trace and seven gradually fading traces. Rings close at the seam.
const scopeV = `
uniform float ring;
varying vec3 tint;
varying float feather;
void main() {
  float u=uv.x;
  float k=floor(position.z+.1);
  float v=k/7.;
  float side=uv.y*2.-1.;
  float x=2.*u-1.;
  float boost=0.;
  float contact=0.;
  float amp=.75+.49*max(distanceIn.x,distanceIn.y)+.18*low;
  float radius=min(1.,aspect);
  float width=(.00155+.0007*mid+.0026*pow(v,2.))*amp;
  vec2 p;
  if(ring>.5){
    float a=u*PI*2.+tick*.13;
    float sound=traceAt(abs(x),k);
    boost=pushAt(cos(a))*pow(abs(cos(a)),2.);
    float r=.16+v*.48+low*.125+sound*(.074+.069*v);
    r+=boost*(.075+.13*v+.07*low)*(1.-.72*fusion);
    r+=.016*sin(7.*a+tick*1.1+v*3.);
    if(fusion>.01) r+=.29*fusion;
    float coupling=echoLink*(1.-fusion);
    // Give the moving wave a readable leading rim and a softer trailing edge.
    float rim=(.51+.083*low+.218*v+.016*sound)*(.57+.86*distanceIn.x);
    r=mix(r,rim,coupling);
    float tangent=1.-smoothstep(.015,.31,abs(sin(a)));
    contact=coupling*tangent;
    p=mix(epicenter,originL,coupling)
      +unit(a)*(r+side*width*(1.+coupling+2.*contact))*radius/vec2(aspect,1.);
    if(coupling>.0){
      vec2 flex=flexAt(p.x,aspect);
      p.y+=coupling*orbitBend(flex,.58*sin(a));
    }
  }else{
    float w=scopeSpan(aspect);
    boost=pushAt(x)*smoothstep(.0,.16,abs(x))*(1.-smoothstep(.63,1.,abs(x)));
    float dy=waveLine(x,k,tick,low)*amp*clamp(.60+aspect*.31,.74,1.);
    if(waveLink>.0){
      vec2 flex=flexAt(x*w,aspect);
      dy=mix(dy,mix(flex.x,flex.y,v),waveLink*(1.-fusion));
    }
    // Keep the played half readable over bright particles, even in wide windows.
    float weight=1.54+boost*(2.1+1.4*(1.-v))+.8*waveLink;
    p=epicenter+vec2(x*w,dy+side*width*weight);
  }
  feather=side;
  float bright=exp(-v*3.);
  vec3 hue=mix(beam,trail,u);
  if(k<.5)hue=mix(hue,vec3(1.),.68);
  tint=hue*(.09+.94*bright)*mix(1.,.58,ring);
  if(ring<.5)tint*=(.5+.76*sin(PI*u))*(1.+1.25*boost);
  else {
    tint*=1.+exposure*.8+echoLink*(1.-fusion)*.52;
    tint+=contact*mix(spark,vec3(1.),.45)*(.2+.8*bright);
  }
  tint*=(1.-.37*exposure+.4*fusion)*(1.+.95*boost);
  tint*=1.-.98*(1.-exposure)*(1.-clamp(2.*boost,0.,1.));
  gl_Position=vec4(p,0.,1.);
}
`;
const scopeF = `
varying vec3 tint;
varying float feather;
void main(){ gl_FragColor=vec4(tint*(1.-smoothstep(.12,1.,abs(feather))),1.); }
`;

export function setupShow(U) {
  const pixels = new Uint8Array(128 * 8).fill(128);
  const samples = new T.DataTexture(pixels, 128, 8, T.RedFormat, T.UnsignedByteType);
  samples.magFilter = samples.minFilter = T.LinearFilter;
  samples.needsUpdate = true;
  U.samples = { value: samples };
  const spring = makeResonance();
  const offsets = new Uint16Array(columns * 2);
  const displacement = new T.DataTexture(offsets, columns, 1, T.RGFormat, T.HalfFloatType);
  displacement.magFilter = displacement.minFilter = T.LinearFilter;
  displacement.needsUpdate = true;
  U.displacement = { value: displacement };
  const layers = [makeLayers(), makeLayers()];
  for (const name of ['fusion', 'beat', 'exposure', 'historyPhase', 'waveLink', 'echoLink'])
    U[name] = { value: 0 };
  for (const name of ['wavePush', 'lift', 'distanceIn', 'burst', 'epicenter', 'originL', 'originR'])
    U[name] = { value: new T.Vector2() };
  U.distanceIn.value.setScalar(0.5);
  let epoch = 0,
    lastFusion = 0;
  const past = [false, false];
  const filtered = new Float32Array(128);
  const smooth = (v, target, k) => v + (target - v) * k;
  function advance(t, dt, state, anchors, waveform, beat) {
    const alpha = 1 - Math.exp(-dt * 13);
    // Interpolate through the history texture, instead of stepping seven
    // trails at once. Light smoothing removes frame-to-frame phase flicker.
    const interval = 34;
    if (t - epoch >= interval) {
      pixels.copyWithin(128, 0, 128 * 7);
      epoch = t - ((t - epoch) % interval);
    }
    U.historyPhase.value = (t - epoch) / interval;
    const response = 1 - Math.exp(-dt * 35);
    for (let i = 0; i < 128; i++) {
      filtered[i] += ((waveform?.[i] || 0) - filtered[i]) * response;
      pixels[i] = Math.min(255, Math.max(0, Math.round(128 + filtered[i] * 174)));
    }
    samples.needsUpdate = true;
    U.beat.value = beat;

    U.fusion.value = smooth(U.fusion.value, state.fusion, alpha);
    updateWavePush(U.wavePush.value, anchors, dt);
    // Fixed layout for each bank. Fusion always resolves onto the same core.
    const both = state.pair.every((p) => p.active);
    for (let i = 0; i < 2; i++) {
      const k = i ? 'y' : 'x';
      const hand = state.pair[i];
      const fist = hand.pose === 'fist';
      const shock = (past[i] && !fist) || (lastFusion > 0.48 && state.fusion <= 0.48);
      U.burst.value[k] = shock ? 1 : Math.max(0, U.burst.value[k] - dt * 1.63);
      past[i] = fist;
      U.distanceIn.value[k] = smooth(U.distanceIn.value[k], hand.depth, alpha);
      U.lift.value[k] = advanceLayers(layers[i], hand, dt);
      const origin = U[i ? 'originR' : 'originL'].value;
      origin.x = smooth(origin.x, both ? (i ? 0.34 : -0.34) : 0, alpha);
    }
    const thumb = layers[0][1];
    U.echoLink.value = thumb.links[1];
    U.waveLink.value = Math.max(...thumb.links);
    spring.advance(
      dt,
      U.tick?.value ?? t / 1000,
      U.wavePush.value,
      filtered,
      U.low?.value ?? 0,
      U.mid?.value ?? 0
    );
    if (U.waveLink.value > 0) {
      for (let j = 0; j < columns; j++) {
        offsets[2 * j] = T.DataUtils.toHalfFloat(spring.height[j]);
        offsets[2 * j + 1] = T.DataUtils.toHalfFloat(spring.wake[j]);
      }
      displacement.needsUpdate = true;
    }
    U.exposure.value = Math.max(U.lift.value.x, U.lift.value.y);
    lastFusion = state.fusion;
  }
  advance.layers = layers;
  return advance;
}

export function addShow(add, U, common, pointsF, layers) {
  const coarse = matchMedia('(pointer:coarse)').matches;
  // Every draw uses the same shuffled attributes. Extra fingers share the
  // existing particle budget. Fading the last ranks hides draw-range changes.
  const n = coarse ? 192 : 324,
    m = coarse ? 80 : 120,
    count = n * m;
  const cells = new Float32Array(count * 4),
    ranks = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const index = (i * 7919) % count;
    cells[i * 4] = (index % n) / n;
    cells[i * 4 + 1] = Math.floor(index / n) / m;
    cells[i * 4 + 2] = Math.random();
    cells[i * 4 + 3] = Math.random();
    ranks[i] = i / count;
  }
  const position = new T.BufferAttribute(new Float32Array(count * 3), 3);
  const seeds = new T.BufferAttribute(cells, 4),
    rank = new T.BufferAttribute(ranks, 1);
  const noteV = common + performV,
    lightV = common + bandV;
  function params(rightBank, mode, links = new Float32Array(5)) {
    return {
      rightBank: { value: rightBank },
      mode: { value: mode },
      weight: { value: 0 },
      density: { value: 1 },
      presence: { value: 1 },
      harmony: { value: 0 },
      links: { value: links },
    };
  }
  const bands = new T.BufferGeometry(),
    bpos = [],
    tri = [],
    coords = [];
  for (let j = 0; j < 16; j++) {
    const seg = coarse ? 138 : 246;
    for (let i = 0; i <= seg; i++) {
      const k = bpos.length / 3;
      bpos.push(0, 0, j, 0, 0, j);
      coords.push(i / seg, 0, i / seg, 1);
      if (i < seg) tri.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  bands.setAttribute('position', new T.Float32BufferAttribute(bpos, 3));
  bands.setAttribute('uv', new T.Float32BufferAttribute(coords, 2));
  bands.setIndex(tri);
  const banks = layers.map((voices, rightBank) => {
    const orbit = params(rightBank, 7);
    const halo = add(bands, lightV, bandF, orbit);
    const draws = voices.map((voice) => {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', position);
      geometry.setAttribute('cell', seeds);
      geometry.setAttribute('rank', rank);
      const tone = params(rightBank, voice.mode, voice.links);
      const dots = add(geometry, noteV, pointsF, tone, true);
      const lines = add(bands, lightV, bandF, tone);
      return { voice, tone, dots, lines };
    });
    return { orbit, halo, draws };
  });
  const strip = new T.BufferGeometry(),
    positions = [],
    indices = [],
    uv = [];
  for (let j = 0; j < 8; j++) {
    const steps = 420;
    for (let i = 0; i <= steps; i++) {
      const k = positions.length / 3;
      for (let s = 0; s < 2; s++) {
        positions.push(0, 0, j);
        uv.push(i / steps, s);
      }
      if (i < steps) indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  strip.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  strip.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  strip.setIndex(indices);
  for (const ring of [0, 1]) add(strip, common + scopeV, scopeF, { ring: { value: ring } });
  return () => {
    for (let i = 0; i < 2; i++) {
      const { orbit, halo, draws } = banks[i];
      const live = U.lift.value.getComponent(i);
      orbit.weight.value = live * U.fusion.value;
      halo.visible = orbit.weight.value > 0.002;
      for (const { voice, tone, dots, lines } of draws) {
        const { level, gain, mode } = voice;
        dots.visible = gain > 0.002;
        lines.visible = gain * (1 - U.fusion.value) > 0.002;
        if (!dots.visible) continue;
        tone.presence.value = level;
        tone.weight.value = gain;
        // Give neighbouring fingers contrasting strands as they overlap.
        tone.harmony.value = (level - gain) * (mode % 2 === 0 ? 1.6 : 0.25);
        const density = 0.06 + 0.94 * gain;
        tone.density.value = density;
        dots.geometry.setDrawRange(0, Math.ceil(density * count));
      }
    }
  };
}
