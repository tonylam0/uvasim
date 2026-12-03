// Rounded, trainer-style student avatar + third-person character controller.
// Feel: exponential acceleration/deceleration, coyote time, jump buffering,
// reduced air control, smooth turn-to-face.
//
// Locomotion (docs/superpowers/specs/2026-12-02-trainer-run-design.md): a jointed rig
// (hips / chest, thigh-shin-foot, upper arm-forearm, neck) posed from per-gait key poses.
// Walk is a calm, bouncy Pokémon-trainer gait; sprint blends into a Pokémon run (pumping
// bent arms, high knees, heel kick, strong lean) with anime exaggeration on top: squash
// and stretch, an anticipation crouch, a skid on stopping. Jacket skirt and head ride springs.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';


const TUNE = {
  walk: 4.2,
  sprint: 8.5,
  groundAccel: 14, // higher = snappier
  airAccel: 3,
  jumpSpeed: 6.2,
  gravity: 20,
  coyote: 0.12,
  jumpBuffer: 0.14,
  turnRate: 14,
  radius: 0.38,
};

// Soft, matte materials so the figure takes the same painted sunlight as the world.
const MATS = new Map();
const mat = (color) => {
  if (!MATS.has(color)) MATS.set(color, new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 }));
  return MATS.get(color);
};
function part(geo, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 6, 14);
/** Rounded box: a box with bevelled edges, for the torso, coat and shoes. */
function softBox(w, h, d, r) {
  const shape = new THREE.Shape();
  const x = -w / 2 + r, y = -h / 2 + r, iw = w - 2 * r, ih = h - 2 * r;
  shape.moveTo(x, y - r);
  shape.lineTo(x + iw, y - r); shape.quadraticCurveTo(x + iw + r, y - r, x + iw + r, y);
  shape.lineTo(x + iw + r, y + ih); shape.quadraticCurveTo(x + iw + r, y + ih + r, x + iw, y + ih + r);
  shape.lineTo(x, y + ih + r); shape.quadraticCurveTo(x - r, y + ih + r, x - r, y + ih);
  shape.lineTo(x - r, y); shape.quadraticCurveTo(x - r, y - r, x, y - r);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * r, bevelEnabled: true, bevelSize: r, bevelThickness: r, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  g.computeVertexNormals();
  return g;
}
/** Flat rounded-rectangle ring (glasses frame), centred, `d` deep along z. */
function frameRing(w, h, t, r, d) {
  const rr = (s, w, h, r) => {
    s.moveTo(-w / 2 + r, -h / 2);
    s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  };
  const shape = new THREE.Shape();
  rr(shape, w, h, r);
  const hole = new THREE.Path();
  rr(hole, w - 2 * t, h - 2 * t, Math.max(0.002, r - t * 0.6));
  shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -d / 2);
  g.computeVertexNormals();
  return g;
}
const pivot = (parent, x, y, z = 0) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

// palette: navy track suit with white stripes over a white tee, silver chunky sneakers
const SKIN = 0xe8b48c, SKIN_SHADE = 0xd39a72, HAIR = 0x141416, HAIR_HI = 0x27282d;
const EYE_WHITE = 0xfbfbf8, IRIS = 0x3a2418, PUPIL = 0x120c08, MOUTH = 0x7a2a2a, FRAME = 0x1e1612;
const NAVY = 0x1c2340, NAVY_DARK = 0x111527, STRIPE = 0xeceef2, TEE = 0xf3f3f1, SILVER = 0xc8ccd2, BLACK = 0x17181b, BLACK_SOFT = 0x26272b;
const SHOE = 0xc3c7cf, SHOE_NAVY = 0x2a3354, SOLE = 0xf1f1f3, LACE = 0xe6e7ea;
const LEG = { hip: 0.86, thigh: 0.4, shin: 0.38, sole: 0.08 }; // joint heights / lengths (m)

/** Merges a group's direct mesh children by material into one mesh each (fewer draw calls). */
function bake(group) {
  const byMat = new Map();
  for (const c of [...group.children]) {
    if (!c.isMesh) continue;
    c.updateMatrix();
    const g = (c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone()).applyMatrix4(c.matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!byMat.has(c.material)) byMat.set(c.material, []);
    byMat.get(c.material).push(g);
    group.remove(c);
  }
  for (const [m, gs] of byMat) {
    const mesh = new THREE.Mesh(gs.length > 1 ? mergeGeometries(gs) : gs[0], m);
    mesh.castShadow = true;
    group.add(mesh);
  }
}

