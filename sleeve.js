// The turntable lives in a camera-facing orthographic scene, in CSS pixels.
import * as T from './vendor/three/three.module.min.js';
import { backdrop } from './backdrop.js';
import { reflection, samplePaper } from './paper.js';

const tau = 2 * Math.PI;

const vertex = `
  varying vec3 p, n;
  varying vec2 st;
  void main() {
    p = (modelViewMatrix * vec4(position,1.)).xyz;
    n = normalize(normalMatrix * normal);
    st = uv;
    gl_Position = projectionMatrix * vec4(p,1.);
  }
`;
const chrome = `
  varying vec3 p, n;
  varying vec2 st;
  uniform vec3 floorColor;
  uniform float t;
  float stripe(float a,float l,float w) {
    return smoothstep(0., w, l-abs(a));
  }
  void main(){
    vec3 v=normalize(vec3(-p.xy*.00022,1.));
    vec3 N=normalize(n);
    if (!gl_FrontFacing) N=-N;
    vec3 r=reflect(-v,N);
    float a = r.y*.78 + r.x*.32 - r.z*.24;
    a+=sin(7.*r.x+2.*r.y+t*.35)*.04;
    float b= r.x*.6 + r.y*.24 + r.z*.76;
    float d=abs(dot(N,v));
    vec3 cold=vec3(.62,.71,1.);
    vec3 metal=vec3(.023,.021,.037)+(.5+.5*cos(12.*a+2.))*vec3(.22,.221,.26);
    metal+=cold*stripe(a-.05,.34,.34)*.84;
    metal+=vec3(1.)*stripe(a-.03,.15,.069);
    metal+=cold*.7*stripe(a+.66,.16,.14);
    metal+=vec3(1.)*stripe(a+.65,.044,.025);
    metal+=vec3(.69,.63,.68)*stripe(a-.58,.16,.145);
    metal+=vec3(.86,.9,1.)*stripe(a-.53,.034,.023);
    metal+=vec3(.62,.6,.76)*stripe(b-.84,.09,.058);
    metal+=vec3(.89,.87,1.)*stripe(b+.81,.045,.04);
    metal*=1.-.84*stripe(a+.22,.04,.028);
    metal*=1.-.71*stripe(a-.26,.062,.04);
    float hot=smoothstep(.48,.8,-r.y+.14*r.z);
    hot=max(hot,.78*smoothstep(.2,.5,-b)*smoothstep(.63,.91,r.y));
    metal=mix(metal,floorColor*(1.-.5*pow(cos(9.*a),2.))+.12*vec3(.95,.83,1.),hot*.92);
    metal+=.58*cold*stripe(b-.45,.021,.015);
    metal+=.98*vec3(1.,.98,.94)*stripe(a+.47,.024,.017);
    metal=mix(metal,vec3(.76,.8,1.),.68*pow(1.-d,5.));
    metal+=.2*pow(.5+.5*cos(32.*a),8.)*cold;
    metal*=.85+.15*smoothstep(.15,.32,d);
    gl_FragColor=vec4(metal,1.);
  }
`;
// Print and laminate are two different spaces. The album turns underneath
// the light, while the reflection follows the actual tilt of the surface.
const printed = `
  varying vec2 st;
  varying vec3 n;
  uniform sampler2D artwork;
  uniform float spin;
  uniform float glint;
  float gl(float x, float width) { return exp(-x*x/(width*width)); }
  void main() {
    vec2 local=st*2.-1.;
    float r=length(local);
    float aa=max(fwidth(r),.0003);
    if(r<.123-aa) discard;
    float c=cos(spin),s=sin(spin);
    vec2 uv=.5+.5*mat2(c,-s,s,c)*local;
    vec3 ink=texture2D(artwork,uv).rgb;
    float a=atan(local.y,local.x)+glint;
    float x=dot(local,vec2(.89,-.455))+dot(n.xy,vec2(.6,-.5))+.3+glint;
    float gloss=.085*gl(x+.62,.26)+.047*gl(x+.465,.075)+.038*gl(x-.89,.33);
    vec3 printColor=ink+(1.-ink)*gloss*vec3(.87,.95,1.);
    printColor*=1.-.065*smoothstep(.935,1.,r);

    // Fine cut silver rim with a diffraction glint. No markings on the print.
    float gleam=.52+.25*cos(2.*a-.7)+.15*cos(5.*a)+.08*sin(9.*a);
    vec3 spectrum=.5+.5*cos(5.*a+vec3(0.,2.,4.)+150.*r);
    vec3 silver=mix(vec3(.30,.32,.38),vec3(1.),gleam)+.16*spectrum;
    float edge=smoothstep(.987-aa,.987+aa,r);
    vec3 col=mix(printColor,silver,edge);
    col+=gl(r-.994,max(.0025,aa*.62))*.39;
    col*=1.-.44*smoothstep(.996-aa,1.+aa,r);

    // The clear polycarbonate hub shows the live scene through it. Its
    // moulded inner and outer lips catch separate highlights as it tilts.
    float opacity=1.;
    if(r<.185+aa) {
      float flash=gl(sin(a+.65),.29)+.45*gl(sin(a-1.45),.42);
      float lip=gl(r-.128,max(.0045,aa*.7))+gl(r-.162,max(.0025,aa*.65));
      float lipEdge=gl(r-.135,max(.003,aa*.6))+gl(r-.168,max(.003,aa*.6));
      vec3 glass=mix(vec3(.80,.86,.94),silver,.6)+.36*lip+.24*flash;
      glass*=1.-.54*lipEdge;
      float clear=.22+.31*flash+.67*lip+.45*lipEdge;
      float outer=smoothstep(.17-aa,.17+aa,r);
      vec3 collar=silver+.32*gl(r-.177,max(.003,aa*.65));
      col=mix(glass,collar,outer);
      col=mix(col,printColor,smoothstep(.184-aa,.184+aa,r));
      opacity=mix(min(1.,clear),1.,outer)*smoothstep(.123-aa,.123+aa,r);
    }
    gl_FragColor=vec4(col,opacity);
  }
`;

