// Music is a persistent 3D point field. Track changes move each grain between
// two sculptures. Phrases change the pose, while drum/pad strikes act locally.
export const lightUniforms = `
uniform vec4 groove;              // loudness, attack, treble onset, mid body
uniform vec2 travel, drums;       // music clocks and separate live hits
uniform vec4 pose;                // impact, current, fold, scatter
uniform vec3 score, lastScore;    // form, variation, drive
uniform float dissolve, scalePx;
uniform float bands[16];
const float TAU=6.283185307;
vec3 lamp(vec3 c){
  vec3 n=c/max(.18,max(c.r,max(c.g,c.b)));
  return n*(.13+.87*n);
}
`;

// Light spilling through haze, behind the silhouettes. Keep the control banks dark.
export const musicF = `
varying vec2 st;
void main(){
  vec2 p=(st*2.-1.)*vec2(aspect,1.);
  float r=length(p);
  float t=travel.y*.38;
  float k=groove.y;
  vec3 c=base*.036+vec3(.002,.003,.009);
  vec2 q=rotate2(p,.23*sin(t)+score.y-.5);
  vec3 side=mix(lamp(beam),lamp(trail),smoothstep(-.64,.64,q.x+sin(t)*.45));
  c+=lamp(shade)*(.17+.12*groove.w)*exp(-2.6*r*r);
  c+=side*(.12+.19*groove.x)*exp(-dot(q*q,vec2(1.25,4.)))*smoothstep(.05,.58,r);
  float haze=exp(-4.*abs(q.y-.1*sin(q.x*3.+t))-.9*abs(q.x));
  c+=lamp(spark)*haze*(.019+.07*k+.04*pose.w);
  for(int i=0;i<2;i++){
    float s=i==0?-1.:1.;
    float hitSide=i==0?drums.x:drums.y;
    float x=s*p.x;
    float cut=x-.75-(.38+.23*sin(t+s))*p.y;
    float light=exp(-10.*abs(cut))+.54*exp(-47.*abs(cut+.085));
    c+=mix(side,lamp(spark),.25)*light*(.025+pose.x*.13*k+hitSide*.25)*max(0.,.85-.65*p.y);
  }
  gl_FragColor=vec4(c,1.);
}
`;

