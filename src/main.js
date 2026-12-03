import * as THREE from 'three';
import '@fontsource-variable/inter';
import '@fontsource/libre-caslon-text/400.css';
import '@fontsource/libre-caslon-text/400-italic.css';
import './style.css';
import { buildWorld, pointInRing } from './world.js';
import { Terrain } from './terrain.js';
import { buildGroundMap } from './groundmap.js';
import { Collider } from './collision.js';
import { Player } from './player.js';
import { loadCharacterModel } from './character-model.js';
import { Minimap } from './minimap.js';
import { FullMap } from './fullmap.js';
import { OfficialMap } from './officialmap.js';
import { Sky } from './sky.js';
import { project } from './geo.js';
import { buildGrass } from './grass.js';
import { shared } from './materials.js';
import { EffectComposer, RenderPass, EffectPass, SMAAEffect, ToneMappingEffect, ToneMappingMode, BloomEffect, HueSaturationEffect, BrightnessContrastEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { GisDebug } from './debug/gisdebug.js';
import { applyStyle, StyleGradeEffect, AtmosphereEffect } from './style/stylize.js';
import { Dust } from './fx.js';
import { runInspection, manualCapture } from './inspect/inspector.js';
import { updateWater } from './water.js';
import { runChecks } from './inspect/checks.js';

applyStyle(); // before any material compiles
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const INSPECT = params.has('inspect');
if (INSPECT) params.set('shot', '');

// ---------------- renderer ----------------
const MAX_DPR = Math.min(window.devicePixelRatio || 1, 2);
let dpr = Math.min(MAX_DPR, 1.5);
const renderer = new THREE.WebGLRenderer({
  canvas: $('game'),
  antialias: false, // SMAA in the post chain instead (MSAA + AO depth don't mix well)
  preserveDrawingBuffer: params.has('shot'),
  powerPreference: 'high-performance',
  stencil: false,
});
renderer.setPixelRatio(dpr);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft was removed in r18x; PCF is now soft-filtered
// Tone mapping happens in the post chain (AgX: filmic highlight roll-off, natural colour).
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
// Narrower lens than an FPS: buildings keep their proportions, like a Pokémon follow cam.
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.2, 1600);
const sky = new Sky(scene);
// Always daytime, fair weather: a fixed spring day at golden hour (low warm sun, long
// shadows, light shafts), still well before sunset. ?t=hours overrides the hour.
sky.timeOverride = params.has('t') ? parseFloat(params.get('t')) : 18.35;
sky.postAtmosphere = !params.has('nostyle');

// Tight shadow box that follows the player (texel-snapped to stop shimmering).
const SHADOW_HALF = 80;
const sun = sky.sun;
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 400 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.35;

// ---------------- load world ----------------
// status line + progress bar (p: 0..1)
const setStatus = (t, p) => {
  $('loading-status').textContent = t;
  if (p != null) $('loading-bar').style.width = `${Math.round(p * 100)}%`;
};
// fetch with byte progress across several files (for the bar while downloading)
async function fetchAll(urls, onProgress) {
  const got = urls.map(() => 0), total = urls.map(() => 0);
  const report = () => { const T = total.reduce((a, b) => a + b, 0); if (T) onProgress(got.reduce((a, b) => a + b, 0) / T); };
  return Promise.all(urls.map(async (u, i) => {
    if (!u) return null;
    const r = await fetch(u);
    total[i] = +r.headers.get('content-length') || 0;
    if (!r.ok || !r.body || !total[i]) return r;
    const reader = r.body.getReader(), parts = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got[i] += value.length; report();
    }
    return new Response(new Blob(parts), { status: r.status, headers: r.headers });
  }));
}
let data, terrain, area = null;
try {
  setStatus('Downloading Grounds…', 0.03);
  // Both files are fetched in parallel (index.html also preloads them).
  const AREA = params.get('area') ?? 'academical-village'; // ?area= (empty) turns the pipeline area off
  const [w, t, a] = await fetchAll(['/data/uva-world.json', '/data/uva-terrain.bin', AREA ? `/data/areas/${AREA}.json` : null],
    (f) => setStatus('Downloading Grounds…', 0.03 + f * 0.5));
  if (!w.ok || !t.ok) throw new Error();
  [data, terrain, area] = await Promise.all([w.json(), t.arrayBuffer().then((b) => new Terrain(b)), a?.ok ? a.json() : null]);
} catch {
  setStatus('Missing map data. Run `npm run fetch-osm && npm run fetch-terrain`, then reload.');
  throw new Error('missing public/data files');
}
setStatus('Raising buildings…', 0.58);
await new Promise((r) => setTimeout(r, 0)); // let the status paint
const groundMap = buildGroundMap(data, terrain, renderer, area);
// the world first: landmarks may level small pads (stair feet) before the mesh is built
const world = buildWorld(data, scene, terrain, area, groundMap);
const terrainChunks = terrain.build(scene, groundMap);
const gis = area ? new GisDebug(scene, terrain, area, world.factory) : null;
if (gis && params.has('gis')) gis.toggle(true);
const grass = buildGrass(scene, terrain, groundMap);
const collider = new Collider(world.colliders);
const player = new Player(scene, collider, terrain);
loadCharacterModel(player, params.get('model') ?? '/models/character.glb'); // procedural avatar until (unless) it loads
const officialMap = new OfficialMap(); // UVA's campus map (scripts/render-uva-map.mjs)
const minimap = new Minimap($('minimap'), groundMap, officialMap);
const fullMap = new FullMap($('fullmap'), groundMap, officialMap);


