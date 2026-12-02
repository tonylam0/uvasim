import * as THREE from 'three';
import './style.css';
import { buildWorld, pointInRing } from './world.js';
import { Terrain } from './terrain.js';
import { buildGroundMap } from './groundmap.js';
import { Collider } from './collision.js';
import { Player } from './player.js';
import { Minimap } from './minimap.js';
import { Sky } from './sky.js';
import { project } from './geo.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------------- renderer ----------------
const MAX_DPR = Math.min(window.devicePixelRatio || 1, 2);
let dpr = Math.min(MAX_DPR, 1.5);
const renderer = new THREE.WebGLRenderer({
  canvas: $('game'),
  antialias: true,
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(dpr);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// Neutral keeps the saturated stylised palette (ACES washes colours out).
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, 1600);
const sky = new Sky(scene);
if (params.has('t')) sky.timeOverride = parseFloat(params.get('t'));

// Tight shadow box that follows the player (texel-snapped to stop shimmering).
const SHADOW_HALF = 55;
const sun = sky.sun;
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 400 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;

// ---------------- load world ----------------
const setStatus = (t) => ($('loading-status').textContent = t);
let data, terrain;
try {
  setStatus('Downloading Grounds…');
  // Both files are fetched in parallel (index.html also preloads them).
  const [w, t] = await Promise.all([fetch('/data/uva-world.json'), fetch('/data/uva-terrain.bin')]);
  if (!w.ok || !t.ok) throw new Error();
  [data, terrain] = await Promise.all([w.json(), t.arrayBuffer().then((b) => new Terrain(b))]);
} catch {
  setStatus('Missing map data. Run `npm run fetch-osm && npm run fetch-terrain`, then reload.');
  throw new Error('missing public/data files');
}
setStatus('Raising buildings…');
await new Promise((r) => setTimeout(r, 0)); // let the status paint
const groundMap = buildGroundMap(data, terrain, renderer);
const terrainChunks = terrain.build(scene, groundMap);
const world = buildWorld(data, scene, terrain);
const collider = new Collider(world.colliders);
const player = new Player(scene, collider, terrain);
const minimap = new Minimap($('minimap'), groundMap);

// Spawn on the Lawn between Pavilions VII and VIII, facing the Rotunda.
const lm = (n) => world.landmarks.find((l) => l.name === n);
const [pa, pb, rot] = [lm('Pavillion VII'), lm('Pavillion VIII'), lm('The Rotunda')];
const spawn = pa && pb ? { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 } : project(38.0342, -78.5034);
const face = rot ? Math.atan2(-(rot.x - spawn.x), -(rot.z - spawn.z)) : 0;
player.spawn(spawn.x, spawn.z, face);

setStatus('Compiling shaders…');
await renderer.compileAsync(scene, camera);
$('loading').classList.add('done');

// ---------------- input ----------------
const keys = new Set();
const input = { x: 0, z: 0, sprint: false, jumpPressed: false };
let camYaw = player.facing, camPitch = 0.28, camDist = 5.5, shoulder = 0.55;
let firstPerson = false;
let locked = false;

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Space') input.jumpPressed = true;
  if (e.code === 'KeyV') firstPerson = !firstPerson;
  if (e.code === 'KeyQ') shoulder = -shoulder;
  if (e.code === 'KeyY') minimap.northUp = !minimap.northUp;
  if (e.code === 'Backquote') $('fps').classList.toggle('show');
  if (e.code === 'KeyH') $('help').classList.toggle('show');
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const canvas = renderer.domElement;
$('play').addEventListener('click', () => canvas.requestPointerLock());
canvas.addEventListener('click', () => !locked && canvas.requestPointerLock());
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  $('overlay').classList.toggle('hidden', locked);
});
addEventListener('mousemove', (e) => {
  if (!locked) return;
  camYaw -= e.movementX * 0.0024;
  camPitch = THREE.MathUtils.clamp(camPitch + e.movementY * 0.0024, -0.9, 1.25);
});
addEventListener('wheel', (e) => {
  camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.006, 2.5, 14);
}, { passive: true });

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------- camera rig ----------------
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
const desired = new THREE.Vector3();
const look = new THREE.Vector3();
let armLen = camDist;

