import { musicMotion } from './rhythm.js';
import { lightUniforms, musicF, musicV, sprayV, grainsF, lensF } from './scenes.js';
import { addShow, setupShow, showUniforms } from './concert.js';
import * as T from './vendor/three/three.module.min.js';
// Positions are evaluated per vertex. Pinch and wrist motion deform the same
// surfaces that shed the particles, so gestures retain a visible point of contact.
const common =
  showUniforms +
  `
uniform float tick,low,mid,high,openness,turn,dpr,hit,scratch,aspect;
uniform vec3 base,shade,beam,trail,spark;
#define PI 3.14159265
vec2 rotate2(vec2 v,float angle){
 float s=sin(angle),c=cos(angle);return mat2(c,s,-s,c)*v;
}
`;
const pointsF = `
varying vec3 tint;
void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(tint*(1.-smoothstep(.05,.5,d)),1.);}
`;
const quadV = `varying vec2 st;void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const quadF =
  common +
  `
varying vec2 st;
float noise(vec2 p){return fract(sin(dot(p,vec2(43.625,35.7)))*5412.86);}
float flare(vec2 p,vec2 center){
 vec2 q=(p-center)*vec2(aspect,1.);
 float r=length(q);
 return .006/(r+.001)*(.87+.38*low)+.95*exp(-r*63.)+
  .65*exp(-abs(q.y)*300.-abs(q.x)*8.)+.3*exp(-abs(q.x)*170.-abs(q.y)*14.);
}
void main(){
 vec2 p=2.*st-1.;
 float t=tick;
 float grain=noise(floor(gl_FragCoord.xy))-.5;
 float line=sin(5.*p.y+1.2*t)*.08;
 float radius=length(p*vec2(aspect,1.));
 vec3 fire=mix(beam,vec3(1.),.44)*flare(p,originL)*lift.x*(1.-fusion);
 fire+=mix(trail,vec3(1.),.38)*flare(p,originR)*lift.y*(1.-fusion);
 fire+=mix(spark,vec3(1.),.73)*flare(p,epicenter)*(.52+.46*low+fusion)*exposure;
 float shine=clamp(max(max(fire.r,fire.g),fire.b),0.,1.);
 if(openness>.982){
   gl_FragColor=vec4(fire/max(.001,shine),shine);
   return;
 }
 float x=st.x-.018*sin(p.y*4.+t*2.)-.009*low*cos(17.*p.y+4.*t);
 float signal=traceAt(st.y,0.);
 x+=.045*signal*(1.-openness);
 float field=smoothstep(openness*1.26-.1,openness*1.26-.034,x);
 float y=p.y+p.x*.14;
 float z=(p.x+sin(p.y*3.+t)*.055)*aspect;
 float wave=sin(waveCoord(z)*14.+t*3.+sin(p.y*6.-t)*.12);
 vec3 mono=mix(beam,vec3(1.),.24);
 mono+=.021*wave+.045*sin(y*9.-t*2.)*low+.013*grain;
 mono+=.07*(.6+low)*sin(22.*(radius+.032*wave)-5.*t)*exp(-1.3*radius);
 float lineAt=waveLine(p.x,1.,tick,low);
 float dy=abs(p.y-lineAt);
 mono+=.059*exp(-dy*25.)+.074*exp(-dy*200.);
 float gate=(1.-smoothstep(.03,.52,abs(x-(openness*1.26-.068))));
 float cells=length(fract(vec2(x*aspect*18.,st.y*18.)+line)-.5);
 float dots=1.-smoothstep(.025,.15,cells);
 float mixIn=4.*openness*(1.-openness);
 vec3 curtain=base*.15+mono*(dots*.6+.4*pow(.5+.5*cos(800.*x),4.));
 vec3 c=mix(curtain,mono,field);
 float opacity=clamp(max(field,mixIn*gate),0.,1.);
 gl_FragColor=vec4(mix(fire/max(.001,shine),c,opacity),max(shine,opacity));
}
`;
const v3 = (hex) =>
  new T.Vector3(
    ...hex
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
  );

// The measured height is the wave at x=0. Its slope, divided by angular
// speed, supplies the second phase needed to propagate it across the stage.
// Keep the last shape on release and fade its influence instead of snapping.
function followWave(lights, wave, dt) {
  const w = lights.handWave.value;
  const amount = wave?.amount > 0 && Number.isFinite(wave.bend) ? Math.min(1, wave.amount) : 0;
  if (!amount && w.z === 0) return;
  const target = Math.sqrt(amount);
  w.z += (target - w.z) * (1 - Math.exp(-dt * (target > w.z ? 24 : 8)));
  if (!amount) {
    if (w.z < 0.002) w.set(0, 0, 0, 0);
    return;
  }
  const rate = Math.max(0.3, Math.min(3, wave.rate || 1));
  const speed = 2 * Math.PI * rate;
  const direction = wave.direction < 0 ? -1 : 1;
  const bend = Math.max(-1, Math.min(1, wave.bend));
  const k = 1 - Math.exp(-dt * 27);
  const step = (bend - w.x) * k;
  const slope = step / (Math.max(0.001, dt) * speed);
  // Predict the next quarter-phase between camera samples. Correct it with
  // the measured slope, so even a 15 Hz camera gives a continuous curl.
  const predicted = w.y - direction * speed * dt * (w.x + 0.5 * step);
  const measured = direction * Math.max(-1.25, Math.min(1.25, slope));
  w.x += step;
  w.y = measured + (predicted - measured) * Math.exp(-dt * (speed + 2));
  w.w += (3.25 + rate * 1.05 - w.w) * (w.w ? 1 - Math.exp(-dt * 7) : 1);
  lights.undertone.value += dt * speed * direction;
}

export function makeStage(canvas) {
  const scene = new T.Scene(),
    cam = new T.Camera();
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  });
  const U = {};
  const advance = setupShow(U);
  let motion = musicMotion(),
    lastTrack;
  const lastPose = new T.Vector4();
  const buffer = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  });
  for (const key of ['tick', 'low', 'mid', 'high', 'openness', 'turn', 'dpr', 'hit', 'scratch', 'aspect'])
    U[key] = { value: 0 };
  const keys = ['base', 'shade', 'beam', 'trail', 'spark'];
  keys.forEach((key) => (U[key] = { value: new T.Vector3() }));
  let targets = [],
    timer = 0,
    last = 0,
    L = 0,
    M = 0,
    H = 0,
    opened = 1,
    rotation = 0,
    hit = 0;
  let quality = 1,
    density = 1,
    observed = 0,
    slow = 0;
  const resize = () => {
    if (!canvas.clientWidth) return;
    const dpr = (U.dpr.value =
      Math.min(1.6, devicePixelRatio, Math.sqrt(1800000 / (canvas.clientWidth * canvas.clientHeight))) *
      quality);
    renderer.setPixelRatio(dpr);
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    U.aspect.value = canvas.clientWidth / canvas.clientHeight;
    buffer.setSize(canvas.width, canvas.height);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  const quad = new T.PlaneGeometry(2, 2);
  let order = 0;
  function add(geo, vs, fs, params = {}, points = false, additive = true) {
    const material = new T.ShaderMaterial({
      uniforms: { ...U, ...params },
      vertexShader: vs,
      fragmentShader: fs,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: T.DoubleSide,
      blending: additive ? T.AdditiveBlending : T.NormalBlending,
    });
    material.forceSinglePass = true;
    const mesh = points ? new T.Points(geo, material) : new T.Mesh(geo, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = ++order;
    scene.add(mesh);
    return mesh;
  }
  const lights = {
    groove: { value: new T.Vector4() },
    travel: { value: new T.Vector2() },
    drums: { value: new T.Vector2() },
    pose: { value: new T.Vector4() },
    score: { value: new T.Vector3() },
    lastScore: { value: new T.Vector3() },
    handWave: { value: new T.Vector4(0, 0, 0, 0) },
    undertone: { value: 0 },
    bands: { value: new Float32Array(16) },
    dissolve: { value: 1 },
    scalePx: { value: 1 },
  };
  const lit = common + lightUniforms;
  add(quad, quadV, lit + musicF, lights, false, false);
  const coarse = matchMedia('(pointer:coarse)').matches;
  const amount = coarse ? 48000 : 128000;
  // The same address is used in every form. This makes a cut an actual
  // particle morph, and leaves its fine structure stable on pause and replay.
  const offsets = new Float32Array(amount * 3),
    seeds = new Float32Array(amount * 4);
  let state = 839133;
  const rand = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
  for (let i = 0; i < offsets.length; i += 2) {
    const a = 2 * Math.PI * rand(),
      r = Math.sqrt(-2 * Math.log(rand()));
    offsets[i] = Math.cos(a) * r;
    offsets[i + 1] = Math.sin(a) * r;
  }
  const cloud = new T.BufferGeometry();
  cloud.setAttribute('position', new T.BufferAttribute(offsets, 3));
  cloud.setAttribute('seed', new T.BufferAttribute(seeds, 4));
  add(cloud, lit + musicV, grainsF, lights, true);
  const spray = new T.BufferGeometry();
  spray.setAttribute('position', cloud.getAttribute('position'));
  spray.setAttribute('seed', cloud.getAttribute('seed'));
  spray.setDrawRange(0, coarse ? 7800 : 19200);
  const jets = add(spray, lit + sprayV, grainsF, lights, true);
  const show = addShow(add, U, common, pointsF, advance.layers);
  const output = new T.Scene();
  const lens = add(quad, quadV, lensF, { glowMap: { value: buffer.texture } }, false, false);
  const wipe = add(quad, quadV, quadF, {}, false, false);
  output.add(lens, wipe);
  // Prepare every program before the first gesture. All notes share the same
  // shaders and attributes, so raising another finger never compiles a shader.
  if (renderer.compileAsync) {
    renderer.compileAsync(scene, cam).catch(() => {});
    renderer.compileAsync(output, cam).catch(() => {});
  }
  let instant = true;
  return {
    colors(set) {
      targets = set.map(v3);
      if (instant) keys.forEach((k, i) => U[k].value.copy(targets[i]));
      instant = false;
    },
    draw(now, fx, levels, anchors, waveform, beat, track, dry) {
      const elapsed = now - last;
      const dt = Math.min(0.05, elapsed / 1000);
      if (last && elapsed < 500) {
        observed++;
        if (elapsed > 24) slow++;
        // Scale the canvas only after sustained load. Avoid frame-to-frame
        // quality changes or promoting a single hiccup into a permanent drop.
        if (observed >= 64) {
          if (slow > 32 && density > 0.6) {
            density *= 0.81;
            if (quality > 0.75 && canvas.width * canvas.height > 410000) {
              quality *= 0.86;
              resize();
            }
          }
          observed = slow = 0;
        }
      }
      last = now;
      const lambda = 1 - Math.exp(-dt * 16);
      L += (levels.low - L) * lambda;
      M += (levels.mid - M) * lambda;
      H += (levels.high - H) * lambda;
      timer += dt * (0.56 + M * 0.64 + L * 0.28 + fx.scratch * 2.7);
      hit = Math.max(hit * Math.exp(-4 * dt), Math.max(0, fx.open - opened - 0.13) * 1.65);
      opened += (fx.open - opened) * (1 - Math.exp(-dt * 7));
      rotation += (fx.turn * 2 - 1 - rotation) * lambda;
      const values = {
        tick: timer,
        low: L,
        mid: M,
        high: H,
        openness: opened,
        turn: rotation,
        hit,
        scratch: fx.scratch,
      };
      Object.keys(values).forEach((k) => (U[k].value = values[k]));
      keys.forEach((k, i) => U[k].value.lerp(targets[i], 1 - Math.exp(-dt * 11)));
      advance(now, dt, fx.live, anchors, waveform, beat);
      if (track !== lastTrack) {
        const { shape, seed, drive } = track;
        lights.lastScore.value.copy(lights.score.value);
        lights.score.value.set(shape, seed, drive);
        lights.dissolve.value = lastTrack ? 0 : 1;
        lastTrack = track;
        lastPose.copy(lights.pose.value);
        motion = musicMotion(lights.travel.value.x, lights.travel.value.y);
      }
      const music = motion(now, dt, dry, beat, fx.drums, fx.previewScene);
      followWave(lights, fx.wave, dt);
      lights.drums.value.set(music.left, music.right);
      lights.dissolve.value = Math.min(1, lights.dissolve.value + dt / 0.96);
      lights.groove.value.set(music.level, music.impact, music.air, music.tone);
      lights.travel.value.set(music.travel, music.spin);
      const k = music.cut * music.cut * (3 - 2 * music.cut);
      lights.pose.value.setScalar(0);
      lights.pose.value.setComponent(music.previous, 1 - k);
      lights.pose.value.setComponent(music.current, k);
      lights.pose.value.lerp(lastPose, Math.max(0, 1 - lights.dissolve.value * 2));
      lights.bands.value = music.bands;
      // A portrait stage concentrates the sculpture into a smaller area.
      // Reduce overdraw in that area instead of clipping the highlights.
      const fit = Math.min(1, U.aspect.value * 0.82);
      const budget = Math.min(amount, 128000 * fit * fit);
      cloud.setDrawRange(0, Math.round(budget * density));
      lights.scalePx.value =
        (Math.min(1.65, Math.max(0.68, canvas.clientHeight / 815)) * (coarse && fit > 0.78 ? 1.24 : 1)) /
        Math.sqrt(density);
      jets.visible =
        Math.max(
          U.exposure.value,
          U.burst.value.x,
          U.burst.value.y,
          lights.drums.value.x,
          lights.drums.value.y,
          Math.abs(fx.scratch)
        ) > 0.002;
      wipe.visible = U.exposure.value > 0.001 || opened < 0.983;
      show();
      renderer.setRenderTarget(buffer);
      renderer.render(scene, cam);
      renderer.setRenderTarget(null);
      renderer.render(output, cam);
      return music;
    },
  };
}