// Spawn on the Lawn between Pavilions VII and VIII, facing the Rotunda.
const lm = (n) => world.landmarks.find((l) => l.name === n);
const [pa, pb, rot] = [lm('Pavillion VII') || lm('Pavilion VII/Colonnade Club'), lm('Pavillion VIII') || lm('Pavilion VIII'), lm('The Rotunda') || lm('Rotunda')];
const spawn = pa && pb ? { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 } : project(38.0342, -78.5034);
const face = rot ? Math.atan2(-(rot.x - spawn.x), -(rot.z - spawn.z)) : 0;
player.spawn(spawn.x, spawn.z, face);
const dust = new Dust(scene); // sprint footfall puffs

// Image-based light from the sky dome (clouds included), refreshed as the sky changes.
sky.attachEnvironment(renderer, scene);

// ---------------- post-processing ----------------
// RenderPass -> N8AO (screen-space ambient occlusion: contact shadows under eaves,
// colonnades, trees) -> bloom (sun glints, lit windows) + AgX tone mapping -> SMAA.
const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
composer.addPass(new RenderPass(scene, camera));
const ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight);
Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 1.0, intensity: 1.5, halfRes: true, gammaCorrection: false, aoSamples: 12, denoiseSamples: 8 });
composer.addPass(ao);
// Neutral tone mapping keeps hues true (AgX/ACES grey the greens and blues out),
// then a light grade for the saturated, sunny look of the reference.
const toneMap = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
// shader-pack atmosphere (haze + god rays) works in linear HDR, before bloom and tone map
const atmos = new AtmosphereEffect();
if (sky.postAtmosphere) composer.addPass(new EffectPass(camera, atmos));
composer.addPass(new EffectPass(camera,
  // soft, wide glow on the brightest sky and sunlit stone only (BotW haze), never on foliage
  new BloomEffect({ intensity: 0.55, luminanceThreshold: 0.8, luminanceSmoothing: 0.4, mipmapBlur: true, radius: 0.9 }),
  toneMap,
  new BrightnessContrastEffect({ contrast: 0.08 }),
  new HueSaturationEffect({ saturation: 0.03 }),
  new StyleGradeEffect({ strength: params.has('nostyle') ? 0 : 1 }),
));
composer.addPass(new EffectPass(camera, new SMAAEffect()));

setStatus('Compiling shaders…', 0.85);
sky.update(camera, 0);
if (params.has('shot')) renderer.compile(scene, camera); // headless: virtual time outruns async polling
else await renderer.compileAsync(scene, camera);
if (!INSPECT) {
  setStatus('Warming up…', 0.95);
  camera.position.set(player.pos.x + Math.sin(player.facing) * 8, player.pos.y + 3.4, player.pos.z + Math.cos(player.facing) * 8);
  camera.lookAt(player.pos.x, player.pos.y + 1.45, player.pos.z);
  sun.target.position.copy(player.pos);
  composer.render(0);
}
setStatus('Ready', 1);
$('loading').classList.add('done');

