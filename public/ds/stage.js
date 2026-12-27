// The 3D table: renderer, light, camera and pieces. Knows nothing about the games.
// One stage per page: mount(canvas), load(['hat', ...]), add pieces to `scene`, frame(...) a view.
// While something moves it draws one quick frame at a time; at rest it averages many soft-lit
// frames into a still picture and then stops drawing, so an idle page costs nothing.
import * as T from './three/three.module.min.js';
import {GLTFLoader} from './three/loaders/GLTFLoader.js';
import {RoomEnvironment} from './three/environments/RoomEnvironment.js';

export {T};
// Without a graphics card a browser draws 3D on the processor, and the whole page stutters. mount()
// refuses there, and draw() gives up where frames turn out very slow; the pages then show pictures.
// ?3d in the address draws anyway, for screenshots on machines without a graphics card.
const always = new URLSearchParams(location.search).has('3d');
export const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
export const C = {ink:'#1b1530', red:'#f2402b', yel:'#ffb80f', blu:'#3d39d6', grn:'#0b9a5e', pnk:'#ff7db3', sky:'#45bdff', ivo:'#fff3dc', vio:'#8b3df0', ora:'#ff8a1f'};

let canvas, renderer, canAdd = false, seen = true, stopped = false;
export const scene = new T.Scene();

const camera = new T.PerspectiveCamera(24, 1, .5, 300);
// A phone's screen is dense, its graphics chip weak and its battery small
const phone = matchMedia('(pointer:coarse)').matches;
const lamp = fine => {
  const l = new T.DirectionalLight('#fff', 1);
  l.castShadow = true; l.shadow.mapSize.setScalar(fine ? 2048 : 1024); l.shadow.bias = -.0005; l.shadow.normalBias = .02; l.shadow.radius = 5;
  Object.assign(l.shadow.camera, {near:1, far:90}); scene.add(l, l.target); return l;
};
const key = lamp(true), dome = lamp(!phone), hemi = new T.HemisphereLight('#fff', '#fff', 1);
dome.visible = false; scene.add(hemi);
export const light = {key:2.4, sky:1.32, keyC:new T.Color('#fff2de'), skyC:new T.Color('#eef2ff'), env:.27, dir:new T.Vector3(-6,11,4), ext:12, at:null}; // `at`: where the lamps point if not where the camera looks
export const floorC = new T.Color('#f7604f');
const floor = new T.Mesh(new T.PlaneGeometry(400,400), new T.MeshLambertMaterial());
floor.rotation.x = -Math.PI/2; floor.receiveShadow = true; scene.add(floor);

// ---------- materials and pieces ----------
const mats = {};
export function mat(c, o={}) {
  const k = c + JSON.stringify(o);
  return mats[k] ||= new T.MeshPhysicalMaterial({color:c, roughness:.34, clearcoat:.5, clearcoatRoughness:.18, ...o});
}
const NAMED = {
  gold:() => mat('#ffb52e', {metalness:1, roughness:.24, clearcoat:0, envMapIntensity:3.4}),
  glass:() => mat('#dff1ff', {roughness:.03, transparent:true, opacity:.26, clearcoat:1, clearcoatRoughness:0, envMapIntensity:4, depthWrite:false}),
  felt:() => mat('#2c2878', {roughness:1, clearcoat:0, sheen:.7, sheenColor:new T.Color('#8a86ff'), sheenRoughness:.6}),
  velvet:() => mat('#c4163c', {roughness:.95, clearcoat:0, sheen:1, sheenColor:new T.Color('#ff7d9a'), sheenRoughness:.4}),
  gemr:() => mat('#ff2d55', {roughness:.08, clearcoat:1}), gemb:() => mat('#2b6bff', {roughness:.08, clearcoat:1}), gemg:() => mat('#10c47a', {roughness:.08, clearcoat:1}),
  moon:() => mat('#ffe08a', {roughness:.5, clearcoat:.2, emissive:new T.Color('#ffc94a'), emissiveIntensity:.35}),
};