export const musicV = `
attribute vec4 seed;
uniform vec4 handWave; // height, signed quadrature, strength, spatial frequency
uniform float undertone;
varying vec3 radiance;
varying float softness;
float level,pulse,air,body;
float energyAt(float u){
  float b=clamp(u,0.,1.)*14.999;
  int i=int(b);
  return mix(bands[i],bands[i+1],smoothstep(0.,1.,fract(b)));
}

// x,y span the material, z picks a strand and w controls how far it can shed.
// position is a Gaussian offset, fixed for the lifetime of a single grain.
vec3 sculpt(vec3 songKey, out float tintAt, out float energy) {
  float id=songKey.x;
  float phase=TAU*songKey.y;
  float t=travel.x*(.52+.54*songKey.z)+phase;
  float s=travel.y+phase;
  float u=seed.x, v=seed.y, w=seed.z;
  float a=TAU*u, b=TAU*v;
  float strand=floor(w*19.)/19.;
  energy=energyAt(u);
  tintAt=v;
  float depth=seed.w*seed.w;
  float loose=depth*depth*depth;
  vec3 p;
  if(id<.5){
    // Prism Rush — a torn, rotating plasma shell, with coronal filaments.
    float h=v*2.-1., latitude=asin(h);
    float wind=a+.32*t+.43*sin(latitude*4.+s*.55)+pose.y*latitude;
    float curl=sin(wind*(2.+floor(4.*songKey.y))+latitude*6.+s*.31)*cos(latitude*3.-s*.42);
    float arc=b+.32*cos(wind*3.+s)+strand*.36;
    energy=energyAt(.5+.5*cos(wind));
    float r=.54+.14*curl+.075*sin(5.*wind-3.*latitude+s)
        +.078*energy+.14*pulse*(.4+depth)+.045*sin(12.*arc+t);
    r+=loose*(.16+.36*air+.24*pulse);
    vec2 ring=unit(wind)*r;
    float opening=mix(.5+.5*cos(latitude),cos(latitude),.3+.7*pose.z);
    p=vec3(ring*opening,h*r);
    p.xy+=unit(wind+.5*curl)*(.064*sin(arc*2.-t)+.16*pose.y*h);
    p.yz=rotate2(p.yz,.23+.46*sin(s*.33)+.66*pose.z);
    p.xz=rotate2(p.xz,.42*cos(s*.36)+.18*h);
    tintAt=.5+.46*sin(2.*wind+2.*latitude+.34*t);
  } else if(id<1.5){
    // Undertow — a rolling plankton sea, with breakers in the foreground.
    float x=2.*u-1., z=fract(v+t*.044);
    float lane=mix(z,floor(z*42.)/42.,.72*(1.-depth));
    float swell=sin((3.4+4.7*songKey.y)*x+lane*6.-.54*t+.66*sin(3.*x+s*.22));
    float breaker=sin(3.5*x-10.5*lane+.76*t);
    float steep=.23+.11*body+.095*pose.y;
    energy=energyAt(abs(x));
    float y=steep*swell+.14*breaker+.074*sin(x*10.+lane*13.+s);
    y+=.14*energy*breaker+.17*pulse*(.4+swell)+.17*pose.z*cos(x*5.+s);
    p=vec3(1.87*x,.12+y-.61*(lane-.36),1.56*lane-1.);
    p.y+=loose*(air+.25)*.36;
    p.xy=rotate2(p.xy,.07*sin(s*.5));
    tintAt=.3+.64*lane-.36*swell;
  } else if(id<2.5){
    // After Hours — parallax through a luminous city and its wet reflection.
    // Each facade owns a stable envelope bin. Slide rows at different
    // speeds so the lights move with the buildings rather than flickering.
    float tier=floor(3.*v);
    float count=13.+floor(songKey.y*6.)+tier*7.;
    float block=floor(count*u);
    float column=fract(count*u);
    float height=fract(3.*v);
    float x=fract(block/count+t*(.009-.003*tier)+tier*.21);
    float tower=fract(sin(block*29.+tier*18.)*395.57);
    energy=energyAt(fract(block*.37+tier*.21));
    float h=(.14+.52*tower+.39*energy+.18*pulse)*(.83-.11*tier);
    float inset=floor(10.*column)/10.*.76;
    float windows=floor(height*55.)/55.;
    float y=windows*h;
    if(w>.62) {
      y=-y*.78;
      inset+=position.x*(.043+.23*height);
    }
    if(w<.06){ inset=.34; y=h*(1.+.19*height); }
    float z=.38-.45*tier;
    p=vec3(((x+inset/count)-.52)*4.,y-.16-.04*z,z);
    if(w>.84) {
      float strip=floor(53.*height)/53.;
      p=vec3((u-.5)*4.,-.19-.63*strip*strip,strip);
    }
    p.xy=rotate2(p.xy,.06*sin(.28*s)+.06*pose.z-.046*pose.x);
    tintAt=mix(tower,smoothstep(-.65,.65,p.x),.82);
  } else if(id<3.5){
    // Virtual Rush — a thick braided figure eight turning through itself.
    a+=.44*t;
    float coil=a*(2.+floor(4.*songKey.y))+TAU*strand+s*.66;
    float braid=mix(coil,b+a*3.+s*.66,.09+.38*depth);
    float r=.095+.052*sin(5.*a+t)+.105*energy+.06*pose.w;
    p=vec3(.91*cos(a),(.42+.14*body)*sin(2.*a),.47*sin(a));
    p+=r*vec3(cos(braid)*cos(a),sin(braid),cos(braid)*sin(a));
    p.z+=.15*pose.z*sin(5.*a);
    p.yz=rotate2(p.yz,.66*sin(s*.42)+.69*pose.z);
    p.xy=rotate2(p.xy,.26*cos(s*.36)+.34*pose.y-.12);
    tintAt=.5+.47*sin(a+.48*s+b*.39);
  } else if(id<4.5){
    // Still — layers of a glass bloom opening from the centre.
    float petals=6.+floor(4.*songKey.y);
    float leaf=floor(petals*u), arc=fract(petals*u)-.5;
    energy=energyAt((leaf+v)/petals);
    float r=mix(pow(v,.71),floor(v*28.)/28.,.82);
    float fold=cos(arc*PI);
    float angle=(leaf+.79*arc)*TAU/petals+.25*s+.44*r+.038*strand;
    float spread=(.29+.54*fold+.12*energy+.06*pulse)*r;
    float z=sin(r*4.+w*.6+.54*s)*.18+.11*fold+.09*pose.z;
    p=vec3(unit(angle)*spread,z);
    p.xy+=unit(angle+1.57)*(.15*arc*sin(3.*r)+.029*sin(r*13.+s+strand));
    p.yz=rotate2(p.yz,.49*sin(.29*s)+.26*pose.y);
    p.xz=rotate2(p.xz,.32*cos(.35*s));
    tintAt=.08+.81*r+.16*sin(leaf*3.+s*.4);
  } else if(id<5.5){
    // Synesthesia — paired wings woven from the same changing spectrum.
    float side=sign(u-.5), along=2.*abs(u-.5);
    float rib=mix(v,floor(v*57.)/57.,.89-.58*depth);
    float lobe=sin(PI*rib);
    float wing=.35+.54*abs(sin(TAU*rib-.36))+.21*rib+.095*sin(PI*rib*floor(3.+songKey.y*5.));
    energy=energyAt(rib);
    float arch=sin(along*PI);
    float x=along*(wing+.17*energy+.15*pulse);
    float y=(rib-.47)*1.48*(.09+along)+.14*arch*sin(8.*rib-.48*t);
    y+=.25*arch*cos(6.*along-2.*rib+s*.54)*(.38+lobe);
    y+=.038*sin(17.*along+rib*11.-t)*arch+.1*pose.y*sin(4.*rib+s)*along;
    float flap=.14+.57*sin(s*.63)+.22*pose.z+.21*pulse;
    p=vec3(x*side,y,.18*sin(8.*along+rib*4.+s*.4)*arch);
    p.xz=rotate2(p.xz,side*flap);
    p.z+=.21*lobe;
    p.yz=rotate2(p.yz,.17*sin(.41*s));
    tintAt=.08+.72*rib+.32*sin(6.*along+2.*rib-.24*s);
  } else if(id<6.5){
    // The Way It Is — fractured, climbing equaliser fins with diagonal cuts.
    float rails=30.+floor(songKey.y*28.);
    float key=floor(u*rails);
    float x=2.*(key+.52*fract(u*rails))/rails-1.;
    energy=energyAt(abs(x));
    float tooth=fract((key+.8*t)*.071);
    float ridge=.13+.24*tooth+.13*cos(x*8.-.83*t)+.37*energy;
    float row=step(.51,v)*2.-1.;
    float height=fract(2.*v);
    float y=row*(.047+ridge*height+.05*pulse);
    float z=.31*sin(4.*x-.44*s)+.12*w;
    p=vec3(1.19*x+row*.13*height,y,z);
    p.y+=.19*sin(3.2*x-.43*s)+.22*x;
    p.xz=rotate2(p.xz,.48*cos(.31*s)+.48*pose.z);
    p.xy=rotate2(p.xy,.17*sin(.27*s)-.26*pose.y);
    tintAt=.5+.45*row+.16*cos(key*4.+t);
  } else if(id<7.5){
    // Groove — a rotating mirrorball with a pair of satin rings.
    float longitude=floor(u*67.)/67.;
    float lat=floor(v*38.)/38.;
    energy=energyAt(lat);
    a=TAU*(longitude+.012*fract(u*67.))+.51*s;
    b=PI*(lat-.5+.019*fract(v*38.));
    float gleam=cos(TAU*longitude*4.+lat*17.+t);
    float r=.49+.055*energy+.048*gleam+.063*pulse;
    p=r*vec3(cos(a)*cos(b),sin(b),sin(a)*cos(b));
    if(w>.65) {
      float belt=floor((w-.65)*(5.+8.*songKey.y));
      float d=.8+.18*belt+.056*v+.046*energy;
      p=vec3(unit(TAU*u+t*.51)*d,.03*v+.027*sin(4.*a+s));
      p.yz=rotate2(p.yz,1.33+.35*sin(t*.22)+.13*belt);
    }
    p.xy=rotate2(p.xy,.35*sin(.34*s)-.27-.24*pose.z);
    tintAt=.5+.49*gleam;
  } else {
    // Airstream — a spiral disk of dust drawn into a dark rotating core.
    float r=.16+pow(u,1.34)*1.16;
    float nArms=3.+floor(4.*songKey.y);
    float arms=floor(v*nArms);
    float wind=TAU*arms/nArms+log(r)*2.24+.61*s+.32*depth;
    wind+=.41*sin(w*3.+r*8.-.84*t)+fract(v*nArms)*.54;
    float rift=.08*sin(3.*wind-s+r*4.)*r+.043*pulse+.085*energy;
    p=vec3(unit(wind)*(r+rift),.095*sin(3.*wind+s+r*6.)*r);
    p.yz=rotate2(p.yz,.98+.25*sin(.22*s)-.45*pose.z);
    p.xy=rotate2(p.xy,.31+.19*cos(.18*s)+.3*pose.y);
    tintAt=.5+.42*cos(r*5.+.36*t)+.09*arms;
  }
  // Fold the entire surface, peel away its outer skin or send a front through
  // it on the four musical cues, without ever swapping the song's identity.
  float r=length(p.xy);
  float crest=cos(9.*r-1.85*t);
  // Preserve sharp grid lines in the city and the folds of the petals.
  float freeForm=(id==2.)?.07:((id==4.||id==7.)?.42:1.);
  p.xy*=1.+.112*pulse+.056*level+freeForm*(.132*pose.x*crest+.22*pose.w*depth);
  p.xy=rotate2(p.xy,freeForm*(.49*pose.y*sin(3.*r-.37*t)+.29*pose.z*p.y));
  p.yz=rotate2(p.yz,pose.z*freeForm*.65*sin(.45*s+2.6*p.x));
  p+=position*(.002+.004*depth+loose*(.019+freeForm*(.027+.062*pulse+.071*air+.114*pose.w)));
  p.z+=freeForm*(.18*pose.x*crest+.23*depth*air);
  return p;
}

void main(){
  level=groove.x; pulse=groove.y; air=groove.z; body=groove.w;
  float hue,e;
  vec3 p=sculpt(score,hue,e);
  if(dissolve<1.){
    float oldHue,oldEnergy;
    vec3 prev=sculpt(lastScore,oldHue,oldEnergy);
    float f=smoothstep(0.,.78,dissolve-.22*seed.w);
    p=mix(prev,p,f)+position*(.083*sin(PI*f));
    hue=mix(oldHue,hue,f);
    e=mix(oldEnergy,e,f);
  }
  float loose=pow(seed.w,5.);
  float t=travel.x;
  float dust=step(.909,fract(139.27*seed.z));
  if(dust>.5){
    // Parallax embers. Independent from the live strokes.
    float z=fract(seed.x+.024*t);
    p=vec3(unit(TAU*seed.y+.056*travel.y)*(.38+seed.w*1.52+.14*pulse),2.4*z-1.1);
    p.y+=.14*sin(p.x*4.+.42*t);
    hue=seed.y;
  }
  vec2 q=p.xy*(2.62/max(1.39,2.9-p.z));
  float sizeFit=min(1.,aspect*.82);
  q*=sizeFit;
  float side=smoothstep(-.23,.23,q.x);
  float live=mix(lift.x,lift.y,side);
  float push=pushAt(q.x)*smoothstep(.0,.15,abs(q.x));
  float punch=mix(drums.x,drums.y,side);
  float r=length(q);
  // Bend the same grains where the DJ plays. Keep the stage centre fixed.
  q.y*=1.+.26*push+.12*live;
  q.y+=.14*push*sin(12.*waveCoord(q.x)-tick*4.)*smoothstep(.01,.45,abs(q.x));
  q.xy=rotate2(q.xy,.23*turn*r+.12*scratch*(1.5-r)+.27*fusion*sin(6.*r-tick*3.));
  q+=punch*(.12+.14*loose)*q/max(.1,r);
  q+=position.xy*(.044*abs(scratch)+.06*punch)*seed.w;
  q*=1.-fusion*.21;
  if(waveLink>.001) q.y+=.54*waveLink*orbitBend(flexAt(q.x/aspect,aspect),q.y);

  // Trace a travelling displacement through the projected sculpture. Keep
  // each grain's horizontal address and its song-specific depth intact.
  float foam=0.;
  if(handWave.z>.001){
    float phase=q.x*handWave.w/sizeFit;
    float swell=handWave.x*cos(phase)-handWave.y*sin(phase);
    float curl=1.46*phase-undertone+score.y*TAU;
    float ripple=sin(curl)*smoothstep(0.,.84,abs(phase));
    float strength=handWave.z*(1.-.32*fusion);
    float crest=sizeFit*(.28+.036*body)*strength*(swell+.17*ripple);
    float falloff=1.-.64*smoothstep(.24,.94,abs(q.y)/sizeFit);
    q.y+=crest*falloff*(.77+.16*e);

    // The existing orbiting embers skim the moving surface. A fold crowds
    // grains along its turning edge while the looser ones shed into spray.
    if(dust>.5){
      float v=2.*fract(31.9*seed.x+8.4*seed.y)-1.;
      float fold=sin(curl+1.6*v+.38*position.z);
      float eddy=.074*fold+.039*v+.035*position.y*(.24+v*v+air);
      float gather=smoothstep(.015,.52+.27*seed.z,strength);
      q.y=mix(q.y,crest+sizeFit*eddy,gather);
      foam=strength*gather*(.55+.45*fold*fold);
    }
  }
  q.y+=.27*(1.-sizeFit)*(1.-.72*exposure);
  gl_Position=vec4(q/vec2(aspect,1.),0.,1.);
  float pin=pow(fract(seed.x*71.91+seed.w*4.13),6.);
  float glow=fract(seed.y*163.+seed.z*37.);
  float sparkle=smoothstep(.84,1.,sin(seed.z*186.+t*3.))*pin;
  float focus=smoothstep(.32,1.31,abs(p.z));
  softness=max(focus,.86*step(.977,glow));
  float bulb=.96+1.25*pin+.44*e+sparkle*(1.+air)+.28*pulse;
  if(foam>0.){
    softness=mix(softness,.13,foam);
    bulb+=foam*(1.08+.74*pin);
  }
  gl_PointSize=max(1.1,dpr*scalePx*bulb*(1.+softness*3.3));
  vec3 pigment=mix(lamp(beam),lamp(trail),smoothstep(.13,.84,hue));
  pigment=mix(pigment,lamp(spark),clamp(.17*e+.16*pin+.75*sparkle+.19*punch,0.,1.));
  float intensity=(.235+.29*pin+.28*e+.21*pulse+.47*sparkle)*(1.+.18*level);
  intensity*=1.-.38*exposure;
  intensity*=1.-.34*float(score.x==2.)*smoothstep(.0,.65,-p.y);
  intensity*=1.-.76*softness;
  intensity*=1.-.38*dust;
  intensity*=1.-.37*smoothstep(.71,1.,abs(q.x)/aspect);
  radiance=pigment*intensity;
  if(foam>0.){
    vec3 rim=mix(pigment,lamp(spark)+.22,.32+.46*pin);
    radiance+=rim*foam*(.42+.46*e+.24*pulse)*(1.-.42*exposure);
  }
}
`;