// ---------------- input ----------------
const keys = new Set();
const input = { x: 0, z: 0, sprint: false, jumpPressed: false };
// Pokémon-style follow camera: centred behind the player, raised, looking slightly down,
// far enough back that the trainer is small against the architecture.
let camYaw = player.facing, camPitch = 0.24, camDist = 8, shoulder = 0;
let firstPerson = false;
let locked = false;

let paused = false, started = false;
const settings = JSON.parse(localStorage.getItem('uvasim-settings') || '{"sens":1,"invert":false}');

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (fullMap.isOpen) {
    if (e.code === 'Escape' || e.code === 'KeyM') closeMap();
    return;
  }
  if (e.code === 'KeyM' && started) { openMap(); return; }
  if (paused) {
    // Esc closes the menu (pointer lock itself already exited on the first Esc)
    if (e.code === 'Escape' && !$('pause').classList.contains('hidden')) resume();
    return;
  }
  keys.add(e.code);
  // Space/Enter must never reach a focused menu button (it would "click" Back to Lawn).
  if (e.code === 'Space' || e.code === 'Enter') e.preventDefault();
  if (e.code === 'Space') input.jumpPressed = true;
  if (e.code === 'KeyV') firstPerson = !firstPerson;
  if (e.code === 'KeyQ') shoulder = -shoulder;
  if (e.code === 'KeyY') minimap.northUp = !minimap.northUp;
  if (e.code === 'KeyG' && gis) gis.toggle();
  if (e.code === 'Backquote') $('fps').classList.toggle('show');
  if (e.code === 'KeyH') $('help').classList.toggle('show');
  if (e.code === 'KeyP') pendingCapture = true;
});
addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (!paused && (e.code === 'Space' || e.code === 'Enter')) e.preventDefault();
});
addEventListener('blur', () => keys.clear());

const canvas = renderer.domElement;
// Pointer lock: the browser always releases it on Esc (pages can't intercept that),
// so losing the lock after the game has started opens the pause menu.
function lock() {
  const p = canvas.requestPointerLock();
  // Chrome refuses a re-lock for ~1 s after Esc; try once more after that.
  if (p && p.catch) p.catch(() => setTimeout(() => canvas.requestPointerLock()?.catch?.(() => {}), 1100));
}
function showPause(on) {
  paused = on;
  $('pause').classList.toggle('hidden', !on);
  if (on) { keys.clear(); input.x = input.z = 0; }
}
function resume() { showPause(false); lock(); }
$('play').addEventListener('click', lock);
canvas.addEventListener('click', () => !locked && !paused && lock());
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (locked) {
    document.activeElement?.blur?.(); // drop focus left on a menu button
    started = true;
    showPause(false);
    $('overlay').classList.add('hidden');
  } else if (started && $('overlay').classList.contains('hidden') && !fullMap.isOpen) {
    showPause(true);
  }
});
// Full Grounds map: opened from the minimap (click, when the cursor is free) or M.
function openMap() {
  if (fullMap.isOpen) return;
  showPause(false);
  paused = true; // no movement input while the map is up
  keys.clear(); input.x = input.z = 0;
  if (locked) document.exitPointerLock();
  fullMap.open(player.pos.x, player.pos.z, player.facing);
}
function closeMap() {
  fullMap.close();
  paused = false;
  lock(); // M / ✕ count as a user gesture; Esc does not, so a click on the game re-locks
}
fullMap.onClose = closeMap;
$('minimap').addEventListener('click', () => started && openMap());
$('gear').addEventListener('click', () => {
  if (locked) document.exitPointerLock(); // pointerlockchange opens the menu
  else showPause($('pause').classList.contains('hidden'));
});
$('btn-resume').addEventListener('click', resume);
$('btn-menu').addEventListener('click', () => { showPause(false); $('overlay').classList.remove('hidden'); });
$('btn-respawn').addEventListener('click', () => {
  player.spawn(spawn.x, spawn.z, face);
  camYaw = face;
  resume();
});
const sens = $('sens'), invert = $('invert');
sens.value = settings.sens;
invert.checked = settings.invert;
const saveSettings = () => {
  settings.sens = +sens.value;
  settings.invert = invert.checked;
  localStorage.setItem('uvasim-settings', JSON.stringify(settings));
};
sens.addEventListener('input', saveSettings);
invert.addEventListener('change', saveSettings);
addEventListener('mousemove', (e) => {
  if (!locked) return;
  const k = 0.0024 * settings.sens;
  camYaw -= e.movementX * k;
  camPitch = THREE.MathUtils.clamp(camPitch + e.movementY * k * (settings.invert ? -1 : 1), -0.9, 1.25);
});
addEventListener('wheel', (e) => {
  if (fullMap.isOpen) return;
  camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.006, 3, 18);
}, { passive: true });

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ---------------- camera rig ----------------
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
const desired = new THREE.Vector3();
const look = new THREE.Vector3();
let armLen = camDist;

