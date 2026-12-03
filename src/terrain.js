// USGS 3DEP heightfield: loading, exact height queries and a chunked render mesh.
//
// heightAt() interpolates over the SAME triangles the GPU draws, so feet, trees
// and building bases sit exactly on the visible surface.
import * as THREE from 'three';
import { patchTerrainMaterial } from './materials.js';

const STRIDE = 1; // render every sample (2 m lidar DEM: stairs, banks and building pads read true)
const CHUNK_CELLS = 128; // cells per chunk side -> ~256 m chunks, frustum-culled

export class Terrain {
  constructor(buffer) {
    const h = new Float32Array(buffer, 0, 8);
    const [cols, rows, x0, z0, dx, dz, base, scale] = h;
    const raw = new Uint16Array(buffer, 32, cols * rows);

    // Downsample to render grid.
    this.cols = Math.floor((cols - 1) / STRIDE) + 1;
    this.rows = Math.floor((rows - 1) / STRIDE) + 1;
    this.x0 = x0;
    this.z0 = z0;
    this.dx = dx * STRIDE;
    this.dz = dz * STRIDE;
    this.heights = new Float32Array(this.cols * this.rows);
    // Re-zero so the Rotunda area sits near y=0 (keeps float precision & numbers readable).
    let ref = 0;
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++)
        this.heights[r * this.cols + c] = base + raw[r * STRIDE * cols + c * STRIDE] * scale;
    ref = this.sampleRaw(0, 0);
    for (let i = 0; i < this.heights.length; i++) this.heights[i] -= ref;
    this.seaLevelOffset = ref;
    this.minX = x0;
    this.minZ = z0;
    this.maxX = x0 + (this.cols - 1) * this.dx;
    this.maxZ = z0 + (this.rows - 1) * this.dz;
  }

  sampleRaw(x, z) {
    const c = Math.round((x - this.x0) / this.dx), r = Math.round((z - this.z0) / this.dz);
    return this.heights[Math.min(this.rows - 1, Math.max(0, r)) * this.cols + Math.min(this.cols - 1, Math.max(0, c))];
  }

  /** Height of the rendered surface at (x, z). Matches PlaneGeometry-style triangulation. */
  heightAt(x, z) {
    let fx = (x - this.x0) / this.dx, fz = (z - this.z0) / this.dz;
    fx = Math.min(this.cols - 1.0001, Math.max(0, fx));
    fz = Math.min(this.rows - 1.0001, Math.max(0, fz));
    const c = Math.floor(fx), r = Math.floor(fz);
    const u = fx - c, v = fz - r;
    const H = this.heights, W = this.cols;
    const a = H[r * W + c], d = H[r * W + c + 1]; // top-left, top-right
    const b = H[(r + 1) * W + c], e = H[(r + 1) * W + c + 1]; // bottom-left, bottom-right
    // triangles: (a, b, d) when u + v <= 1, else (b, e, d)
    if (u + v <= 1) return a + (d - a) * u + (b - a) * v;
    return e + (b - e) * (1 - u) + (d - e) * (1 - v);
  }

  /**
   * Levels a rectangle (centre, unit side axis u, half extents along u and across) to
   * height y, blending back to the surveyed surface over `margin` metres. Must run before
   * build(). Used for paved landings that are level in reality but not in the 2 m DEM.
   */
  flattenRect(cx, cz, ux, uz, halfU, halfV, y, margin = 2.5) {
    const R = Math.hypot(halfU, halfV) + margin;
    const c0 = Math.max(0, Math.floor((cx - R - this.x0) / this.dx)), c1 = Math.min(this.cols - 1, Math.ceil((cx + R - this.x0) / this.dx));
    const r0 = Math.max(0, Math.floor((cz - R - this.z0) / this.dz)), r1 = Math.min(this.rows - 1, Math.ceil((cz + R - this.z0) / this.dz));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const x = this.x0 + c * this.dx - cx, z = this.z0 + r * this.dz - cz;
        const a = Math.abs(x * ux + z * uz) - halfU, b = Math.abs(-x * uz + z * ux) - halfV;
        const out = Math.hypot(Math.max(a, 0), Math.max(b, 0));
        if (out >= margin) continue;
        const t = out / margin, w = 1 - t * t * (3 - 2 * t);
        const i = r * this.cols + c;
        this.heights[i] += (y - this.heights[i]) * w;
      }
  }

  reshape(x0, z0, x1, z1, fn) {
    const c0 = Math.max(0, Math.floor((x0 - this.x0) / this.dx)), c1 = Math.min(this.cols - 1, Math.ceil((x1 - this.x0) / this.dx));
    const r0 = Math.max(0, Math.floor((z0 - this.z0) / this.dz)), r1 = Math.min(this.rows - 1, Math.ceil((z1 - this.z0) / this.dz));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        const v = fn(this.x0 + c * this.dx, this.z0 + r * this.dz, this.heights[i]);
        if (v != null) this.heights[i] = v;
      }
  }

  /** Builds chunked terrain meshes textured with the painted ground map. */
  build(scene, groundMap) {
    const W = this.cols, H = this.heights;
    // Smooth normals from central differences over the whole field (no chunk seams).
    const normals = new Float32Array(W * this.rows * 3);
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < W; c++) {
        const hl = H[r * W + Math.max(0, c - 1)], hr = H[r * W + Math.min(W - 1, c + 1)];
        const hu = H[Math.max(0, r - 1) * W + c], hd = H[Math.min(this.rows - 1, r + 1) * W + c];
        const nx = (hl - hr) / (2 * this.dx), nz = (hu - hd) / (2 * this.dz);
        const inv = 1 / Math.hypot(nx, 1, nz);
        const i = (r * W + c) * 3;
        normals[i] = nx * inv;
        normals[i + 1] = inv;
        normals[i + 2] = nz * inv;
      }

    const mat = new THREE.MeshStandardMaterial({ map: groundMap.texture, roughness: 0.95, metalness: 0 });
    patchTerrainMaterial(mat, groundMap);
    const meshes = [];
    for (let r0 = 0; r0 < this.rows - 1; r0 += CHUNK_CELLS)
      for (let c0 = 0; c0 < W - 1; c0 += CHUNK_CELLS) {
        const r1 = Math.min(r0 + CHUNK_CELLS, this.rows - 1), c1 = Math.min(c0 + CHUNK_CELLS, W - 1);
        const cw = c1 - c0 + 1, rh = r1 - r0 + 1;
        const pos = new Float32Array(cw * rh * 3), nor = new Float32Array(cw * rh * 3), uv = new Float32Array(cw * rh * 2);
        for (let r = r0, k = 0; r <= r1; r++)
          for (let c = c0; c <= c1; c++, k++) {
            const x = this.x0 + c * this.dx, z = this.z0 + r * this.dz, gi = r * W + c;
            pos[k * 3] = x;
            pos[k * 3 + 1] = H[gi];
            pos[k * 3 + 2] = z;
            nor[k * 3] = normals[gi * 3];
            nor[k * 3 + 1] = normals[gi * 3 + 1];
            nor[k * 3 + 2] = normals[gi * 3 + 2];
            uv[k * 2] = (x - groundMap.ox) / groundMap.widthM;
            uv[k * 2 + 1] = 1 - (z - groundMap.oz) / groundMap.heightM;
          }
        const idx = new Uint32Array((cw - 1) * (rh - 1) * 6);
        for (let r = 0, k = 0; r < rh - 1; r++)
          for (let c = 0; c < cw - 1; c++) {
            const a = r * cw + c, d = a + 1, b = a + cw, e = b + 1;
            idx.set([a, b, d, b, e, d], k);
            k += 6;
          }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeBoundingSphere();
        const m = new THREE.Mesh(g, mat);
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        scene.add(m);
        meshes.push(m);
      }
    return meshes.length;
  }
}