// Felt is drawn as thin see-through layers of fibres over the solid hat.
// `k` is the size of the mesh's own units (the files store squeezed coordinates).
function fuzz(mesh, k, layers=14, len=.034) {
  const m = mesh.material.clone(); m.color.set('#3a35a0');
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vB;varying float vH;`)
      .replace('#include <begin_vertex>', `vH=float(gl_InstanceID+1)/${layers}.;vB=position*${k.toFixed(6)};vec3 transformed=position+(normal*vH*${len}+vec3(0.,-.012,.006)*vH*vH)/${k.toFixed(6)};`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vB;varying float vH;
      float hh(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}`)
      .replace('#include <color_fragment>', `vec3 q=vB*62.;vec3 c=floor(q);float r=hh(c);if(vH>.25+.75*r||length(fract(q)-.5)>.78*(1.-vH*.62))discard;diffuseColor.rgb*=.5+.85*vH+.18*r;`);
  };
  const s = new T.InstancedMesh(mesh.geometry, m, layers), I = new T.Matrix4();
  for (let i=0; i<layers; i++) s.setMatrixAt(i, I);
  s.receiveShadow = true; s.raycast = () => {}; return s;
}
// Each piece is one file, /ds/pieces/<name>.glb: about 2 units wide (figures: 2 units tall),
// standing on y = 0, facing +z.
// Replace a file to replace the piece. Materials named as in C or NAMED get the site's colours;
// any other material (a model with its own textures) is left as it is.
const lib = {}; // name -> loaded model
export async function load(names) {
  const from = new GLTFLoader();
  // read a piece's own pictures as <img>: three.js would fetch() them, which the site's policy blocks
  from.register(parser => { parser.textureLoader = new T.TextureLoader(parser.options.manager); return { name: 'pictures' }; });
  await Promise.all(names.map(async n => { lib[n] ??= (await from.loadAsync(new URL(`./pieces/${n}.glb`, import.meta.url).href)).scene; }));
  if (stopped) throw new Error('drawing stopped while the pieces were loading');
}
/** A fresh copy of a piece. `paint` swaps named colours, e.g. {red:C.grn}. */
export function piece(name, paint={}, s=1) {
  const g = new T.Group(), src = lib[name].clone(true); g.add(src);
  const all = []; src.updateMatrixWorld(true); src.traverse(o => o.isMesh && all.push(o));
  for (const o of all) {
    const n = o.material.name; if (paint[n]) o.material = mat(paint[n]); else if (NAMED[n]) o.material = NAMED[n](); else if (C[n]) o.material = mat(C[n]);
    o.castShadow = n != 'glass'; o.receiveShadow = true;
    if (n == 'felt') o.add(fuzz(o, o.getWorldScale(new T.Vector3()).x));
  }
  g.scale.setScalar(s); return g;
}
export function slab(w, d, h, r, c, o={}) {
  const s = new T.Shape(), x=w/2, y=d/2, b=o.bevel??.09; r -= b;
  const X=x-b, Y=y-b; s.moveTo(-X+r,-Y); s.lineTo(X-r,-Y); s.quadraticCurveTo(X,-Y,X,-Y+r); s.lineTo(X,Y-r); s.quadraticCurveTo(X,Y,X-r,Y); s.lineTo(-X+r,Y); s.quadraticCurveTo(-X,Y,-X,Y-r); s.lineTo(-X,-Y+r); s.quadraticCurveTo(-X,-Y,-X+r,-Y);
  const g = new T.ExtrudeGeometry(s, {depth:h-2*b, bevelSize:b, bevelThickness:b, bevelSegments:5, curveSegments:14}); g.rotateX(-Math.PI/2); g.translate(0,b,0);
  const m = new T.Mesh(g, mat(c, {roughness:.8, clearcoat:0, ...o.mat})); m.castShadow = m.receiveShadow = true; return m;
}
export function disc(r, h, c, o={}) {
  const p = []; const b=.12; p.push([0,0],[r-b,0]); for (let i=0;i<=6;i++){const a=-Math.PI/2+i/6*Math.PI/2;p.push([r-b+b*Math.cos(a),b+b*Math.sin(a)])} for (let i=0;i<=6;i++){const a=i/6*Math.PI/2;p.push([r-b+b*Math.cos(a),h-b+b*Math.sin(a)])} p.push([0,h]);
  const m = new T.Mesh(new T.LatheGeometry(p.map(q => new T.Vector2(...q)), 120), mat(c, {roughness:.8, clearcoat:0, side:T.DoubleSide, ...o})); m.castShadow = m.receiveShadow = true; return m;
}
export function decal(w, h, px, draw) {
  const cv = document.createElement('canvas'); cv.width = Math.round(w*px); cv.height = Math.round(h*px); draw(cv.getContext('2d'), cv.width, cv.height);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 16;
  const m = new T.Mesh(new T.PlaneGeometry(w,h), new T.MeshStandardMaterial({map:t, transparent:true, roughness:.75, envMapIntensity:.4, polygonOffset:true, polygonOffsetFactor:-2}));
  m.rotation.x = -Math.PI/2; m.receiveShadow = true; m.raycast = () => {}; return m;
}
export const put = (o,x,y,z,ry=0,s,rx=0,rz=0) => { o.position.set(x,y,z); o.rotation.set(rx,ry,rz,'YXZ'); if (s) o.scale.setScalar(s); return o; };

