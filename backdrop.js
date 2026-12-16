import * as T from './vendor/three/three.module.min.js';
import { deckTheme } from './paper.js';

// A single screen-space pass in the record renderer. Stretch a disc-sized
// caustic along its tilt and separate the sharp and diffuse reflections.
const fragment = `
  varying vec2 uvScreen;
  uniform vec3 base, shade, flare, sound;
  uniform vec2 scale, origin, pointer;
  uniform float t, pull, sweep, mobile, reveal;
  float lobe(float x) { return 1.0 / (1.0 + x * x); }
  float saturate01(float x) { return clamp(x, 0., 1.); }

  void main() {
    vec2 uv = uvScreen;
    vec2 p = (uv - origin) * scale;
    float kick = sound.x, air = sound.y;
    p -= pointer * vec2(.51,-.42);
    p.x -= pull * .47 + sweep * .64;
    float tilt = .38 + .11*sin(t*.68) + pointer.x*.26 + pull*.24;
    vec2 axis = vec2(cos(tilt), sin(tilt));
    vec2 q = vec2(dot(p,axis),dot(p,vec2(-axis.y,axis.x)));
    float phase = t*.56 - q.x*.92 + pointer.y*1.12;
    // Warp the projected glass so it opens into the margins, not a
    // perfect circle. The reflected edge narrows where the fold turns.
    q.y += .23*sin(phase + .6*q.y) + .14*cos(q.x*1.9 + t*.37);
    q.x += .15*sin(q.y*2.15 - t*.51);
    float spread = .44 + .14*sin(t*.39) - .055*kick;
    vec2 lens = q*vec2(mix(spread,.94,mobile), .84);
    float r = length(lens);
    vec2 n = lens / max(r, .001);
    float arc = n.x*n.y;
    float slip = .5+.5*sin(3.8*arc+1.8*n.x+t*.88);
    float blade = .5+.5*sin(n.y*3.6 - n.x*2.4 + t*.77);
    float dent = .12*sin(phase + n.y*1.9) + .07*arc;
    float radius = 1.07 + dent + .105*kick + .055*sound.z + .13*abs(pull);
    float d = r - radius;
    float taper = .019 + .12*slip*slip + .054*abs(sweep);
    float w = d / taper;
    // Soft shadow on one side of the bevel, a bright spectral
    // caustic with a knife edge on the other.
    float rim = lobe(w*(w > 0. ? 3.3 : .42));
    float beam = lobe(w*.27-.8);
    float highlight = lobe(d*180.) * (.12+.63*blade*blade);
    float shadow = lobe((d-.12)*6.) + .44*lobe((d+.38)*3.);
    float split = d + .16 + .19*slip + .12*sin(phase*1.4+n.x*3.2);
    float reflected = lobe(split / (.014+.1*blade)) * (.26+.62*slip);
    float fringe = lobe((split+.035+.06*blade)*125.) * (.18+.6*slip);
    // The sharpest reflections break into a small prism as the deck
    // turns. Treble opens it. Bass sends a wider pulse into the glass.
    float glint = .5+.5*cos(4.*arc+1.3*n.x-1.8*t);
    glint *= glint;
    float fan = lobe((d-.38-.12*blade)*3.7);
    float prism = fan*(.5+.5*cos(d*91.-slip*7.-phase*1.7));
    // As light grazes the acrylic, a second, narrower edge comes into
    // focus. Its curvature and dispersion vary with the viewing angle.
    float edge = d - .045 - .25*blade*blade - .04*slip;
    float glancing = lobe(edge/(.008 + .032*(1.-glint)));
    float echo = lobe((edge-.018-.035*glint)*190.);
    shadow += .38*lobe((edge+.035)*21.);
    vec3 color = mix(base, shade, saturate01(.11+.61*shadow+.28*(1.-slip)*fan));
    float light = .94*rim + .24*beam + reflected + .16*fan + .21*prism*glint;
    light += (.3+.55*glint)*glancing;
    color = mix(color,flare,saturate01(light*(.38+.55*blade+.26*kick+.23*abs(sweep))));
    color = mix(color,vec3(1.),saturate01((highlight+fringe+.20*rim*rim+.52*echo)*(.13+glint*.83+air*.41)));
    // The sound source stays under the record. The large logotype,
    // the controls and the seam into the transport are kept clean.
    float outside = smoothstep(.208,.394,abs(uv.y-.486));
    float clear = mix(smoothstep(.46,.615,uv.x),1.,outside);
    clear *= 1.-smoothstep(.78,.97,uv.y)*(1.-smoothstep(.06,.32,uv.x));
    float portrait = smoothstep(.105,.32,uv.y)*(1.-smoothstep(.62,.765,uv.y));
    float exposure = mix(.09+.91*clear, portrait, mobile);
    exposure *= smoothstep(0.,.082+.12*slip,uv.y);
    exposure *= reveal;
    // The deck is composited onto the CSS background with premultiplied alpha.
    gl_FragColor = vec4(color * exposure, exposure);
  }
`;