// ---- gait key poses -------------------------------------------------------------------
// One leg over one stride cycle, eight evenly spaced stops from heel contact (p = 0):
// [hip flexion (+ forward), knee flexion (+ bent), ankle (+ toes up)], degrees.
// The other leg runs half a cycle later. Arms swing opposite their leg.
const WALK_LEG = [
  [22, 3, 8],    // contact
  [12, 14, 0],   // loading
  [0, 6, 0],     // mid-stance
  [-12, 5, -4],
  [-20, 22, -18], // toe-off
  [-6, 48, -6],   // swing: knee folds
  [14, 40, 0],    // passing
  [24, 10, 6],    // reach
];
const SPRINT_LEG = [
  [32, 16, 6],    // contact, under the hips
  [12, 34, -4],   // loading: deep knee
  [-14, 20, -14], // drive
  [-36, 14, -34], // toe-off, leg long behind
  [-30, 72, -32], // heel kick starts
  [-2, 118, -16], // heel to the seat
  [56, 104, 0],   // knee drive, high
  [62, 48, 6],    // extend for the next contact
];
const D = Math.PI / 180;
/** Periodic Catmull-Rom sample of a key-pose table at phase p (0..1). */
function sample(table, p, out) {
  const n = table.length, f = (((p % 1) + 1) % 1) * n, i = Math.floor(f), t = f - i;
  const a = table[(i + n - 1) % n], b = table[i], c = table[(i + 1) % n], d = table[(i + 2) % n];
  const t2 = t * t, t3 = t2 * t;
  for (let k = 0; k < 3; k++)
    out[k] = 0.5 * (2 * b[k] + (-a[k] + c[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (-a[k] + 3 * b[k] - 3 * c[k] + d[k]) * t3) * D;
  return out;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const ease = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

/** Damped spring toward a moving target (semi-implicit Euler, stable at game dt). */
class Spring {
  constructor(freq = 6, damp = 0.45) { this.x = 0; this.v = 0; this.k = (2 * Math.PI * freq) ** 2; this.c = 2 * damp * 2 * Math.PI * freq; }
  update(target, dt) {
    // substeps keep stiff springs stable when the frame rate dips (dt up to 1/20 s)
    const n = Math.ceil(dt / (1 / 240)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (target - this.x) - this.c * this.v) * h;
      this.x += this.v * h;
    }
    if (!Number.isFinite(this.x)) { this.x = target; this.v = 0; } // never let a bad frame hide the avatar
    return this.x;
  }
}

export class Player {
  constructor(scene, collider, terrain) {
    this.collider = collider;
    this.terrain = terrain;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.facing = 0;
    this.grounded = true;
    this.floor = 0;
    this.coyoteT = 0;
    this.bufferT = 0;
    this.phase = 0;
    this.speed = 0;
    // locomotion state read by main.js (camera, speed lines, dust)
    this.sprintAmount = 0; // 0 walk .. 1 full sprint, eased
    this.footfalls = [];   // [{x, y, z, strength}] since the last frame; main.js drains it
    this.skidding = 0;     // > 0 while a skid plays
    this.bob = 0;          // body bob this frame (m)

    // A student in streetwear, ~1.77 m and about six heads tall: big expressive head,
    // slim torso, long legs. Black hair with a long curtain fringe, dark rectangular glasses,
    // a big grin. Outfit: navy half-zip track jacket with white sleeve stripes and dark
    // side panels over a white tee, headphones round the neck, chain, black backpack,
    // navy wide-leg track pants with white side panels, chunky silver sneakers.
    // Faces -z. Heights below are from the soles (pivots convert to local).
    const root = new THREE.Group();
    const body = new THREE.Group(); // bob, lean, squash/stretch
    root.add(body);

    // ---- hips and legs (hip joint 0.86 m, knee 0.46, ankle 0.08) ----
    const hips = pivot(body, 0, 0.9);
    hips.add(part(softBox(0.33, 0.18, 0.22, 0.07), NAVY, 0, 0, 0));
    hips.add(part(softBox(0.335, 0.04, 0.225, 0.018), NAVY_DARK, 0, 0.07, 0)); // elastic waist
    hips.add(part(softBox(0.345, 0.06, 0.2, 0.025), TEE, 0, 0.045, 0)); // tee hem at the sides
    for (const sx of [-1, 1]) { // drawstrings with aglets
      hips.add(part(new THREE.CylinderGeometry(0.004, 0.004, 0.09, 5), STRIPE, sx * 0.022, 0.02, -0.118));
      hips.add(part(new THREE.CylinderGeometry(0.006, 0.006, 0.014, 6), SILVER, sx * 0.022, -0.03, -0.118));
    }
    const leg = (sx) => {
      const thigh = pivot(hips, sx * 0.09, -0.04);
      thigh.add(part(capsule(0.112, 0.2), NAVY, 0, -0.2, 0));
      thigh.add(part(softBox(0.012, 0.36, 0.05, 0.005), STRIPE, sx * 0.108, -0.19, 0.005)); // white side panel
      thigh.add(part(new THREE.BoxGeometry(0.006, 0.34, 0.008), STRIPE, sx * 0.09, -0.19, -0.065)); // piping
      const shin = pivot(thigh, 0, -LEG.thigh);
      shin.add(part(new THREE.SphereGeometry(0.112, 14, 10), NAVY)); // knee
      shin.add(part(new THREE.CylinderGeometry(0.11, 0.15, 0.34, 16), NAVY, 0, -0.18, 0)); // wide leg
      const panel = part(softBox(0.012, 0.35, 0.06, 0.005), STRIPE, sx * 0.13, -0.18, 0.005);
      panel.rotation.z = sx * 0.118; // follows the flare
      shin.add(panel);
      const hem = part(new THREE.TorusGeometry(0.146, 0.012, 6, 20), NAVY_DARK, 0, -0.35, 0);
      hem.rotation.x = Math.PI / 2;
      shin.add(hem);
      // chunky sneaker: thick white sole, silver upper, navy side swoosh and heel tab
      const foot = pivot(shin, 0, -LEG.shin);
      foot.add(part(softBox(0.168, 0.045, 0.3, 0.016), SOLE, 0, -0.0575, -0.05));
      foot.add(part(softBox(0.15, 0.085, 0.27, 0.04), SHOE, 0, -0.005, -0.045));
      foot.add(part(softBox(0.156, 0.028, 0.17, 0.012), SHOE_NAVY, 0, -0.02, -0.02));
      foot.add(part(softBox(0.13, 0.05, 0.08, 0.022), SOLE, 0, -0.02, -0.15)); // toe box
      foot.add(part(softBox(0.06, 0.06, 0.03, 0.012), SHOE_NAVY, 0, 0.02, 0.085)); // heel tab
      for (let i = 0; i < 3; i++) foot.add(part(new THREE.BoxGeometry(0.07, 0.008, 0.014), LACE, 0, 0.04 - i * 0.008, -0.03 - i * 0.035)); // laces
      return { thigh, shin, foot };
    };
    this.legL = leg(-1);
    this.legR = leg(1);
    // tee hem hanging below the jacket's elastic waist, hinged so it sways
    const tail = (x, z, w, rotY) => {
      const g = pivot(hips, x, 0.08, z);
      g.rotation.y = rotY;
      g.add(part(softBox(w, 0.1, 0.022, 0.01), TEE, 0, -0.05, 0));
      return g;
    };
    this.coatBack = tail(0, 0.11, 0.34, 0);
    this.coatL = tail(-0.08, -0.11, 0.165, 0);
    this.coatR = tail(0.08, -0.11, 0.165, 0);

    // ---- chest: track jacket, accessories, arms, head (waist pivot 0.94 m) ----
    const chest = pivot(body, 0, 0.94);
    const Y = (y) => y - 0.94;
    chest.add(
      part(softBox(0.36, 0.42, 0.24, 0.09), NAVY, 0, Y(1.19), 0), // roomy, blousy body
      part(softBox(0.365, 0.045, 0.245, 0.02), NAVY_DARK, 0, Y(0.995), 0), // elastic hem
      part(softBox(0.38, 0.07, 0.24, 0.03), NAVY, 0, Y(1.37), 0), // shoulder yoke
      part(new THREE.BoxGeometry(0.008, 0.17, 0.01), SILVER, 0, Y(1.29), -0.122), // half zip
      part(softBox(0.014, 0.026, 0.008, 0.003), SILVER, 0.008, Y(1.355), -0.128), // zip pull
      part(softBox(0.09, 0.05, 0.02, 0.008), TEE, 0, Y(1.405), -0.1), // tee in the open collar
    );
    // dark side panels sweeping from the armpits to the hem, edged with white piping
    for (const sx of [-1, 1]) {
      const p = part(softBox(0.06, 0.3, 0.012, 0.005), NAVY_DARK, sx * 0.13, Y(1.14), -0.121);
      p.rotation.z = sx * 0.25;
      chest.add(p);
      const pipe = part(new THREE.BoxGeometry(0.007, 0.3, 0.014), STRIPE, sx * 0.1, Y(1.14), -0.122);
      pipe.rotation.z = sx * 0.25;
      chest.add(pipe);
    }
    // high stand collar, half-unzipped, white trim along the top edge
    const collarMat = mat(NAVY).clone();
    collarMat.side = THREE.DoubleSide;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.112, 0.08, 20, 1, true, Math.PI * 1.15, Math.PI * 1.7), collarMat);
    collar.position.set(0, Y(1.44), 0.005);
    collar.castShadow = true;
    chest.add(collar);
    chest.add(part(new THREE.CylinderGeometry(0.102, 0.102, 0.008, 20, 1, true, Math.PI * 1.15, Math.PI * 1.7), STRIPE, 0, Y(1.478), 0.005));
    // chain necklace drooping into the collar opening
    const chain = part(new THREE.TorusGeometry(0.075, 0.006, 6, 28), SILVER, 0, Y(1.43), -0.065);
    chain.rotation.x = Math.PI / 2 - 0.35;
    chest.add(chain);
    // headphones round the neck: band behind, cups resting on the collarbones
    const band = part(new THREE.TorusGeometry(0.125, 0.013, 6, 20, Math.PI), BLACK, 0, Y(1.48), -0.06);
    band.rotation.x = Math.PI / 2;
    chest.add(band);
    for (const sx of [-1, 1]) {
      const cup = part(new THREE.CylinderGeometry(0.048, 0.048, 0.034, 16), BLACK, sx * 0.105, Y(1.45), -0.1);
      cup.rotation.set(0, sx * 0.6, Math.PI / 2);
      chest.add(cup);
      const pad = part(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 14), BLACK_SOFT, sx * 0.083, Y(1.45), -0.112);
      pad.rotation.set(0, sx * 0.6, Math.PI / 2);
      chest.add(pad);
    }
    // black backpack: body, front pocket, top handle, straps over both shoulders
    chest.add(
      part(softBox(0.28, 0.36, 0.13, 0.05), BLACK, 0, Y(1.17), 0.2),
      part(softBox(0.22, 0.16, 0.045, 0.02), BLACK_SOFT, 0, Y(1.08), 0.275),
    );
    const handle = part(new THREE.TorusGeometry(0.03, 0.008, 5, 12, Math.PI), BLACK, 0, Y(1.35), 0.2);
    chest.add(handle);
    for (const sx of [-1, 1]) {
      chest.add(part(softBox(0.045, 0.014, 0.25, 0.006), BLACK, sx * 0.11, Y(1.41), 0.0)); // over the shoulder
      chest.add(part(softBox(0.045, 0.26, 0.014, 0.006), BLACK, sx * 0.115, Y(1.27), -0.127)); // down the front
      chest.add(part(softBox(0.04, 0.02, 0.016, 0.004), SILVER, sx * 0.115, Y(1.17), -0.131)); // buckle
    }
    this.scarf = [];

    // ---- head ----
    const neck = pivot(chest, 0, Y(1.42));
    neck.add(part(new THREE.CylinderGeometry(0.05, 0.06, 0.12, 10), SKIN, 0, 0.02, 0));
    const head = pivot(neck, 0, 0.17);
    const face = part(new THREE.SphereGeometry(0.155, 24, 18), SKIN);
    face.scale.set(1, 1.08, 0.98);
    head.add(face);
    for (const sx of [-1, 1]) {
      head.add(part(new THREE.SphereGeometry(0.034, 10, 8), SKIN, sx * 0.152, -0.01, 0.005)); // ear
      // anime eye: tall white, big brown iris, dark pupil, two highlights, upper lash line
      const eye = new THREE.Group();
      eye.position.set(sx * 0.056, -0.004, -0.141);
      eye.rotation.y = sx * 0.32;
      const white = part(new THREE.SphereGeometry(0.034, 14, 10), EYE_WHITE); white.scale.set(0.95, 1.2, 0.35);
      const iris = part(new THREE.SphereGeometry(0.027, 14, 10), IRIS, 0, -0.004, -0.006); iris.scale.set(0.85, 1.15, 0.32);
      const pupil = part(new THREE.SphereGeometry(0.014, 10, 8), PUPIL, 0, -0.004, -0.012); pupil.scale.set(0.9, 1.15, 0.3);
      const hi = part(new THREE.SphereGeometry(0.008, 8, 6), EYE_WHITE, sx * 0.008, 0.014, -0.016);
      const hi2 = part(new THREE.SphereGeometry(0.004, 6, 4), EYE_WHITE, -sx * 0.008, -0.016, -0.015);
      const lash = part(softBox(0.074, 0.013, 0.012, 0.005), HAIR, sx * 0.004, 0.039, -0.006);
      lash.rotation.z = -sx * 0.18;
      eye.add(white, iris, pupil, hi, hi2, lash);
      head.add(eye);
      const brow = part(softBox(0.052, 0.014, 0.01, 0.005), HAIR, sx * 0.058, 0.07, -0.138);
      brow.rotation.z = -sx * 0.06; brow.rotation.y = sx * 0.3;
      head.add(brow);
      // dark rectangular glasses: rim, temple arm back to the ear
      const rim = new THREE.Mesh(frameRing(0.082, 0.06, 0.009, 0.016, 0.008), mat(FRAME));
      rim.position.set(sx * 0.058, -0.002, -0.166);
      rim.rotation.y = sx * 0.22;
      head.add(rim);
      const temple = part(new THREE.BoxGeometry(0.007, 0.008, 0.166), FRAME, sx * 0.1285, 0.012, -0.078);
      temple.rotation.y = sx * 0.364;
      head.add(temple);
    }
    head.add(part(new THREE.BoxGeometry(0.03, 0.008, 0.008), FRAME, 0, 0.012, -0.17)); // bridge
    head.add(part(new THREE.SphereGeometry(0.013, 8, 6), SKIN_SHADE, 0, -0.042, -0.153)); // nose
    head.add(part(softBox(0.036, 0.01, 0.01, 0.004), MOUTH, 0, -0.085, -0.127)); // relaxed, closed mouth
    const earring = part(new THREE.TorusGeometry(0.012, 0.003, 5, 12), SILVER, -0.162, -0.042, 0.005);
    earring.rotation.y = Math.PI / 2;
    head.add(earring);
    // hair: black, full on top, a long curtain fringe over the brows, side locks over the
    // tops of the ears, layered at the nape
    const mop = part(new THREE.SphereGeometry(0.168, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.4), HAIR, 0, 0.018, 0.01);
    mop.scale.set(1.02, 1.06, 1.03);
    head.add(mop);
    const back = part(new THREE.SphereGeometry(0.168, 18, 12, 0.15, Math.PI - 0.3, 0, Math.PI * 0.78), HAIR, 0, 0.012, 0.012);
    back.scale.set(1.02, 1.04, 1.03);
    head.add(back);
    const strand = (x, y, z, rx, rz, r, h, color = HAIR) => {
      const c = part(new THREE.ConeGeometry(r, h, 7), color, x, y, z);
      c.rotation.set(rx, 0, rz);
      c.scale.z = 0.45; // flat locks, not spikes
      head.add(c);
    };
    // fringe: hairline ~0.15, tips just above the glasses; parted a little left of centre
    const PART = -0.02;
    for (const [x, tip, i] of [[-0.12, 0.05, 0], [-0.085, 0.035, 1], [-0.05, 0.03, 0], [-0.015, 0.04, 1], [0.02, 0.028, 0], [0.055, 0.032, 1], [0.09, 0.03, 0], [0.122, 0.05, 1]]) {
      const yc = (0.15 + tip) / 2, zs = -0.152 * Math.sqrt(Math.max(0.05, 0.71 - (x / 0.155) ** 2));
      strand(x, yc, zs - 0.018, Math.PI + 0.35, (x < PART ? 1 : -1) * (0.12 + Math.abs(x) * 1.2), 0.03, 0.15 - tip + 0.02, i ? HAIR_HI : HAIR);
    }
    // side locks falling over the tops of the ears
    for (const sx of [-1, 1])
      for (const [z, y, h] of [[-0.07, 0.06, 0.13], [-0.02, 0.04, 0.14], [0.045, 0.035, 0.15]])
        strand(sx * 0.152, y, z, Math.PI, -sx * 0.12, 0.034, h, z > 0 ? HAIR_HI : HAIR);
    // nape: layered ends pointing down and back
    for (const [x, y] of [[-0.09, -0.02], [-0.03, -0.045], [0.03, -0.045], [0.09, -0.02]]) strand(x, y, 0.138, Math.PI - 0.4, x * 1.5, 0.036, 0.1);
    // a few flyaways on the crown
    for (const [x, z, rx, rz] of [[-0.04, -0.02, -0.5, 0.3], [0.05, 0.02, -0.7, -0.35], [0.0, 0.07, -1.0, 0.1]]) strand(x, 0.165, z, rx, rz, 0.03, 0.08, HAIR_HI);

    // ---- arms: shoulder 1.35 m, elbow 0.27 below, hand 0.27 below the elbow ----
    const arm = (sx) => {
      const upper = pivot(chest, sx * 0.2, Y(1.35));
      upper.add(part(new THREE.SphereGeometry(0.07, 12, 10), NAVY, 0, -0.01, 0)); // shoulder
      upper.add(part(capsule(0.065, 0.15), NAVY, 0, -0.135, 0)); // loose sleeve
      upper.add(part(new THREE.SphereGeometry(0.062, 12, 10), NAVY, 0, -0.27, 0)); // elbow
      const fore = pivot(upper, 0, -0.27);
      fore.add(part(capsule(0.058, 0.13), NAVY, 0, -0.1, 0));
      // three white stripes down the outside of the sleeve
      for (const z of [-0.018, 0, 0.018]) {
        upper.add(part(new THREE.BoxGeometry(0.008, 0.29, 0.011), STRIPE, sx * 0.063, -0.14, z));
        fore.add(part(new THREE.BoxGeometry(0.008, 0.2, 0.011), STRIPE, sx * 0.056, -0.1, z));
      }
      const cuff = part(new THREE.TorusGeometry(0.054, 0.016, 6, 14), NAVY_DARK, 0, -0.2, 0); // elastic cuff
      cuff.rotation.x = Math.PI / 2;
      fore.add(cuff);
      const teeCuff = part(new THREE.TorusGeometry(0.044, 0.012, 6, 14), TEE, 0, -0.218, 0); // tee sleeve peeking out
      teeCuff.rotation.x = Math.PI / 2;
      fore.add(teeCuff);
      if (sx < 0) {
        const bracelet = part(new THREE.TorusGeometry(0.04, 0.006, 5, 16), SILVER, 0, -0.232, 0);
        bracelet.rotation.x = Math.PI / 2;
        fore.add(bracelet);
      }
      // bare hand: palm, finger block, thumb
      fore.add(part(softBox(0.07, 0.08, 0.05, 0.022), SKIN, 0, -0.25, 0));
      fore.add(part(softBox(0.068, 0.05, 0.046, 0.02), SKIN_SHADE, 0, -0.305, -0.004));
      const thumb = part(capsule(0.016, 0.03), SKIN, -sx * 0.0, -0.255, -0.035);
      thumb.rotation.x = 0.6;
      fore.add(thumb);
      return { upper, fore };
    };
    this.armL = arm(-1);
    this.armR = arm(1);

    for (const g of [hips, chest, neck, head, this.armL.upper, this.armL.fore, this.armR.upper, this.armR.fore,
      this.legL.thigh, this.legL.shin, this.legL.foot, this.legR.thigh, this.legR.shin, this.legR.foot,
      this.coatBack, this.coatL, this.coatR]) bake(g);
    head.traverse((o) => { if (o.isGroup && o !== head) bake(o); });
    for (const t of this.scarf) for (const s of t.segs) bake(s);

    this.body = body;
    this.hips = hips;
    this.chest = chest;
    this.neck = neck;
    this.head = head;
    this.root = root;
    scene.add(root);

    // animation state
    this.idleT = 0;
    this.air = 0;          // eased airborne pose weight
    this.moving = 0;       // eased 0 idle .. 1 moving
    this.antT = 0;         // anticipation crouch timer
    this.wantSprint = false;
    this.lean = 0;
    this.roll = 0;
    this.prevVel = new THREE.Vector2();
    this.accF = 0;         // forward acceleration (body frame), smoothed
    this.springs = { coat: new Spring(3, 0.3), coatL: new Spring(4, 0.35), coatR: new Spring(4, 0.35), head: new Spring(5, 0.4), bob: new Spring(9, 0.6) };
    this.legPose = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  }

  spawn(x, z, facing = 0) {
    this.pos.set(x, 0, z);
    this.collider.resolve(this.pos, TUNE.radius);
    this.pos.y = this.floor = this.terrain.heightAt(this.pos.x, this.pos.z);
    this.facing = facing;
  }

  /**
   * @param dt seconds
   * @param input {x, z, sprint, jumpPressed} — x/z in camera space (-1..1)
   * @param camYaw camera yaw (radians)
   */
  update(dt, input, camYaw) {
    // ---- desired velocity in world space ----
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    let mx = input.x * cos + input.z * sin;
    let mz = -input.x * sin + input.z * cos;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const top = input.sprint ? TUNE.sprint : TUNE.walk;
    const k = 1 - Math.exp(-(this.grounded ? TUNE.groundAccel : TUNE.airAccel) * dt);
    this.vel.x += (mx * top - this.vel.x) * k;
    this.vel.z += (mz * top - this.vel.z) * k;

    // ---- jump: coyote time + input buffer ----
    this.coyoteT = this.grounded ? TUNE.coyote : this.coyoteT - dt;
    this.bufferT = input.jumpPressed ? TUNE.jumpBuffer : this.bufferT - dt;
    if (this.bufferT > 0 && this.coyoteT > 0) {
      this.vel.y = TUNE.jumpSpeed;
      this.grounded = false;
      this.coyoteT = 0;
      this.bufferT = 0;
    }
    this.vel.y -= TUNE.gravity * dt;

    // ---- integrate + collide ----
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.collider.resolve(this.pos, TUNE.radius, this.pos.y);
    this.pos.y += this.vel.y * dt;
    const ground = this.terrain.heightAt(this.pos.x, this.pos.z);
    const roof = this.collider.floorAt(this.pos.x, this.pos.z, Math.max(this.pos.y, this.floor));
    const wasGrounded = this.grounded;
    this.floor = Math.max(ground, roof);
    // Stick to the ground when walking downhill instead of hopping off every slope.
    if (wasGrounded && this.vel.y <= 0 && this.pos.y - this.floor < 0.6) this.pos.y = this.floor;
    if (this.pos.y <= this.floor) {
      this.pos.y = this.floor;
      this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = this.pos.y - this.floor < 0.02 && this.vel.y <= 0;
    }

    // ---- facing ----
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    let turn = 0;
    if (this.speed > 0.3) {
      const target = Math.atan2(-this.vel.x, -this.vel.z);
      let d = target - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      turn = d;
      this.facing += d * (1 - Math.exp(-TUNE.turnRate * dt));
    }
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.facing;
    this.animate(dt, input, len, turn, wasGrounded);
    this.skin?.sync();
  }

  animate(dt, input, stick, turn, wasGrounded) {
    const sp = this.speed;
    // sprint weight from actual speed: walk pace = 0, full sprint = 1
    const wTarget = smooth(TUNE.walk + 0.3, TUNE.sprint - 0.6, sp) * (this.grounded ? 1 : 0.8);
    this.sprintAmount = ease(this.sprintAmount, wTarget, 6, dt);
    const w = this.sprintAmount;
    this.moving = ease(this.moving, smooth(0.15, 1.6, sp), 10, dt);
    this.air = ease(this.air, this.grounded ? 0 : 1, this.grounded ? 18 : 7, dt);

    // forward / lateral acceleration in the body frame (for lean, springs)
    const fx = -Math.sin(this.facing), fz = -Math.cos(this.facing);
    const ax = (this.vel.x - this.prevVel.x) / Math.max(dt, 1e-4), az = (this.vel.z - this.prevVel.y) / Math.max(dt, 1e-4);
    this.prevVel.set(this.vel.x, this.vel.z);
    this.accF = ease(this.accF, ax * fx + az * fz, 10, dt);

    // ---- anticipation: sprint pressed from a walk or standstill -> a quick crouch ----
    const sprintOn = input.sprint && stick > 0.1;
    if (sprintOn && !this.wantSprint && this.grounded && sp < TUNE.walk + 0.5) this.antT = 0.16;
    this.wantSprint = sprintOn;
    this.antT = Math.max(0, this.antT - dt);
    const ant = this.antT > 0 ? Math.sin(Math.PI * (1 - this.antT / 0.16)) : 0;

    // ---- skid: let go while sprinting flat out ----
    if (this.skidding <= 0 && this.grounded && w > 0.7 && stick < 0.1) {
      this.skidding = 0.3;
      this.footfalls.push({ x: this.pos.x, y: this.pos.y, z: this.pos.z, strength: 1.6 });
    }
    if (this.skidding > 0) this.skidding = Math.max(0, this.skidding - dt);
    const skid = this.skidding > 0 ? Math.sin(Math.PI * Math.min(1, this.skidding / 0.3)) : 0;

    // ---- phase: one cycle = two steps; stride grows with speed so feet roughly hold ----
    const cycle = mix(2.4, 3.6, w);
    const prev = this.phase;
    if (this.grounded) this.phase += (sp * dt) / cycle;
    // footfalls: each leg's heel contact (phase crossing 0 and 0.5)
    if (this.grounded && sp > 1) {
      for (const c of [0, 0.5]) {
        const a = prev - c, b = this.phase - c;
        if (Math.floor(a) !== Math.floor(b)) {
          const side = c === 0 ? -1 : 1;
          this.footfalls.push({ x: this.pos.x + Math.cos(this.facing) * side * 0.11, y: this.pos.y, z: this.pos.z - Math.sin(this.facing) * side * 0.11, strength: w });
        }
      }
    }
    if (this.footfalls.length > 16) this.footfalls.splice(0, this.footfalls.length - 16);

    // ---- legs ----
    const p = this.phase;
    const L = this.legPose;
    sample(WALK_LEG, p, L[0]); sample(SPRINT_LEG, p, L[1]);
    sample(WALK_LEG, p + 0.5, L[2]); sample(SPRINT_LEG, p + 0.5, L[3]);
    const m = this.moving, air = this.air;
    const legs = [[this.legL, L[0], L[1], -1], [this.legR, L[2], L[3], 1]];
    for (const [leg, wp, rp, side] of legs) {
      let hip = mix(wp[0], rp[0], w) * m, knee = mix(wp[1], rp[1], w) * m, ankle = mix(wp[2], rp[2], w) * m;
      // airborne: tuck, one knee up (sprint jump: a stride frozen mid-air)
      const tuckHip = side < 0 ? 0.75 : -0.15, tuckKnee = side < 0 ? 1.4 : 0.9;
      hip = mix(hip, tuckHip, air); knee = mix(knee, tuckKnee, air); ankle = mix(ankle, -0.2, air);
      // anticipation and skid: knees bend, a skid plants the lead foot ahead
      knee += ant * 0.55 + skid * 0.5;
      hip += ant * 0.3 + skid * (side < 0 ? 0.7 : 0.15);
      ankle += skid * (side < 0 ? 0.35 : 0);
      leg.thigh.rotation.x = hip;
      leg.shin.rotation.x = -Math.max(0, knee);
      leg.foot.rotation.x = ankle;
    }

    // ---- arms: opposite their leg; walk loose and low, sprint bent ~90 deg and pumping ----
    const swingW = mix(0.85, 1.05, w);
    const arms = [[this.armL, L[2], L[3]], [this.armR, L[0], L[1]]];
    for (const [arm, wp, rp] of arms) {
      // the opposite leg: forward together. Centred on the gait's mean hip angle (the
      // sprint table leans forward), so the arms pump as far back as forward
      const legHip = mix(wp[0], rp[0], w) - mix(3, 12, w) * D;
      let sh = legHip * swingW * mix(1, 1.25, w) * m;
      let el = mix(0.3, 1.45, w) + Math.max(0, sh) * mix(0.3, 0.45, w);
      el *= mix(0.6, 1, m); // relaxed at rest
      // airborne: arms lift and open; anticipation: arms back; skid: arms forward to brace
      sh = mix(sh, 0.5, air * 0.6) - ant * 0.6 + skid * 0.9;
      arm.upper.rotation.x = sh;
      arm.upper.rotation.z = (arm === this.armL ? -1 : 1) * (0.06 + air * 0.35 + w * 0.35);
      arm.fore.rotation.x = el;
    }

    // ---- hips / chest twist, body bob, lean, squash and stretch ----
    const hipSwing = mix(L[0][0], L[1][0], w) - mix(L[2][0], L[3][0], w); // L minus R hip flexion
    this.hips.rotation.y = -hipSwing * mix(0.12, 0.16, w) * m;
    this.chest.rotation.y = hipSwing * mix(0.16, 0.22, w) * m;
    this.hips.rotation.z = Math.sin(2 * Math.PI * p) * mix(0.03, 0.02, w) * m;

    // bob: walk peaks at passing, sprint peaks in the flight phase
    const walkBob = 0.5 + 0.5 * Math.cos(4 * Math.PI * (p - 0.25));
    const runBob = 0.5 + 0.5 * Math.cos(4 * Math.PI * (p - 0.42));
    const bobN = mix(walkBob, runBob, w);
    this.idleT += dt;
    const breathe = (1 - m) * Math.sin(this.idleT * 2.2) * 0.006;
    // keep the lower foot on the ground: the bent legs set the hip height (the bob
    // falls out of the knee bend), plus a lift in the sprint's flight phase
    let clear = Infinity;
    for (const { thigh, shin, foot } of [this.legL, this.legR]) {
      const h = thigh.rotation.x, kn = shin.rotation.x, pitch = h + kn + foot.rotation.x;
      const ankleY = LEG.hip - LEG.thigh * Math.cos(h) - LEG.shin * Math.cos(h + kn);
      clear = Math.min(clear, ankleY - LEG.sole * Math.cos(pitch) - 0.15 * Math.abs(Math.sin(pitch)));
    }
    const flight = Math.max(0, runBob - 0.55) * 0.16 * w * m + walkBob * 0.012 * (1 - w) * m;
    const bob = (this.grounded ? -clear : 0) + flight + breathe;
    this.bob = this.springs.bob.update(bob, dt);
    this.body.position.y = this.bob;

    // lean: gait lean + forward acceleration; skid leans back; turns roll the body in
    let lean = mix(0.05, 0.3, w) * m + Math.max(-0.2, Math.min(0.2, this.accF * 0.02)) + ant * 0.15 - skid * 0.45;
    this.lean = ease(this.lean, lean, 10, dt);
    this.roll = ease(this.roll, Math.max(-0.28, Math.min(0.28, -turn * sp * 0.05)), 8, dt);
    this.body.rotation.set(-this.lean, 0, this.roll);
    this.chest.rotation.x = -mix(0.0, 0.08, w) * m; // runners drive from a forward chest

    // squash on contact, stretch in flight (sprint only), volume kept
    const sq = 1 + w * m * (this.grounded ? (bobN - 0.5) * 0.13 : 0.05) - ant * 0.08;
    this.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));

    // head: stays level-ish against the lean, nods on footfalls (spring)
    const headT = this.lean * 0.7 + this.chest.rotation.x * -0.5;
    this.neck.rotation.x = this.springs.head.update(headT - (bobN - 0.5) * 0.06 * w * m, dt);
    this.head.rotation.y = -this.chest.rotation.y * 0.6; // eyes forward through the twist
    // coat tails: the back panel streams out behind with speed and flutters; the front
    // panels ride on the thighs so the knees never punch through
    const speedN = Math.min(1, sp / TUNE.sprint), t = this.idleT;
    const flap = Math.sin(t * 17) * 0.07 * w * m + Math.sin(t * 2.1) * 0.015;
    this.coatBack.rotation.x = Math.min(0.04, this.springs.coat.update(-(0.04 + speedN * mix(0.25, 0.85, w)) - Math.max(-0.3, Math.min(0.3, this.accF * 0.03)) + flap, dt));
    for (const [panel, leg, spr, sx] of [[this.coatL, this.legL, this.springs.coatL, -1], [this.coatR, this.legR, this.springs.coatR, 1]]) {
      panel.rotation.x = Math.max(this.springs[sx < 0 ? 'coatL' : 'coatR'].update(Math.max(-0.05, leg.thigh.rotation.x * 0.95) - speedN * 0.15, dt), leg.thigh.rotation.x * 0.8);
      panel.rotation.z = sx * (0.04 + speedN * 0.22 * w);
    }
    // scarf tails: hang at rest, lift and stream back with speed, ripple along their length
    for (const [k, tl] of this.scarf.entries()) {
      const n = tl.segs.length, lift = 0.12 + speedN * mix(0.9, 1.45, w) + Math.max(0, -this.accF * 0.02);
      for (let i = 0; i < n; i++) {
        const share = i === 0 ? 0.55 : 0.45 / (n - 1);
        const ripple = Math.sin(t * (14 + k * 3) - i * 0.9) * (0.08 + 0.3 * speedN) + Math.sin(t * 1.3 - i * 0.6) * 0.04;
        tl.segs[i].rotation.x = tl.springs[i].update(-lift * share + (i ? ripple : ripple * 0.3), dt);
        tl.segs[i].rotation.z = tl.roll[i].update(Math.sin(t * 9 - i * 1.1 + k) * 0.12 * speedN - this.roll * 0.6 + (k ? -0.1 : 0.1), dt);
      }
    }
  }
}