// ---------- motion ----------
const tweens = new Set(); let dirty = true;
export const touch = () => { dirty = true; };
export const ease = {out:t => 1-(1-t)**3, io:t => t<.5?4*t**3:1-(-2*t+2)**3/2, back:t => 1+2.3*(t-1)**3+1.3*(t-1)**2, lin:t => t,
  bounce:t => { const n=7.5625,d=2.75; return t<1/d?n*t*t : t<2/d?n*(t-=1.5/d)*t+.75 : t<2.5/d?n*(t-=2.25/d)*t+.9375 : n*(t-=2.625/d)*t+.984375; }};
export const go = (ms, fn, e=ease.io, delay=0) => new Promise(done => {
  if (calm) { fn(1); touch(); return done(); }
  tweens.add({t0:performance.now()+delay, ms, fn, e, done});
});
export const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- camera: fits a box of the world into a rectangle of the page ----------
const cam = {pos:new T.Vector3(0,15,17), at:new T.Vector3(), ox:0, oy:0}, want = {pos:new T.Vector3(), at:new T.Vector3(), ox:0, oy:0};
let shot = null, first = true, fit = null, V3 = new T.Vector3();
const grown = new ResizeObserver(() => aim());   // a taller panel leaves less room: fit again
// The canvas's size, read when the camera is aimed: asking for it at every point would make the browser lay the page out again and again
let wide = 1, high = 1;
const box = () => { wide = canvas.clientWidth||1; high = canvas.clientHeight||1; return [wide, high]; };
/** Show `box` (two corners, in scene units) from direction `dir`, filling the element `el`, or what `rect()` returns.
 *  `fov` is the lens in degrees: a small one sees a wide row straight on. `dist` fixes the camera's distance instead and
 *  fits by the lens, so the view is the same picture at any size and a still one (stills/) lies exactly over it. `cut` goes there at once instead of gliding.
 *  `glide`: set off softly and arrive in about that many milliseconds, for a camera that follows a game. */