// A full-size, track-specific screen print for files without embedded artwork.
// Stable title hashing keeps a record recognisable when revisiting a song.
export function poster(ctx, track) {
  const title = (track.title || 'SWAY').trim().toUpperCase();
  let seed = 2166136261;
  for (const ch of title) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619) >>> 0;
  const palettes = [
    ['#fff7bf', '#ff600e', '#fb1849', '#230c27'],
    ['#e9fc38', '#41f8ac', '#02adba', '#122447'],
    ['#ffe0f0', '#f988ea', '#a36fff', '#301285'],
    ['#b7fdff', '#529aff', '#1137ff', '#07164b'],
    ['#fdedbc', '#ff94a2', '#f04474', '#431037'],
    ['#fff344', '#e1ff03', '#61d73b', '#0a301c'],
  ];
  const [light, mid, hot, dark] = palettes[seed % palettes.length];
  const phase = ((seed >>> 8) % 360) * Math.PI / 180;
  ctx.save();
  ctx.translate(512, 512);
  ctx.rotate((seed & 1 ? -1 : 1) * (.08 + .13 * Math.sin(phase)**2));
  const bg = ctx.createRadialGradient(250 * Math.cos(phase), -230, 20, 0, -100, 820);
  bg.addColorStop(0, light);
  bg.addColorStop(.5, mid);
  bg.addColorStop(.85, hot);
  bg.addColorStop(1, dark);
  ctx.fillStyle = bg;
  ctx.fillRect(-740, -740, 1480, 1480);
  // A folded fan of coloured ribbons, with the waveform as its lower edge.
  for (let row = 0; row < 61; row++) {
    const f = row / 60;
    ctx.strokeStyle = row < 20 ? hot : row < 43 ? dark : light;
    ctx.lineWidth = 1.3 + 6.3 * Math.sin(f * Math.PI)**2;
    ctx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const u = i / 120, x = 1100 * u - 550;
      const y = -15 + f * 470 + 93 * Math.sin(u * 7.7 + phase + 5 * f)
        + 81 * Math.sin(6 * u + phase - f * 3) + (track.waveform?.[i] || 0) * 46;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.fillStyle = ctx.strokeStyle = dark;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 215px "Helvetica Neue", Arial, sans-serif';
  const chars = [...title];
  const line = chars.length > 19 ? chars.slice(0, 18).join('') + '…' : title;
  ctx.save();
  ctx.translate(0, -213);
  ctx.transform(1, 0, -.17, 1, 0, 0);
  ctx.scale(Math.min(1.4, 684 / Math.max(1,ctx.measureText(line).width)), 1.12);
  ctx.lineWidth = 8;
  ctx.strokeText(line, 0, 0);
  ctx.fillText(line, 0, 0);
  ctx.restore();
  ctx.font = 'bold 23px "Courier New", monospace';
  ctx.fillText('S W A Y    /    ' + (track.bpm ? Math.round(track.bpm) + ' BPM' : 'STEREO'), 0, -354);
  ctx.restore();
}

