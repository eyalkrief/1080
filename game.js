import * as THREE from 'three';
import { Terrain, SURFACE } from './terrain.js?v=3';
import { snowMaterial, Spray, Trail, SKY, SUN } from './fx.js?v=3';

const DT = 1 / 60, G = 9.81, V = () => new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const clamp = THREE.MathUtils.clamp, $ = id => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
const canvas = renderer.domElement; document.body.prepend(canvas);
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY); scene.fog = new THREE.Fog(SKY, 90, 245);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4); sun.position.copy(SUN);
scene.add(sun, new THREE.HemisphereLight(0xcfe4ff, 0x445577, 1.2));
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 300);
const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
addEventListener('resize', resize); resize();

const terrain = new Terrain(scene, snowMaterial(), 7), ground = Terrain.createSample(), cols = new Array(176).fill(null);
const spray = new Spray(scene), trail = new Trail(scene, terrain);

// rider
const root = new THREE.Group(), pivot = new THREE.Group(), body = new THREE.Group();
pivot.position.y = 0.8; pivot.rotation.order = 'YXZ'; body.position.y = -0.8;
root.add(pivot); pivot.add(body); scene.add(root);
const part = (w, h, d, color, x, y, z, rz = 0, rx = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.position.set(x, y, z); m.rotation.set(rx, 0, rz); body.add(m); return m;
};
part(0.34, 0.06, 1.65, 0xff3b1f, 0, 0.05, 0);                      // board
for (const s of [-1, 1]) {
  part(0.2, 0.62, 0.22, 0x182238, 0, 0.4, s * 0.28, 0, -s * 0.28);  // legs
  part(0.13, 0.62, 0.13, 0xffc21a, 0, 1.08, s * 0.42, 0, s * 1.0);  // arms
}
part(0.34, 0.62, 0.48, 0xffc21a, 0.02, 0.98, 0);                    // torso
part(0.28, 0.28, 0.28, 0x111827, 0, 1.46, 0);                       // helmet
for (const m of body.children.slice(1)) {              // open stance, readable from behind
  m.position.applyAxisAngle(UP, 0.6); m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.6));
}
const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.65, 16).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x102550, transparent: true, opacity: 0.35, depthWrite: false }));
scene.add(shadow);

// input
const key = {}, touch = { id: null, x: 0, y: 0, x0: 0, y0: 0 },
  airTouch = { id: null, x: 0, y: 0, x0: 0, y0: 0 };