export function frame(s) { if (shot?.el != s.el) { grown.disconnect(); grown.observe(s.el); } shot = s; aim(); }
function aim() {
  if (!shot || !canvas) return;
  const [W,H]=box(), q=canvas.getBoundingClientRect(), e=shot.rect?.() ?? shot.el.getBoundingClientRect(), r={left:e.left-q.left,right:e.right-q.left,top:e.top-q.top,bottom:e.bottom-q.top,width:e.right-e.left,height:e.bottom-e.top}, [lo,hi]=shot.box, dir=new T.Vector3(...shot.dir).normalize();
  const at=new T.Vector3((lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])/2), k=camera.clone(); k.clearViewOffset(); k.fov=camera.fov=shot.fov||24; k.aspect=W/H; k.updateProjectionMatrix();
  const D=shot.dist, lens=x => { k.fov=camera.fov=x; k.updateProjectionMatrix(); }; let a=D?.2:2, b=D?120:200, B;
  for (let i=0;i<26;i++) {
    const m=(a+b)/2; if (D) lens(m); k.position.copy(at).addScaledVector(dir,D||m); k.lookAt(at); k.updateMatrixWorld(); B=[1e9,1e9,-1e9,-1e9];
    for (let j=0;j<8;j++) { V3.set(j&1?hi[0]:lo[0], j&2?hi[1]:lo[1], j&4?hi[2]:lo[2]).project(k); const x=(V3.x+1)/2*W, y=(1-V3.y)/2*H; B=[Math.min(B[0],x),Math.min(B[1],y),Math.max(B[2],x),Math.max(B[3],y)]; if (V3.z>1) B=[-1e9,-1e9,1e9,1e9]; }
    (B[2]-B[0]>r.width || B[3]-B[1]>r.height) ? a=m : b=m;
  }
  if (D) lens(b); want.pos.copy(at).addScaledVector(dir,D||b); want.at.copy(at);
  want.ox=(B[0]+B[2])/2-(r.left+r.right)/2; want.oy=(B[1]+B[3])/2-(r.top+r.bottom)/2;
  k.position.copy(want.pos); k.updateMatrixWorld(); fit=k;
  if (first || calm || shot.cut) { cam.pos.copy(want.pos); cam.at.copy(want.at); cam.ox=want.ox; cam.oy=want.oy; first=false; rest(); }
  touch();
}
/** Where a point of the scene is on the canvas, in CSS pixels. */
export const project = v => { V3.copy(v).project(camera); return [(V3.x+1)/2*wide, (1-V3.y)/2*high]; };
/** The same for where the camera is going, right after frame(). */
export const lands = v => { V3.copy(v).project(fit); return [(V3.x+1)/2*wide-want.ox, (1-V3.y)/2*high-want.oy]; };
// A damped spring for `glide`: it follows a goal that moves without a jolt, and never swings past it.
const speed = {pos:new T.Vector3(), at:new T.Vector3(), ox:0, oy:0}, J = new T.Vector3();
const rest = () => { speed.pos.set(0,0,0); speed.at.set(0,0,0); speed.ox=speed.oy=0; };
function spring(dt, ms) {
  const w=5/ms, e=Math.exp(-w*dt);
  for (const k of ['pos','at']) { const v=speed[k], c=cam[k].sub(want[k]); J.copy(v).addScaledVector(c,w); v.addScaledVector(J,-w*dt).multiplyScalar(e); c.addScaledVector(J,dt).multiplyScalar(e).add(want[k]); }
  for (const k of ['ox','oy']) { const c=cam[k]-want[k], j=speed[k]+c*w; speed[k]=(speed[k]-j*w*dt)*e; cam[k]=want[k]+(c+j*dt)*e; }
}
const ray = new T.Raycaster();
/** The object of `list` under a pointer event, or null. */
export function pick(e, list) {
  const q=canvas.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX-q.left)/q.width*2-1, 1-(e.clientY-q.top)/q.height*2), camera);
  let o = ray.intersectObjects(list, true)[0]?.object; while (o && !list.includes(o)) o = o.parent; return o || null;
}

// ---------- drawing: one quick frame while things move, then many soft ones averaged while they rest ----------
const half = {type:T.HalfFloatType}, live = new T.WebGLRenderTarget(4,4,{...half,samples:4}), one = new T.WebGLRenderTarget(4,4,half), sum = new T.WebGLRenderTarget(4,4,{type:T.FloatType, minFilter:T.NearestFilter, magFilter:T.NearestFilter, depthBuffer:false});
const qs = new T.Scene(), qc = new T.OrthographicCamera(-1,1,1,-1,0,1), vs = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}';
const addM = new T.ShaderMaterial({uniforms:{t:{value:one.texture}}, vertexShader:vs, fragmentShader:'uniform sampler2D t;varying vec2 v;void main(){gl_FragColor=vec4(min(texture2D(t,v).rgb,vec3(8.)),1.);}', blending:T.CustomBlending, blendSrc:T.OneFactor, blendDst:T.OneFactor, depthTest:false, depthWrite:false});
const outM = new T.ShaderMaterial({uniforms:{a:{value:live.texture}, b:{value:sum.texture}, k:{value:1}, m:{value:0}}, vertexShader:vs, depthTest:false, depthWrite:false, fragmentShader:`uniform sampler2D a,b;uniform float k,m;varying vec2 v;
  float h(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5);}
  void main(){vec3 c=texture2D(a,v).rgb;if(m>0.)c=mix(c,texture2D(b,v).rgb*k,m);float p=max(c.r,max(c.g,c.b));if(p>.78){float n=1.-.0484/(p+.22-.78);c=mix(c*n/p,vec3(n),1.-1./(.14*(p-n)+1.));}
  c=mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));gl_FragColor=vec4(c+(h(gl_FragCoord.xy)-.5)*.006,1.);}`});