function texture(data, image) {
  const canvas = document.createElement('canvas');
  const size = image ? Math.min(2048, image.naturalWidth, image.naturalHeight) : 1024;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (image) {
    const w = image.naturalWidth, h = image.naturalHeight, side = Math.min(w,h);
    ctx.fillStyle = data.ink || '#efefef';
    ctx.fillRect(0,0,size,size);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (w-side)/2, (h-side)/2, side, side, 0, 0, size, size);
  } else poster(ctx, data);
  // Shader outputs display colours directly. CanvasTexture flips Y on upload.
  const map = new T.CanvasTexture(canvas);
  map.anisotropy = 4;
  return map;
}
// A contoured tube follows a spiral, widening outside the disc and curling off its rim.
function flow(kind, material) {
  const isArc = kind < 2;
  const uCount = 192,
    vCount = 48;
  const geo = new T.BufferGeometry();
  const verts = new Float32Array((uCount + 1) * (vCount + 1) * 3);
  const idx = [];
  for (let i = 0; i < uCount; i++)
    for (let j = 0; j < vCount; j++) {
      const q = i * (vCount + 1) + j;
      idx.push(q, q + 1, q + vCount + 1, q + 1, q + vCount + 2, q + vCount + 1);
    }
  geo.setIndex(idx);
  geo.setAttribute('position', new T.BufferAttribute(verts, 3));
  const mesh = new T.Mesh(geo, material);
  mesh.frustumCulled = false;
  const sn = Math.sin,
    cs = Math.cos;
  const th = new Float32Array(vCount + 1);
  for (let k = 0; k <= vCount; k++) th[k] = (tau * k) / vCount;
  mesh.userData.shape = (t, small) => {
    let m = 0;
    for (let i = 0; i <= uCount; i++) {
      const f = i / uCount;
      const s = kind % 2 ? Math.PI : 0;
      const a = -3.44 + f * 4.01 + s;
      const b = f * 5.1 + t * 0.32 + s;
      const l = Math.max(0, f - 0.665);
      const tail = l * l * (small ? 7.2 : 12);
      const thickness =
        (0.174 + 0.034 * cs(3 * b) + 0.07 * sn(1.9 * b)) *
        (isArc ? 1 : 0.32) * (small ? 0.87 : 1) * Math.min(1, 0.0002 + f * 7);
      const g = -0.245 + 0.12 * sn(1.8 * b + s) + 0.095 * sn(f * 14 + t * 0.6) + (kind % 2 ? 0.05 : -0.035);
      const base = 1.05 + 0.054 * cs(b * 3.2) + tail * 0.75;
      const rad = base + (isArc ? 0 : 0.155 + 0.18 * sn(b * 2));
      const z = g + (isArc ? 0 : 0.045 + 0.12 * sn(3 * b)) + (kind === 1 && !small ? -0.38 : 0.55) * tail;
      const twist = f * 5.6 + t * 0.25;
      for (let j = 0; j <= vCount; j++) {
        const v = th[j];
        const warp =
          1 + 0.16 * sn(3 * v + twist * 2) + 0.085 * sn(4 * v - 2 * twist) + 0.07 * sn(6 * v + twist);
        const x = cs(v) * warp * thickness * (1 + tail * 0.5),
          y = sn(v) * warp * thickness * (1.47 + 0.4 * sn(b));
        const radius = rad + cs(twist) * x + sn(twist) * y;
        const X = radius * cs(a) + tail * 0.41 * cs(s);
        const Y = radius * sn(a) - tail * (small ? 1.35 * cs(s) : 0.82);
        const Z = z - sn(twist) * x + cs(twist) * y;
        // A tilted disc projects a height Z inward by up to Z * tan(tilt).
        // Ease the liquid underneath the central print, leaving a raised lip
        // over the outer 13% and room for the curl beyond the record.
        const lip = 0.52 * (Math.sqrt(X * X + Y * Y) - 0.87);
        const blend = Math.max(0, 1 - Math.abs(Z - lip) / 0.06);
        verts[m++] = X;
        verts[m++] = Y;
        verts[m++] = Math.min(Z, lip) - 0.015 * blend * blend;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    const normals = geo.attributes.normal;
    for (let i = 0; i <= uCount; i++) {
      const q = i * (vCount + 1);
      for (let j = 0; j < 3; j++) {
        const m1 = q * 3 + j,
          m2 = m1 + vCount * 3;
        normals.array[m1] = normals.array[m2] = (normals.array[m1] + normals.array[m2]) * 0.5;
      }
    }
  };
  return mesh;
}
export function sleeve(canvas, track, onPaper) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 5000);
  camera.position.z = 2000;
  const shell = new T.Group(),
    disc = new T.Group();
  const light = backdrop(scene);
  scene.add(shell);
  shell.add(disc);
  const shiny = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: chrome,
    uniforms: { t: { value: 0 }, floorColor: { value: new T.Vector3(1, 0.29, 0.045) } },
    side: T.DoubleSide,
  });
  const face = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: printed,
    uniforms: { spin: { value: 0 }, glint: { value: 0 }, artwork: { value: null } },
    transparent: true,
    depthWrite: false,
  });
  disc.add(new T.Mesh(new T.CircleGeometry(1, 384), face));
  // Real extruded side walls on the outer edge and centre bore.
  for (const r of [1, 0.123]) {
    const edge = new T.Mesh(new T.CylinderGeometry(r, r, 0.021, r === 1 ? 360 : 128, 1, true), shiny);
    edge.rotation.x = Math.PI / 2;
    edge.position.z = -0.0105;
    disc.add(edge);
  }
  const flows = [0, 1, 2].map((k) => flow(k, shiny));
  flows.forEach((m) => shell.add(m));
  let width, height, radius, x, y, small;
  const resize = () => {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    camera.left = -width * 0.5;
    camera.right = width * 0.5;
    camera.top = height * 0.5;
    camera.bottom = -height * 0.5;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    small = width < 760 && (window.innerHeight > 530 || window.innerHeight > width);
    x = small ? 0 : width * 0.241;
    y = small ? -height * 0.056 : height * 0.008;
    radius = small ? Math.min(width * 0.438, height * 0.235) : Math.min(width * 0.228, height * 0.495);
    if (small) {
      const caption = canvas.parentElement?.querySelector('.intro p');
      const controls = canvas.parentElement?.querySelector('#switch');
      if (caption?.offsetHeight && controls?.offsetHeight) {
        const top = caption.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
        const bottom = controls.getBoundingClientRect().top - canvas.getBoundingClientRect().top;
        if (bottom > top + 80) {
          // Leave space under the tilted disc for the deeper chrome loop.
          radius = Math.min(width * 0.438, (bottom - top) * 0.4);
          y = height / 2 - (top + (bottom - top) * 0.48);
        }
      }
    }
    light.resize(width, height, x, y, radius, small);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();
  let mx = 0,
    my = 0,
    px = 0,
    py = 0,
    changeStart = -5000,
    direction = 1,
    time = 0,
    last = -1,
    spin = 0,
    drag = 0,
    prevShape = -1,
    activeTrack = track;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Start decoding on selection, but only replace the outgoing face at the
  // midpoint of its slide. A late decode can never paint a different album.
  let request;
  function paint() {
    const current = request;
    if (current.data !== track) return;
    const old = face.uniforms.artwork.value;
    face.uniforms.artwork.value = texture(track, current.image);
    old?.dispose();
    // For imports, sample the exact square crop already used by the disc.
    // Wait for the actual image rather than sampling its placeholder.
    if (track.file && (!current.url || current.image) && track.sampled !== current.url) {
      track.paper = samplePaper(face.uniforms.artwork.value.image, track.paper);
      track.sampled = current.url;
      onPaper?.(track);
    }
    light.setPaper(track.paper);
    shiny.uniforms.floorColor.value.set(...reflection(track.paper));
  }
  function prepare(data) {
    const url = data.cover || '';
    const current = request = { data, url };
    if (!url) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (request !== current || data.cover !== url || !img.naturalWidth || !img.naturalHeight) return;
      current.image = img;
      paint();
    };
    // Only local and blob covers are supplied. If decoding fails the print
    // remains the generated artwork for this song.
    img.src = url;
  }
  function swapPrint() {
    track = activeTrack;
    spin = 0;
    paint();
  }
  prepare(track);
  paint();
  return {
    move(u, v) {
      mx = u;
      my = v;
    },
    drag(value) {
      drag = value;
    },
    change(next, dir = 1) {
      direction = dir;
      changeStart = performance.now();
      activeTrack = next;
      prepare(next);
      if (reduce || activeTrack === track) swapPrint();
    },
    refresh(data = activeTrack) {
      if (data !== activeTrack) return;
      if (request.url === (data.cover || '') && request.url) return;
      prepare(data);
      paint();
    },
    draw(now, playing, levels, live) {
      if (!width || !height) return;
      const dt = Math.min(0.05, (now - last) * 0.001);
      last = now;
      if (!reduce) {
        time += dt;
        // Keep the art upright at rest. Let playback turn the actual print.
        spin += playing ? dt * 1.35 : -Math.atan2(Math.sin(spin), Math.cos(spin)) * dt * 2.4;
      }
      px += (mx - px) * 0.076;
      py += (my - py) * 0.076;
      const f = reduce ? 1 : Math.max(0, Math.min(1, (now - changeStart) / 800));
      if (f >= 0.42 && activeTrack !== track) swapPrint();
      const exit = f < 0.42,
        q = exit ? f / 0.42 : (1 - f) / 0.58;
      const swap = Math.pow(Math.max(0, q), 2.3);
      const u = exit ? -swap : swap;
      shell.position.set(x, y, 0);
      shell.scale.setScalar(radius * (1 + 0.011 * levels.low));
      shell.rotation.order = 'ZXY';
      shell.rotation.x = (small ? -0.76 : -0.97) + 0.048 * Math.sin(time * 0.62) + py * 0.14;
      shell.rotation.z = (small ? 0.45 : 0.585) + 0.031 * Math.cos(time * 0.4) + px * 0.063;
      disc.position.set(direction * u * 2.32 + drag * 0.52, 0, swap * 0.76 + 0.046 * Math.abs(drag));
      disc.rotation.x = swap * 0.67;
      disc.rotation.y = direction * u * 0.37 + drag * 0.24;
      // Compensate for the foreshortened Y axis so the title rests level.
      const upright = Math.atan2(
        Math.sin(shell.rotation.z),
        Math.cos(shell.rotation.z) * Math.cos(shell.rotation.x)
      );
      face.uniforms.spin.value = spin - upright + drag * 1.7 + 2 * direction * u;
      face.uniforms.glint.value = px * 0.23 + drag * 0.33 + 0.055 * Math.sin(time * 0.97);
      shiny.uniforms.t.value = time;
      if (now - prevShape > 40 || prevShape < 0) {
        flows.forEach((m) => m.userData.shape(time, small));
        prevShape = now;
      }
      light.draw(dt, levels, {
        playing, px, py, drag, sweep: direction * u, transition: f, reduced: reduce, live,
      });
      renderer.render(scene, camera);
    },
  };
}
