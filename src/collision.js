// Highest ledge the player walks up without jumping (a stair riser is ~0.18 m).
const STEP_UP = 0.35;
// Ledges lower than FOOT_ZONE above the feet collide with a foot-sized circle.
const FOOT_ZONE = 0.75, FOOT_R = 0.12;
// Colliders may have an underside (y0): a player this tall walks beneath them.
const HEAD = 1.75;
// 2D circle-vs-footprint collision on a uniform grid. Allocation-free per query.
import { pointInRing } from './world.js';

const CELL = 32;

export class Collider {
  constructor(colliders) {
    this.grid = new Map();
    this.stamp = 0;
    for (const c of colliders) {
      c._seen = 0;
      for (let gx = Math.floor(c.minX / CELL); gx <= Math.floor(c.maxX / CELL); gx++)
        for (let gz = Math.floor(c.minZ / CELL); gz <= Math.floor(c.maxZ / CELL); gz++) {
          const k = gx * 73856093 ^ gz * 19349663;
          let a = this.grid.get(k);
          if (!a) this.grid.set(k, (a = []));
          a.push(c);
        }
    }
    this._out = { x: 0, z: 0 };
  }

  _each(x, z, r, fn) {
    this.stamp++;
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++)
      for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++) {
        const a = this.grid.get(gx * 73856093 ^ gz * 19349663);
        if (!a) continue;
        for (const c of a) {
          if (c._seen === this.stamp) continue;
          c._seen = this.stamp;
          if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) continue;
          if (fn(c) === true) return true;
        }
      }
    return false;
  }

  // Closest point on ring boundary to (x,z); writes into this._out, returns squared distance.
  _closest(x, z, p) {
    let best = Infinity, bx = 0, bz = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      const ax = p[j], az = p[j + 1], ex = p[i] - ax, ez = p[i + 1] - az;
      const len2 = ex * ex + ez * ez || 1e-9;
      let t = ((x - ax) * ex + (z - az) * ez) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = ax + ex * t, cz = az + ez * t;
      const d = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (d < best) { best = d; bx = cx; bz = cz; }
    }
    this._out.x = bx;
    this._out.z = bz;
    return best;
  }

  /** Push a circle (pos.x, pos.z, radius r) out of buildings. Ignores buildings below footY. */
  resolve(pos, r, footY = 0) {
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      this._each(pos.x, pos.z, r, (c) => {
        if (footY >= c.h - STEP_UP) return; // low ledges and stair treads are stepped onto, not pushed against
        if (c.y0 != null && footY + HEAD <= c.y0) return; // overhead (a passage ceiling): walk under it
        // Knee-high things (stairs, curbs, plinths) are tested with the feet, not the whole
        // body circle: the body is wider than a tread (0.31 m), so it would otherwise reach
        // the step after next, two risers up, and treat the flight as a wall.
        const rr = c.h - footY < FOOT_ZONE ? FOOT_R : r;
        const inside = pointInRing(pos.x, pos.z, c.p);
        const d2 = this._closest(pos.x, pos.z, c.p);
        if (!inside && d2 >= rr * rr) return;
        const d = Math.sqrt(d2) || 1e-6;
        let nx = (pos.x - this._out.x) / d, nz = (pos.z - this._out.z) / d;
        if (inside) { nx = -nx; nz = -nz; }
        pos.x = this._out.x + nx * rr;
        pos.z = this._out.z + nz * rr;
        moved = true;
      });
      if (!moved) break;
    }
  }

  /** Is (x,z) inside any building taller than y? Used by the camera spring arm. */
  blocked(x, z, y) {
    return this._each(x, z, 0, (c) => y < c.h && (c.y0 == null || y > c.y0) && pointInRing(x, z, c.p));
  }

  /** Highest roof under (x,z) that is at or below maxY, or -Infinity. Lets players stand on roofs. */
  floorAt(x, z, maxY) {
    let floor = -Infinity;
    this._each(x, z, 0, (c) => {
      if (c.h <= maxY + STEP_UP && c.h > floor && pointInRing(x, z, c.p)) floor = c.h;
    });
    return floor;
  }
}