const quad = new T.Mesh(new T.PlaneGeometry(2,2), outM); qs.add(quad);
const hal = (i,b) => { let f=1,r=0; while (i) { f/=b; r+=f*(i%b); i=Math.floor(i/b); } return r; };
// Smooth edges come from the soft frames on a phone, half as many are enough on its small screen,
// and the canvas stays under `MOST` pixels however wide the page makes it.
const N = phone ? 36 : 72, MOST = phone ? 2.6e6 : Infinity;
if (phone && devicePixelRatio>1.5) live.samples = 2;
let dpr = Math.min(devicePixelRatio||1, 2), scale = dpr, PW, PH, n = 0, slow = 0, crawl = 0, drew = false;
// How badly drawing crawls: very slow frames in a row add up, the slower the more, and one good frame
// clears it. Frames that prepare new shaders don't count, as those take long on any computer.
// Nor do frames drawn while nobody sees the page, or the first one after: some browsers hold those back on purpose.
let programs = 0, moved = false, away = document.hidden;
document.addEventListener('visibilitychange', () => { away = true; lastPoll = 0; });
function crawling(ms) { // `ms` since the frame before
  const p=renderer.info.programs.length, counts=drew && p==programs; programs=p;
  if (drew && !counts) return false;
  if (!counts || ms<=100) { crawl=0; moved=false; return false; }
  crawl+=Math.min(ms,400)/100; moved||=n==0; return crawl>=12 && !always;
}
// Changing the buffers can block on an unfinished frame. Apply the latest size
// in draw(), where the quick frame will fill the canvas in the same turn.
let resize = false;
function size() {
  resize = false;
  const [W,H]=box(); scale=Math.min(dpr, Math.sqrt(MOST/(W*H))); PW=Math.round(W*scale); PH=Math.round(H*scale); renderer.setSize(PW,PH,false);
  for (const t of [live,one,sum]) t.setSize(PW,PH); aim(); touch();
}
function place(jx=0, jy=0) {
  camera.aspect=PW/PH; camera.position.copy(cam.pos); camera.lookAt(cam.at);
  camera.setViewOffset(PW,PH,cam.ox*scale+jx,cam.oy*scale+jy,PW,PH); camera.updateMatrixWorld();
}
const sun = (l,v) => { const at=light.at||cam.at; l.target.position.copy(at); l.position.copy(v).normalize().multiplyScalar(40).add(at); const e=light.ext, c=l.shadow.camera; if (c.right!=e) { Object.assign(c,{left:-e,right:e,top:e,bottom:-e}); c.updateProjectionMatrix(); } };
// The page around the canvas has the floor's colour, so where no shadow falls the floor must come
// out as exactly that colour: undo the light that falls on it and the output's soft highlights.
const bright = new T.Color(), raw = new T.Color();
function under(c) {
  raw.copy(c);
  for (let i=0; i<12; i++) { const p=Math.max(raw.r,raw.g,raw.b); let q=[raw.r,raw.g,raw.b]; if (p>.78) { const n=1-.0484/(p+.22-.78), m=1-1/(.14*(p-n)+1); q=q.map(x => x*n/p*(1-m)+n*m); }
    raw.setRGB(raw.r*c.r/q[0], raw.g*c.g/q[1], raw.b*c.b/q[2], T.LinearSRGBColorSpace); }
  return raw;
}
function sheen(soft) {
  const k=light.dir.clone().normalize(); let a=0, b=0;
  if (soft) for (let i=0;i<N;i++) { const [x,z,,R]=sample(i); a+=k.y/Math.hypot(k.x+x,k.y,k.z+z); const y=Math.sqrt(1-R*R)+.08; b+=y/Math.hypot(R,y); }
  const K=light.key*(soft?a/N:k.y)/Math.PI, S=soft?light.sky*b/N/Math.PI:hemi.intensity/Math.PI;
  return bright.setRGB(light.keyC.r*K+light.skyC.r*S, light.keyC.g*K+light.skyC.g*S, light.keyC.b*K+light.skyC.b*S, T.LinearSRGBColorSpace);
}
// where the lamp and the sky stand for the i-th soft frame
const sample = i => { const a=hal(i+1,2), b=hal(i+1,3), c=hal(i+1,5), d=hal(i+1,7); return [(a-.5)*.3, (b-.5)*.3, d*Math.PI*2, Math.sqrt(c)*.97, a-.5, b-.5]; };
function lit(soft) {
  key.color.copy(light.keyC); key.intensity=light.key; scene.environmentIntensity=light.env;
  dome.visible=soft; hemi.visible=!soft; dome.color.copy(light.skyC); dome.intensity=light.sky;
  hemi.color.copy(light.skyC); hemi.groundColor.copy(light.skyC).lerp(floorC,.6).multiplyScalar(.5); hemi.intensity=light.sky*.6;
  { const f=under(floorC), g=sheen(soft); floor.material.color.setRGB(f.r/g.r, f.g/g.g, f.b/g.b, T.LinearSRGBColorSpace); } renderer.setClearColor(under(floorC),1);
}
export const onFrame = [];
let quiet = 0;
function quick() {
  n=0; lit(false); sun(key,light.dir); place(); for (const q of [...onFrame]) q();
  renderer.setRenderTarget(live); renderer.clear(); renderer.render(scene,camera);
  outM.uniforms.m.value=0; show();
}
/** Leave the graphics chip to the browser for a moment, while it scrolls the page. */
export const hold = (ms=180) => { quiet = performance.now()+ms; };
let last = 0, ticking = false;
const wake = () => { if (seen && canvas && !ticking) { ticking=true; last=performance.now(); requestAnimationFrame(loop); } };
let failed = null;
function stop(why) { seen=false; ticking=false; canvas=null; stopped=true; console.warn('3D stopped:', why); failed?.(); }
/** Called once if drawing breaks (a lost or broken graphics driver), so the page can go back to pictures. */
export const onFail = f => { failed = f; };
function loop(now) {
  try { draw(now); } catch (e) { stop(e.message); }
}
// Quick frames may overlap so the animation keeps pace with the screen. Check
// the oldest outstanding frame, or a new one every tick could hide a backlog.
// A resize or a soft frame always waits for the previous work to finish.
const pending = [];
let sentPrograms = null, lastPoll = 0, waitingSince = 0;
function drawing(now) {
  const gl = renderer.getContext();
  while (pending.length) {
    const { fence, sent, limit } = pending[0], late = performance.now() - sent > 100;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED) {
      // Count only continuous visible polling of the same late fence.
      // A gap in animation ticks can be sleep.
      if (late) {
        if (!lastPoll || now-lastPoll>1000 || document.hidden) waitingSince=now;
        lastPoll=now;
        if (now-waitingSince>=limit) throw new Error('frame never finished');
      }
      return resize || n>0 || late;
    }
    lastPoll=0;
    gl.deleteSync(fence); pending.shift();
    if (n>0 && late) return true; // give input a turn after a slow soft frame
  }
  return false;
}
function draw(now) {
  if (!seen) { ticking=false; lastPoll=0; return; }
  requestAnimationFrame(loop);
  if (drawing(now)) return;
  if (resize) size();
  const ms=now-last, dt=Math.min(ms,60), unseen=away; away=document.hidden; if (unseen || away) { crawl=0; moved=false; }
  const stuck=!unseen && !away && !pending.length && crawling(ms); last=now; drew=false;
  if (stuck) { // fewer pixels first; if that doesn't help, no 3D. The soft frames are only a finish: just leave them out
    if (moved && (dpr==1 || ms>300)) throw new Error('too slow here');
    if (moved) { dpr=1; size(); } else { canAdd=false; touch(); }
    crawl=0; moved=false;
  }
  for (const t of [...tweens]) { if (now<t.t0) continue; const p=Math.min(1,(now-t.t0)/t.ms); t.fn(t.e(p)); dirty=true; if (p==1) { tweens.delete(t); t.done(); } }
  const f=1-Math.exp(-dt/170), far=cam.pos.distanceTo(want.pos)+cam.at.distanceTo(want.at)+Math.abs(cam.ox-want.ox)/60+Math.abs(cam.oy-want.oy)/60;
  if (far>.004) {
    if (shot?.glide) spring(dt,shot.glide); else { cam.pos.lerp(want.pos,f); cam.at.lerp(want.at,f); cam.ox+=(want.ox-cam.ox)*f; cam.oy+=(want.oy-cam.oy)*f; }
    dirty=true;
  } else rest();
  if (!shot) return; // nothing to show yet
  if (dirty) {
    dirty=false; drew=true; quick();
    slow = unseen || away ? 0 : dt>34 ? slow+1 : Math.max(0,slow-2); if (slow>45 && dpr>1) { dpr=Math.max(1,dpr*.75); slow=0; resize=true; }
    return;
  }
  if (pending.length || !canAdd || n>=N || now<quiet) return;
  drew=true;
  if (!n) { renderer.setRenderTarget(sum); renderer.setClearColor(0,1); renderer.clear(); }
  lit(true); const K=light.dir.clone().normalize();
  const [x,z,P,R,jx,jy]=sample(n);
  sun(key,new T.Vector3(K.x+x,K.y,K.z+z)); sun(dome,new T.Vector3(R*Math.cos(P),Math.sqrt(1-R*R)+.08,R*Math.sin(P))); place(jx,jy);
  renderer.setRenderTarget(one); renderer.clear(); renderer.render(scene,camera);
  quad.material=addM; renderer.setRenderTarget(sum); renderer.render(qs,qc); n++;
  outM.uniforms.k.value=1/n; const s=Math.max(0,Math.min(1,(n-10)/(N-24))); outM.uniforms.m.value=s*s*(3-2*s); show();
}
function show() {
  quad.material=outM; renderer.setRenderTarget(null); renderer.render(qs,qc);
  const gl = renderer.getContext();
  // A new material or the first soft light can compile shaders even after warm().
  // Compare consecutive submissions here: quick frames can overlap before crawling() runs.
  const count = renderer.info.programs.length;
  const limit = sentPrograms === null ? Infinity : count !== sentPrograms ? 20000 : 5000;
  sentPrograms = count;
  pending.push({ fence: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0), sent: performance.now(), limit });
  gl.flush();
}
/** Prepares the shaders for what is in the scene, without freezing the page where the browser can do it on the side. */
export async function warm() {
  renderer.setRenderTarget(live);
  for (const soft of [true,false]) { lit(soft); await renderer.compileAsync(scene, camera); }
}
export const state = {get settled(){ return n>=N && !tweens.size; }};
/** Resolves when the picture is finished: nothing moves and the soft light is in. */
export const settled = () => new Promise(done => {
  const look = () => stopped || (sentPrograms !== null && !dirty && !tweens.size && !pending.length && (n>=N || !canAdd)) ? done() : requestAnimationFrame(look); look();
});
/** Start drawing on a canvas. Throws where the browser has no WebGL, or only a slow one without a graphics card. */
export function mount(el) {
  const context = el.getContext('webgl2', {alpha:false, antialias:false, powerPreference:'high-performance', failIfMajorPerformanceCaveat:!always});
  // some browsers don't admit it, so ask for the renderer's name too
  const name = context && String(context.getParameter(context.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER));
  if (!context || !always && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) throw new Error('no WebGL with a graphics card');
  renderer = new T.WebGLRenderer({canvas:el, context}); canvas = el;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.autoClear = false;
  scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
  const gl = renderer.getContext(); gl.getExtension('EXT_color_buffer_float'); canAdd = !!gl.getExtension('EXT_float_blend');
  el.addEventListener('webglcontextlost', () => stop('the graphics driver dropped the page'));
  new ResizeObserver(() => { resize=true; touch(); }).observe(el); size();
  new IntersectionObserver(all => { if (canvas) { seen = all.at(-1).isIntersecting; wake(); } }).observe(el); // on a busy page several come at once, the newest last
  wake();
}
