// Blocky student avatar + third-person character controller.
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

function box(w, h, d, color, pivotTop = false) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (pivotTop) g.translate(0, -h / 2, 0);
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color }));
  m.castShadow = true;
  return m;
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

    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const torso = box(0.56, 0.62, 0.3, UVA_NAVY);
    torso.position.y = 1.18;
    const stripe = box(0.57, 0.1, 0.31, UVA_ORANGE);
    stripe.position.y = 1.18;
    const backpack = box(0.4, 0.46, 0.16, UVA_ORANGE);
    backpack.position.set(0, 1.2, 0.23);
    const head = box(0.34, 0.34, 0.32, 0xe0b394);
    head.position.y = 1.68;
    const hair = box(0.36, 0.12, 0.34, 0x3a2a1e);
    hair.position.y = 1.86;

    const limb = (x, y, w, h, color) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      pivot.add(box(w, h, w, color, true));
      body.add(pivot);
      return pivot;
    };
    this.armL = limb(-0.36, 1.46, 0.15, 0.6, UVA_NAVY);
    this.armR = limb(0.36, 1.46, 0.15, 0.6, UVA_NAVY);
    this.legL = limb(-0.14, 0.87, 0.2, 0.8, 0x34405e);
    this.legR = limb(0.14, 0.87, 0.2, 0.8, 0x34405e);
    for (const leg of [this.legL, this.legR]) {
      const shoe = box(0.22, 0.1, 0.32, 0xf2f2f2);
      shoe.position.set(0, -0.82, -0.05);
      leg.add(shoe);
    }
    body.add(torso, stripe, backpack, head, hair);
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