export const grainsF = `
varying vec3 radiance;
varying float softness;
void main(){
  vec2 uv=gl_PointCoord*2.-1.;
  float d=dot(uv,uv);
  float kernel=max(0.,1.-d);
  gl_FragColor=vec4(radiance*kernel*kernel*(1.35-.57*softness),1.);
}
`;

// A separate emitter for each hand. Drums throw sparks across the stage,
// while continuous notes wrap around the live instrument in concert.js.
export const sprayV = `
attribute vec4 seed;
varying vec3 radiance;
varying float softness;
void main(){
  bool right=seed.x>.5;
  float side=right?1.:-1.;
  float drum=right?drums.y:drums.x;
  float hold=right?lift.y:lift.x;
  float depth=right?distanceIn.y:distanceIn.x;
  float release=right?burst.y:burst.x;
  float amount=max(max(hold,release),max(drum,min(1.,abs(scratch))));
  if(amount<.001){gl_Position=vec4(2.,2.,0.,1.);gl_PointSize=1.;radiance=vec3(0.);softness=0.;return;}
  vec2 centre=mix(right?originR:originL,epicenter,fusion)*vec2(aspect,1.);
  float cycle=fract(seed.y+.47*tick);
  float a=seed.z*TAU+side*(cycle*3.7+turn);
  float r=(.18+.45*cycle+.16*depth+.17*release)*(.72+.21*sin(4.*a+tick*3.)+.26*seed.w);
  vec2 q=r*unit(a)+.024*position.xy;
  q.y+=.15*waveLink*sin(waveCoord(q.x)*17.-tick*4.);
  q.x+=scratch*(cycle-.4)*.65;
  q=rotate2(q,side*2.*fusion);
  vec2 at=centre+q;
  float weight=amount*sin(PI*cycle);
  if(seed.w>.39 && drum>.002){
    float age=1.-pow(drum,.37);
    float speed=.25+seed.y*1.45;
    float jet=(floor(seed.z*27.)/27.-.5)*3.94;
    vec2 d=unit(jet+age*.42);
    d.x*=-side;
    at=vec2(side*aspect*.63,-.11)+d*age*speed+(.008+.028*age)*position.xy;
    at.y-=.38*age*age;
    weight=pow(drum,.47)*(.44+.67*seed.y);
  }
  gl_Position=vec4(at/vec2(aspect,1.),0.,1.);
  float hot=pow(seed.x*2.-(right?1.:0.),4.);
  softness=.47*hot;
  gl_PointSize=max(1.1,dpr*scalePx*(1.55+hot*2.6+.38*depth));
  radiance=mix(lamp(right?trail:beam),lamp(spark)+.26,hot)*weight*.86;
}
`;

// Build a soft glow from the actual grains, sharing one mip pyramid across
// both hands and the music. Only spill light from bright areas.
export const lensF = `
uniform sampler2D glowMap;
varying vec2 st;
void main(){
  vec3 sharp=textureLod(glowMap,st,0.).rgb;
  vec3 nearLight=textureLod(glowMap,st,2.5).rgb;
  vec3 wide=textureLod(glowMap,st,4.7).rgb;
  vec3 mist=textureLod(glowMap,st,6.4).rgb;
  vec3 glow=max(vec3(0.),.43*nearLight+.58*wide+.4*mist-.076);
  vec3 light=sharp+.8*glow;
  vec2 screen=abs(st*2.-1.);
  light*=1.-.65*smoothstep(.62,1.,screen.y);
  light*=1.-.4*smoothstep(.64,1.,screen.x);
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005838))))-.5;
  gl_FragColor=vec4(light+grain*.018,1.);
}
`;