// Sprint feel: the lens widens and the arm pulls in a little with the sprint; each hard
// footfall dips the camera a touch (eased, never a shake).
const BASE_FOV = 50;
let camKick = 0;
function updateCamera(dt) {
  const w = player.sprintAmount;
  const fov = BASE_FOV + 8 * w;
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camKick *= Math.exp(-14 * dt);
  // Smoothly follow the player's head (critically-damped-ish exponential).
  const follow = 1 - Math.exp(-18 * dt);
  look.set(player.pos.x, player.pos.y + 1.45, player.pos.z);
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
  const reach = camDist * (1 - 0.1 * w);
  let allowed = reach;
  for (let d = 0.6; d <= reach; d += 0.35) {
    const x = camTarget.x + ox * d + sx, y = camTarget.y + oy * d, z = camTarget.z + oz * d + sz;
    if (y < terrain.heightAt(x, z) + 0.3 || collider.blocked(x, z, y)) { allowed = Math.max(0.6, d - 0.4); break; }
  }
  // pull in fast, ease back out slowly
  armLen += (allowed - armLen) * (1 - Math.exp(-(allowed < armLen ? 30 : 4) * dt));
  desired.set(camTarget.x + ox * armLen + sx, camTarget.y + oy * armLen, camTarget.z + oz * armLen + sz);
  desired.y = Math.max(desired.y, terrain.heightAt(desired.x, desired.z) + 0.4);
  camPos.copy(desired);
  camPos.y -= camKick;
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
  // in-game time (the world is always a fair afternoon), not the computer's clock
  const h = sky.timeOverride ?? 15, hh = Math.floor(h), mm = Math.round((h % 1) * 60);
  clockEl.textContent = `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
  const place = nearestPlace(player.pos.x, player.pos.z);
  if (place !== lastPlace) {
    placeEl.textContent = place;
    lastPlace = place;
  }
  fpsEl.textContent = `${Math.round(1000 / frameMs)} fps · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000) | 0}k tris · dpr ${dpr.toFixed(2)} · at ${player.pos.x.toFixed(0)},${player.pos.z.toFixed(0)},${Math.round(player.facing * 180 / Math.PI)}`;
}

// ---------------- adaptive quality ----------------
// Keeps ~60 fps: lower DPR when frames are slow, raise it back when there's headroom.
let avgMs = 16.7, qualityT = 0, warmFrames = 0;
function adaptQuality(dt, ms) {
  if (warmFrames < 180) {
    warmFrames++;
    avgMs = 16.7;
    return;
  }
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
    composer.setSize(innerWidth, innerHeight);
  }
}

// ---------------- loop ----------------
const lightDir = new THREE.Vector3();
let pendingCapture = false;
function toast(text) {
  let el = $('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', padding: '8px 14px', borderRadius: '8px', background: 'rgba(20,24,32,.82)', color: '#fff', font: '500 13px "Inter Variable", sans-serif', zIndex: 50, transition: 'opacity .4s', pointerEvents: 'none' });
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.style.opacity = '0'; }, 1800);
}
function stepWorld(dt, fx, fy, fz, cam = camera) {
  shared.time.value = (shared.time.value + dt) % 10000;
  grass.update(cam);
  world.trees.update(cam);
  sky.update(cam, dt);
  sun.shadow.intensity = sky.shadowStrength * 0.85;
  shared.night.value = sky.night;
  if (shared.lampMaterial) shared.lampMaterial.emissiveIntensity = sky.night * 4;
  lightDir.copy(sky.sunDir);
  if (lightDir.y < 0.24) { lightDir.y = 0.24; }
  lightDir.normalize();
  const texel = (SHADOW_HALF * 2) / sun.shadow.mapSize.x;
  const sx = Math.round(fx / texel) * texel, sz = Math.round(fz / texel) * texel;
  sun.target.position.set(sx, fy, sz);
  sun.position.set(sx + lightDir.x * 150, fy + lightDir.y * 150, sz + lightDir.z * 150);
  atmos.sync(cam, sky.sunDir, scene.fog.color, sky.hazeAway, sun.color, fy);
  updateWater(renderer, scene, cam, [grass.mesh]);
}
// ?shot&cam=x,y,z,lx,ly,lz: fixed camera, no UI (headless screenshots / docs).
const shotCam = params.get('cam')?.split(',').map(Number) ?? null;
if (params.has('shot')) {
  document.body.classList.add('shot');
  $('overlay').classList.add('hidden');
}
const viewCam = params.get('view')?.split(',').map(Number) ?? null;
let viewHold = !!viewCam;
if (viewCam) {
  const [vx, , vz, lx, , lz] = viewCam;
  player.spawn(vx, vz, Math.atan2(-(lx - vx), -(lz - vz)));
  camYaw = player.facing;
}
if (params.get('at')) {
  const [x, z, deg] = params.get('at').split(',').map(Number);
  player.spawn(x, z, ((deg || 0) * Math.PI) / 180);
  camYaw = player.facing;
}
camTarget.set(player.pos.x, player.pos.y + 1.45, player.pos.z); // start the follow cam on the player, not the origin
let last = performance.now();
let frameMs = 16.7;

if (INSPECT) runInspection({ renderer, scene, camera, composer, terrain, world, sky, player, params, stepWorld, area, checks: () => runChecks({ world, area, terrain }) }).catch((e) => { console.error('[inspect] failed', e); fetch('/__inspect/done', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ area: params.get('inspect'), run: params.get('run'), error: String(e?.stack || e) }) }); });
else renderer.setAnimationLoop(() => {
  const now = performance.now();
  frameMs = now - last;
  const dt = Math.min(frameMs / 1000, 1 / 20); // clamp: no tunnelling after tab switch
  last = now;

  input.x = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  input.z = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
  input.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

  player.update(dt, input, camYaw);
  input.jumpPressed = false;
  // footfalls -> dust puffs (sprint and skids only) and a small camera dip
  const fdx = -Math.sin(player.facing), fdz = -Math.cos(player.facing);
  for (const f of player.footfalls) {
    if (f.strength > 0.2) dust.puff(f.x, f.y, f.z, f.strength, fdx, fdz);
    camKick = Math.max(camKick, 0.022 * Math.min(f.strength, 1));
  }
  player.footfalls.length = 0;
  const pose = shotCam || (viewHold ? viewCam : null);
  if (viewHold && (input.x || input.z || locked)) viewHold = false;
  if (pose) {
    camera.position.set(pose[0], terrain.heightAt(pose[0], pose[2]) + pose[1], pose[2]);
    camera.lookAt(pose[3], terrain.heightAt(pose[3], pose[5]) + pose[4], pose[5]);
    if (viewHold) player.root.visible = false;
  } else updateCamera(dt);
  stepWorld(dt, player.pos.x, player.pos.y, player.pos.z);

  minimap.draw(player.pos.x, player.pos.z, camYaw, player.facing);
  gis?.update(player.pos.x, player.pos.z);
  dust.update(dt, camera, renderer);
  adaptQuality(dt, frameMs);
  composer.render(dt);
  if (pendingCapture) {
    pendingCapture = false;
    manualCapture({ renderer, camera, terrain, area, sky }).then((r) => toast(r?.error ? 'Capture failed (dev server only)' : `Saved view ${r.id || ''}`));
  }
  updateHud(dt, frameMs);
});

if (params.has('debug')) $('fps').classList.add('show');
console.info(`[uvasim] ${data.buildings.length} buildings, ${world.treeCount} trees, ${world.drawables} building/tree groups, ${terrainChunks} terrain chunks, terrain ${terrain.cols}x${terrain.rows}`);
