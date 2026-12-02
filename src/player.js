// Rounded, trainer-style student avatar + third-person character controller.
// Feel: exponential acceleration/deceleration, coyote time, jump buffering,
// reduced air control, smooth turn-to-face.
import * as THREE from 'three';

const UVA_NAVY = 0x232d4b;
const UVA_ORANGE = 0xe57200;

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
/** Rounded box: a box with bevelled edges, for the backpack and torso. */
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

const SKIN = 0xf0c4a2, HAIR = 0x3b2a20, JEANS = 0x3a4f7a, SHOE = 0xf4f1ea, SOLE = 0xd8452f;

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

    // A trainer-style student, ~1.65 m: slightly large head and hands, rounded limbs.
    // Faces -z; the backpack is on +z.
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const torso = part(softBox(0.44, 0.52, 0.26, 0.09), UVA_NAVY, 0, 1.12, 0);
    const hem = part(softBox(0.46, 0.08, 0.28, 0.035), UVA_ORANGE, 0, 0.88, 0);
    const collar = part(new THREE.TorusGeometry(0.1, 0.03, 8, 16), UVA_ORANGE, 0, 1.38, 0);
    collar.rotation.x = Math.PI / 2;
    const zip = part(new THREE.BoxGeometry(0.025, 0.42, 0.01), 0xf4efe2, 0, 1.12, -0.135);
    const hips = part(softBox(0.4, 0.2, 0.24, 0.08), JEANS, 0, 0.84, 0);
    const pack = part(softBox(0.36, 0.42, 0.18, 0.07), UVA_ORANGE, 0, 1.13, 0.2);
    const flap = part(softBox(0.3, 0.16, 0.06, 0.025), 0xc65f00, 0, 1.24, 0.3);
    const strapL = part(new THREE.BoxGeometry(0.05, 0.46, 0.02), 0x1b2238, -0.13, 1.14, -0.135);
    const strapR = part(new THREE.BoxGeometry(0.05, 0.46, 0.02), 0x1b2238, 0.13, 1.14, -0.135);

    const head = new THREE.Group();
    head.position.y = 1.6;
    const neck = part(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 10), SKIN, 0, -0.16, 0);
    const face = part(new THREE.SphereGeometry(0.17, 20, 16), SKIN);
    face.scale.set(1, 1.06, 0.98);
    const hair = part(new THREE.SphereGeometry(0.178, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), HAIR, 0, 0.012, 0.012);
    const cap = part(new THREE.SphereGeometry(0.182, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), UVA_ORANGE, 0, 0.03, 0);
    const brim = part(new THREE.CylinderGeometry(0.15, 0.15, 0.022, 20, 1, false, Math.PI * 0.5, Math.PI), UVA_NAVY, 0, 0.075, -0.1);
    brim.scale.set(1, 1, 0.75);
    const badge = part(new THREE.CircleGeometry(0.035, 12), 0xffffff, 0, 0.14, -0.155);
    badge.rotation.x = -0.55;
    badge.rotation.y = Math.PI;
    const eyeL = part(new THREE.CapsuleGeometry(0.018, 0.02, 4, 8), 0x1d1a22, -0.06, 0.0, -0.158);
    const eyeR = part(new THREE.CapsuleGeometry(0.018, 0.02, 4, 8), 0x1d1a22, 0.06, 0.0, -0.158);
    head.add(neck, face, hair, cap, brim, badge, eyeL, eyeR);

    const limb = (x, y, parts) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      for (const p of parts) pivot.add(p);
      body.add(pivot);
      return pivot;
    };
    const arm = (sx) => [
      part(capsule(0.065, 0.36), UVA_NAVY, 0, -0.22, 0),
      part(new THREE.TorusGeometry(0.066, 0.018, 6, 12), UVA_ORANGE, 0, -0.42, 0),
      part(new THREE.SphereGeometry(0.07, 12, 10), SKIN, sx * 0.005, -0.5, 0),
    ];
    this.armL = limb(-0.29, 1.34, arm(-1));
    this.armR = limb(0.29, 1.34, arm(1));
    this.armL.children[1].rotation.x = this.armR.children[1].rotation.x = Math.PI / 2;
    const leg = () => [
      part(capsule(0.085, 0.5), JEANS, 0, -0.33, 0),
      part(softBox(0.17, 0.11, 0.28, 0.05), SHOE, 0, -0.69, -0.04),
      part(softBox(0.175, 0.035, 0.29, 0.015), SOLE, 0, -0.74, -0.04),
    ];
    this.legL = limb(-0.11, 0.78, leg());
    this.legR = limb(0.11, 0.78, leg());

    body.add(torso, hem, collar, zip, hips, pack, flap, strapL, strapR, head);
    this.body = body;
    this.head = head;
    this.root = root;
    scene.add(root);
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

    // ---- facing & animation ----
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (this.speed > 0.3) {
      const target = Math.atan2(-this.vel.x, -this.vel.z);
      let d = target - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.facing += d * (1 - Math.exp(-TUNE.turnRate * dt));
    }
    this.phase += dt * (this.grounded ? this.speed * 2.1 : 0);
    const swing = this.grounded ? Math.min(this.speed / TUNE.walk, 1.4) * 0.65 : 0.35;
    const s = Math.sin(this.phase);
    this.legL.rotation.x = s * swing;
    this.legR.rotation.x = -s * swing;
    this.armL.rotation.x = -s * swing * 0.9;
    this.armR.rotation.x = s * swing * 0.9;
    this.body.position.y = this.grounded ? Math.abs(Math.cos(this.phase)) * 0.05 * Math.min(this.speed / 3, 1) : 0;
    this.body.rotation.x = this.speed > TUNE.walk + 1 ? -0.12 : 0; // lean into sprint

    this.root.position.copy(this.pos);
    this.root.rotation.y = this.facing;
  }
}
