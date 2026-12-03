// Sprint effects that live in the world: dust puffs kicked up at footfalls and skids.
// One pooled THREE.Points draw call; soft round puffs that swell, rise and fade.
import * as THREE from 'three';

const N = 64;
const LIFE = 0.45;

export class Dust {
  constructor(scene) {
    this.pos = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.age = new Float32Array(N).fill(LIFE);
    this.size = new Float32Array(N);
    this.alpha = new Float32Array(N);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); // positions move every frame
    this.uniforms = { uScale: { value: 500 }, uColor: { value: new THREE.Color('#e6dccb') } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha;
        uniform float uScale; varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uScale / max(-mv.z, 0.1);
          vA = alpha;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float d = dot(q, q) * 4.0;
          float a = vA * smoothstep(1.0, 0.25, d);
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * (0.92 + 0.08 * (1.0 - d)), a);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
  }

  /** A puff at a footfall; strength 0..1 (sprint amount), above 1 for a skid burst. */
  puff(x, y, z, strength, dirX = 0, dirZ = 0) {
    const n = strength > 1 ? 7 : 2 + Math.round(strength * 2);
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % N;
      const a = Math.random() * Math.PI * 2, r = 0.15 + Math.random() * 0.25;
      this.pos[i * 3] = x + Math.cos(a) * 0.12;
      this.pos[i * 3 + 1] = y + 0.05;
      this.pos[i * 3 + 2] = z + Math.sin(a) * 0.12;
      // kicked back against the run, spreading sideways, rising a little
      this.vel[i * 3] = Math.cos(a) * r - dirX * 1.2 * Math.min(strength, 1);
      this.vel[i * 3 + 1] = 0.35 + Math.random() * 0.3;
      this.vel[i * 3 + 2] = Math.sin(a) * r - dirZ * 1.2 * Math.min(strength, 1);
      this.age[i] = 0;
      this.size[i] = 0;
    }
  }

  update(dt, camera, renderer) {
    // point size in pixels for a 1 m puff at 1 m distance
    this.uniforms.uScale.value = (renderer.domElement.height / 2) / Math.tan((camera.fov * Math.PI) / 360);
    for (let i = 0; i < N; i++) {
      if (this.age[i] >= LIFE) { this.alpha[i] = 0; continue; }
      this.age[i] += dt;
      const t = Math.min(1, this.age[i] / LIFE);
      const drag = Math.exp(-4 * dt);
      this.vel[i * 3] *= drag; this.vel[i * 3 + 2] *= drag; this.vel[i * 3 + 1] *= Math.exp(-2 * dt);
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = 0.25 + 0.45 * Math.sqrt(t);
      this.alpha[i] = 0.55 * (1 - t) * (1 - t) * Math.min(1, t * 8);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = g.attributes.size.needsUpdate = g.attributes.alpha.needsUpdate = true;
  }
}