function updateCamera(dt) {
  // Smoothly follow the player's head (critically-damped-ish exponential).
  const follow = 1 - Math.exp(-18 * dt);
  look.set(player.pos.x, player.pos.y + 1.55, player.pos.z);
  camTarget.lerp(look, follow);

  const cp = Math.cos(camPitch), sp = Math.sin(camPitch);
  const sy = Math.sin(camYaw), cy = Math.cos(camYaw);
  if (firstPerson) {
    camera.position.set(player.pos.x, player.pos.y + 1.7, player.pos.z);
    camera.rotation.set(-camPitch, camYaw, 0, 'YXZ');
    player.root.visible = false;
    return;
  }
  player.root.visible = true;

  // Spring arm: march outward and stop before entering a building.
  const ox = sy * cp, oy = sp, oz = cy * cp;
  const sx = cy * shoulder, sz = -sy * shoulder; // shoulder offset (camera-right)
  let allowed = camDist;
  for (let d = 0.6; d <= camDist; d += 0.35) {
    const x = camTarget.x + ox * d + sx, y = camTarget.y + oy * d, z = camTarget.z + oz * d + sz;
    if (y < terrain.heightAt(x, z) + 0.3 || collider.blocked(x, z, y)) { allowed = Math.max(0.6, d - 0.4); break; }
  }
  // pull in fast, ease back out slowly
  armLen += (allowed - armLen) * (1 - Math.exp(-(allowed < armLen ? 30 : 4) * dt));
  desired.set(camTarget.x + ox * armLen + sx, camTarget.y + oy * armLen, camTarget.z + oz * armLen + sz);
  desired.y = Math.max(desired.y, terrain.heightAt(desired.x, desired.z) + 0.4);
  camPos.copy(desired);
  camera.position.copy(camPos);
  camera.lookAt(camTarget.x + sx, camTarget.y, camTarget.z + sz);
}

// ---------------- HUD ----------------
const clockEl = $('clock'), placeEl = $('place'), fpsEl = $('fps');
let hudT = 0, lastPlace = '';
function nearestPlace(x, z) {
  // Inside a named building/area wins; otherwise closest named building within 45 m.
  let best = null, bestD = 45 * 45;
  for (const l of world.landmarks) {
    const dx = l.x - x, dz = l.z - z;
    const d = dx * dx + dz * dz;
    if (d > 300 * 300) continue;
    if (pointInRing(x, z, l.ring)) return l.name;
    if (l.kind === 'building' && d < bestD) { bestD = d; best = l.name; }
  }
  return best || 'Central Grounds';
}

function updateHud(dt, frameMs) {
  hudT -= dt;
  if (hudT > 0) return;
  hudT = 0.25;
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const place = nearestPlace(player.pos.x, player.pos.z);
  if (place !== lastPlace) {
    placeEl.textContent = place;
    lastPlace = place;
  }
  fpsEl.textContent = `${Math.round(1000 / frameMs)} fps · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000) | 0}k tris · dpr ${dpr.toFixed(2)}`;
}

// ---------------- adaptive quality ----------------
// Keeps ~60 fps: lower DPR when frames are slow, raise it back when there's headroom.
let avgMs = 16.7, qualityT = 0;
function adaptQuality(dt, ms) {
  avgMs += (ms - avgMs) * 0.05;
  qualityT += dt;
  if (qualityT < 1.5) return;
  qualityT = 0;
  let next = dpr;
  if (avgMs > 21) next = Math.max(0.6, dpr - 0.15);
  else if (avgMs < 13 && dpr < MAX_DPR) next = Math.min(MAX_DPR, dpr + 0.1);
  if (next !== dpr) {
    dpr = next;
    renderer.setPixelRatio(dpr);
  }
}

// ---------------- loop ----------------
const lightDir = new THREE.Vector3();
let last = performance.now();
let frameMs = 16.7;

renderer.setAnimationLoop(() => {
  const now = performance.now();
  frameMs = now - last;
  const dt = Math.min(frameMs / 1000, 1 / 20); // clamp: no tunnelling after tab switch
  last = now;

  input.x = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  input.z = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
  input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

  player.update(dt, input, camYaw);
  input.jumpPressed = false;
  updateCamera(dt);

  // Sun/moon: below the horizon we keep a dim "moonlight" from above so the world stays readable.
  sky.update(camera);
  lightDir.copy(sky.sunDir);
  if (lightDir.y < 0.35) { lightDir.y = 0.35; }
  lightDir.normalize();
  const texel = (SHADOW_HALF * 2) / sun.shadow.mapSize.x;
  const fx = Math.round(player.pos.x / texel) * texel, fz = Math.round(player.pos.z / texel) * texel;
  sun.target.position.set(fx, player.pos.y, fz);
  sun.position.set(fx + lightDir.x * 150, player.pos.y + lightDir.y * 150, fz + lightDir.z * 150);

  minimap.draw(player.pos.x, player.pos.z, camYaw, player.facing);
  renderer.render(scene, camera);
  updateHud(dt, frameMs);
  adaptQuality(dt, frameMs);
});

if (params.has('debug')) $('fps').classList.add('show');
console.info(`[uvasim] ${data.buildings.length} buildings, ${world.treeCount} trees, ${world.drawables} building/tree groups, ${terrainChunks} terrain chunks, terrain ${terrain.cols}x${terrain.rows}`);