export function backdrop(scene) {
  const uniforms = {};
  for (const key of ['base', 'shade', 'flare', 'sound']) uniforms[key] = { value: new T.Vector3() };
  for (const key of ['scale', 'origin', 'pointer']) uniforms[key] = { value: new T.Vector2() };
  for (const key of ['t', 'sweep', 'pull', 'mobile']) uniforms[key] = { value: 0 };
  uniforms.reveal = { value: 1 };
  const material = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: T.NoBlending,
    vertexShader: `
      varying vec2 uvScreen;
      void main() {
        uvScreen = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: fragment,
  });
  const field = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  field.frustumCulled = false;
  field.renderOrder = -10;
  scene.add(field);
  let mean = 0,
    speed = 0;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return {
    resize(width, height, x, y, radius, small) {
      uniforms.scale.value.set(width / radius, height / radius);
      uniforms.origin.value.set(0.5 + x / width, 0.5 + y / height);
      uniforms.mobile.value = small ? 1 : 0;
    },
    setPaper(paper) {
      const { shadow, flare } = deckTheme(paper);
      uniforms.base.value.set(...rgb(paper));
      uniforms.shade.value.set(...rgb(shadow));
      uniforms.flare.value.set(...rgb(flare));
    },
    draw(dt, levels, { playing, px, py, drag, sweep, transition, reduced, live }) {
      field.visible = !live;
      if (live) return;
      const u = uniforms,
        a = u.sound.value;
      if (reduced) {
        a.set(0, 0, 0);
        u.reveal.value = 1;
        u.pointer.value.set(0, 0);
        u.pull.value = u.sweep.value = 0;
        return;
      }
      // The outgoing colours disappear before the print swaps (42%).
      // Ease back in once the incoming disc clears the screen edge.
      const fade = Math.min(1, transition < 0.42 ? 1 - transition / 0.38 : (transition - 0.42) / 0.42);
      const f = Math.max(0, fade);
      u.reveal.value = f * f * (3 - 2 * f);
      const bass = playing ? levels.low : 0;
      mean += (bass - mean) * (1 - Math.exp(-dt * 4));
      const hit = Math.min(1, Math.max(0, bass - mean - 0.02) * 3.7);
      a.x += (hit - a.x) * (1 - Math.exp(-dt * (hit > a.x ? 42 : 7)));
      a.y += ((playing ? Math.min(1, levels.high * 2.3) : 0) - a.y) * (1 - Math.exp(-dt * 14));
      a.z += ((playing ? levels.mid : 0) - a.z) * (1 - Math.exp(-dt * 7));
      speed += (0.52 + 1.3 * a.z + 1.6 * a.x + 0.32 * a.y - speed) * (1 - Math.exp(-dt * 5.5));
      u.t.value += dt * speed;
      u.pointer.value.set(px, py);
      u.pull.value += (drag - u.pull.value) * (1 - Math.exp(-dt * 15));
      u.sweep.value = sweep;
    },
  };
}