let charge = 0, ollie = false;
const release = () => { if (charge > 0.12 && !air) ollie = true; };
addEventListener('pointerdown', e => {
  if (e.target.id === 'reset') return;
  const slot = touch.id === null ? touch : airTouch.id === null ? airTouch : null;
  if (!slot) return;
  Object.assign(slot, { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
  if (slot === touch) charge = 0.001;
  if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
});
addEventListener('pointermove', e => {
  const slot = e.pointerId === touch.id ? touch : e.pointerId === airTouch.id ? airTouch : null;
  if (slot) { slot.x = e.clientX; slot.y = e.clientY; }
});
addEventListener('pointerup', e => {
  if (e.pointerId === touch.id) { release(); touch.id = null; }
  else if (e.pointerId === airTouch.id) airTouch.id = null;
});
const drop = () => {
  touch.id = airTouch.id = null; charge = 0; ollie = false;
  for (const k in key) key[k] = false;
};
addEventListener('pointercancel', e => {
  if (e.pointerId === touch.id || e.pointerId === airTouch.id) drop();
});
addEventListener('blur', drop);
document.addEventListener('visibilitychange', () => { if (document.hidden) drop(); });
addEventListener('keydown', e => { key[e.code] = true; if (e.code === 'Space' && !e.repeat) charge = 0.001; if (e.code === 'KeyR') reset(); });
addEventListener('keyup', e => { key[e.code] = false; if (e.code === 'Space') release(); });

// solver
const p = V(), prev = V(), vel = V(), n = V(), f = V(), r = V(), tmp = V(), draw = V(),
  airNormal = new THREE.Vector3(0, 1, 0), airQ = new THREE.Quaternion();
let heading, edge, air, spin, flip, grab, climb, score, crash, safe, shake = 0, msgT = 0, lastType = 0;
const say = t => { $('msg').textContent = t; msgT = 1.5; };
function reset() {
  drop();
  terrain.update(-3, true); terrain.sample(0, -3, ground);
  p.set(0, ground.h, -3); prev.copy(p); vel.set(0, -2, -7);
  heading = edge = spin = flip = grab = climb = score = crash = 0; safe = 1; air = false;
  charge = 0; ollie = false; trail.lift(); camera.position.set(0, ground.h + 3.5, 4);
}
$('reset').onclick = reset;

const axis = (neg, pos) => (key[pos] ? 1 : 0) - (key[neg] ? 1 : 0);
const takeoff = vy => {
  air = true; airNormal.copy(n); vel.y = vy; grab = 0; trail.lift();
  touch.x0 = touch.x; touch.y0 = touch.y;   // a held carve must not become a spin
};
function fall(msg) { crash = 1.3; air = false; spin = flip = 0; shake = 0.6; trail.lift(); say(msg); }

function step() {
  prev.copy(p); safe -= DT;
  if (crash > 0) {
    crash -= DT; vel.multiplyScalar(0.93); p.addScaledVector(vel, DT);
    terrain.sample(p.x, p.z, ground); p.y = ground.h;
    if (crash <= 0) { safe = 1.5; vel.set(0, -1, -6); heading = 0; }
    return;
  }
  const held = touch.id !== null;
  let ix = clamp(held ? (touch.x - touch.x0) / 70 : axis('ArrowLeft', 'ArrowRight'), -1, 1);
  let iy = clamp(held ? (touch.y - touch.y0) / 70 : axis('ArrowDown', 'ArrowUp'), -1, 1);
  if (air && airTouch.id !== null) {
    ix = clamp(ix + (airTouch.x - airTouch.x0) / 110, -1, 1);
    iy = clamp(iy + (airTouch.y - airTouch.y0) / 110, -1, 1);
  }
  if (charge > 0 && (held || key.Space)) charge = Math.min(1, charge + DT);
  if (!air) {
    terrain.sample(p.x, p.z, ground); n.copy(ground.normal); lastType = ground.surfaceType;
    edge += (ix - edge) * 0.2;
    heading = clamp(heading + edge * 1.9 * (1 - 0.4 * ground.ice) * DT, -1.5, 1.5);
    f.set(Math.sin(heading), 0, -Math.cos(heading)).addScaledVector(n, -f.dot(n)).normalize();
    r.crossVectors(f, n).normalize();
    vel.y -= G * DT; vel.addScaledVector(n, -vel.dot(n));
    let vf = vel.dot(f);
    const vs = vel.dot(r), kept = vs * Math.exp(-(5 + 6 * Math.abs(edge)) * (1 - 0.7 * ground.ice) * DT);
    vf += Math.abs(vs - kept) * 0.5 * Math.abs(edge);                // carving keeps speed
    vf -= (ground.friction * G * Math.sign(vf) + 0.0045 * vf * Math.abs(vf)) * DT;
    if (vf < 4) vf += 4 * DT;
    vel.copy(f).multiplyScalar(vf).addScaledVector(r, kept);
    const y0 = p.y; p.addScaledVector(vel, DT);
    terrain.sample(p.x, p.z, ground);
    const ballistic = y0 + climb * DT - G * DT * DT;
    if (ollie) { p.y = Math.max(ballistic, ground.h) + 0.05; takeoff(climb + 3.5 + 2.5 * charge); }
    else if (ground.h < ballistic - 0.05) { p.y = ballistic; takeoff(climb + (lastType === SURFACE.KICKER ? 2.5 : 0)); }
    else { p.y = ground.h; climb += ((p.y - y0) / DT - climb) * 0.35; }
    if (ollie) charge = 0;
    ollie = false;
  } else {
    ollie = false; charge = 0;
    vel.y -= G * DT; p.addScaledVector(vel, DT);
    spin += ix * 7.5 * DT; flip -= iy * 6 * DT;
    if ((held && Math.abs(ix) < 0.25 && Math.abs(iy) < 0.25) || key.KeyG) grab += DT;
    terrain.sample(p.x, p.z, ground);
    if (p.y <= ground.h) {
      p.y = ground.h; air = false; climb = vel.y;
      const impact = -vel.dot(ground.normal), turn = Math.PI * 2;
      const se = Math.abs(spin - Math.round(spin / Math.PI) * Math.PI), fe = Math.abs(flip - Math.round(flip / turn) * turn);
      landingEuler.set(flip, -(heading + spin), -edge * 0.55, 'YXZ');
      airQ.setFromUnitVectors(UP, airNormal);
      landingUp.set(0, 1, 0).applyQuaternion(landingQ.setFromEuler(landingEuler).premultiply(airQ));
      const boardError = landingUp.angleTo(ground.normal);
      shake = clamp(impact / 30, 0, 0.5);
      if (se > 1.1 || fe > 1.1 || impact > 18 || boardError > 0.9) fall('BAIL');
      else if (se > 0.6 || fe > 0.6 || boardError > 0.48) { vel.multiplyScalar(0.6); say('SKETCHY'); }
      else {
        const deg = Math.round(Math.abs(spin) / Math.PI) * 180, flips = Math.round(Math.abs(flip) / turn);
        const pts = deg + flips * 500 + Math.round(grab * 300);
        if (pts > 0) { score += pts; say(`${deg ? deg + ' ' : ''}${flips ? 'FLIP ' : ''}${grab > 0.15 ? 'GRAB ' : ''}+${pts}`); }
      }
      spin = flip = 0;
    }
  }
  if (Math.abs(p.x) > 30) { p.x = clamp(p.x, -30, 30); vel.x = 0; }
  const count = terrain.collidersAt(p.z, cols, 2);
  for (let i = 0; i < count && safe <= 0 && crash <= 0; i++) {
    const c = cols[i];
    if (c.r < 0.2) continue;                                        // gate and marker poles
    if (Math.hypot(c.x - p.x, c.z - p.z) < c.r + 0.35 && p.y - terrain.renderHeight(c.x, c.z) < c.r + 0.3) {
      vel.multiplyScalar(0.3); p.y = terrain.renderHeight(p.x, p.z); fall('CRASH');
    }
  }
}

function view(dt, a, time) {
  draw.lerpVectors(prev, p, a); root.position.copy(draw);
  terrain.sample(draw.x, draw.z, ground);
  root.quaternion.slerp(tmpQ.setFromUnitVectors(UP, air ? airNormal : ground.normal), 1 - Math.exp(-14 * dt));
  pivot.rotation.set(crash > 0 ? crash * 9 : flip, -(heading + spin), crash > 0 ? 1.3 : -edge * 0.55);
  body.scale.y = grab > 0 && air ? 0.75 : 1 - 0.25 * charge;
  shadow.position.set(draw.x, ground.h + 0.06, draw.z);
  shadow.quaternion.setFromUnitVectors(UP, ground.normal);
  const speed = vel.length();
  if (!air && crash <= 0) {
    trail.push(draw.x, draw.z, heading, 0.3 + Math.abs(edge) * 0.4);
    if (speed > 5) {
      r.set(Math.cos(heading), 0, Math.sin(heading));
      tmp.copy(vel).multiplyScalar(0.55).addScaledVector(r, -edge * 7); tmp.y += 1.5;
      spray.emit(draw, tmp, 2 + Math.round(Math.abs(edge) * 9), time);
    }
  }
  tmp.set(draw.x - Math.sin(heading) * 5.5, draw.y + 2.7, draw.z + Math.cos(heading) * 5.5);
  tmp.y = Math.max(tmp.y, terrain.renderHeight(tmp.x, tmp.z) + 1.2);
  camera.position.lerp(tmp, 1 - Math.exp(-9 * dt));
  camera.position.x += (Math.random() - 0.5) * shake; camera.position.y += (Math.random() - 0.5) * shake;
  shake *= Math.exp(-7 * dt);
  camera.lookAt(draw.x + Math.sin(heading) * 4, draw.y + 0.6, draw.z - Math.cos(heading) * 4);
  camera.fov += (clamp(60 + speed * 1.1, 60, 90) - camera.fov) * 0.08; camera.updateProjectionMatrix();
  spray.mat.uniforms.uTime.value = time; spray.mat.uniforms.uScale.value = canvas.height / 2;
}
const tmpQ = new THREE.Quaternion(), landingQ = new THREE.Quaternion(),
  landingUp = new THREE.Vector3(), landingEuler = new THREE.Euler(0, 0, 0, 'YXZ');

let last, acc = 0, time = 0;
const frame = now => {
  const dt = last ? Math.min((now - last) / 1000, 0.1) : 0; last = now;
  acc += dt; time += dt;
  while (acc >= DT) { step(); acc -= DT; }
  terrain.update(p.z);
  view(dt, acc / DT, time);
  msgT -= dt; if (msgT <= 0) $('msg').textContent = '';
  $('kmh').textContent = `${Math.round(vel.length() * 3.6)} km/h`;
  $('score').textContent = `${crash > 0 ? 'CRASH' : air ? 'AIR' : 'RIDE'} · ${score}`;
  renderer.render(scene, camera);
};
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); drop(); renderer.setAnimationLoop(null); });
canvas.addEventListener('webglcontextrestored', () => { last = undefined; acc = 0; renderer.setAnimationLoop(frame); });
reset(); renderer.setAnimationLoop(frame);
