// Gradient sky dome + real sun position for Charlottesville (local clock).
import * as THREE from 'three';
import { ORIGIN } from './geo.js';

const RAD = Math.PI / 180;

/** Solar altitude/azimuth (radians) for a Date at ORIGIN. NOAA-style approximation, ~0.5° accuracy. */
export function sunPosition(date = new Date()) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (gmst * 15 + ORIGIN.lon) * RAD;
  const ha = lst - ra;
  const lat = ORIGIN.lat * RAD;
  const alt = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(ha));
  return { alt, az }; // az: 0 = north, clockwise
}

const DAY = { top: new THREE.Color(0x3d86c6), horizon: new THREE.Color(0xcfe3ef) };
const DUSK = { top: new THREE.Color(0x3a4f86), horizon: new THREE.Color(0xf2a774) };
const WHITE = new THREE.Color(0xffffff);
const NIGHT = { top: new THREE.Color(0x0b1430), horizon: new THREE.Color(0x26355c) };

export class Sky {
  constructor(scene) {
    this.uniforms = {
      top: { value: DAY.top.clone() },
      horizon: { value: DAY.horizon.clone() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww; // pin to far plane
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          float h = max(vDir.y, 0.0);
          vec3 col = mix(horizon, top, pow(h, 0.55));
          float s = max(dot(normalize(vDir), sunDir), 0.0);
          col += vec3(1.0, 0.9, 0.7) * (pow(s, 900.0) * 1.5 + pow(s, 12.0) * 0.18);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5d6b3a, 1.2);
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.Fog(DAY.horizon.clone(), 120, 900);
    this.scene = scene;
    this.sunDir = new THREE.Vector3();
    this.timeOverride = null; // hours, for testing (e.g. ?t=18.5)
  }

  update(camera) {
    const now = new Date();
    if (this.timeOverride != null) {
      now.setHours(Math.floor(this.timeOverride), (this.timeOverride % 1) * 60, 0, 0);
    }
    const { alt, az } = sunPosition(now);
    // world: -z north, +x east
    this.sunDir.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
    this.uniforms.sunDir.value.copy(this.sunDir);

    const a = alt / RAD;
    const day = THREE.MathUtils.smoothstep(a, -4, 12);
    const dusk = 1 - Math.abs(THREE.MathUtils.clamp(a, -8, 16) - 4) / 12;
    const t = this.uniforms.top.value, hz = this.uniforms.horizon.value;
    t.copy(NIGHT.top).lerp(DAY.top, day).lerp(DUSK.top, Math.max(dusk, 0) * 0.5);
    hz.copy(NIGHT.horizon).lerp(DAY.horizon, day).lerp(DUSK.horizon, Math.max(dusk, 0) * 0.75);
    this.scene.fog.color.copy(hz);

    this.sun.intensity = 0.25 + 2.9 * day;
    this.sun.color.setHSL(0.09, 0.6 * (1 - day) + 0.15, 0.62 + 0.3 * day);
    this.hemi.intensity = 0.55 + 0.75 * day;
    this.hemi.color.copy(t).lerp(WHITE, 0.5);

    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(camera.far * 0.9);
    return { alt: a, isNight: a < -4 };
  }
}
