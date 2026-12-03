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

const DAY = { top: new THREE.Color(0x3583e0), horizon: new THREE.Color(0xa6d6f4) }; // blue zenith over a clear, bright horizon
const DUSK = { top: new THREE.Color(0x3a4f86), horizon: new THREE.Color(0xf2a774) };
const WHITE = new THREE.Color(0xffffff);
const GREY = new THREE.Color();
// golden hour, after shader packs: violet-blue zenith over a peach horizon
const GOLD = { top: new THREE.Color(0x6a86c8), horizon: new THREE.Color(0xffa24f) };
const NIGHT = { top: new THREE.Color(0x0b1430), horizon: new THREE.Color(0x26355c) };

export class Sky {
  constructor(scene) {
    this.uniforms = {
      top: { value: DAY.top.clone() },
      horizon: { value: DAY.horizon.clone() },
      horizonAway: { value: DAY.horizon.clone() }, // horizon opposite the sun, kept clear of golden-hour warmth
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      cover: { value: 0.2 }, // cloud cover 0..1
      cloudCol: { value: new THREE.Color(0xffffff) },
      cloudOff: { value: new THREE.Vector2() },
      night: { value: 0 },
      flash: { value: 0 },
      glow: { value: new THREE.Color(0xffb366) }, // sun halo / in-scatter colour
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
        uniform vec3 top; uniform vec3 horizon; uniform vec3 horizonAway; uniform vec3 sunDir; uniform vec3 cloudCol;
        uniform vec2 cloudOff; uniform float cover; uniform float night; uniform float flash; uniform vec3 glow;
        varying vec3 vDir;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
          return v;
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          float s = max(dot(d, sunDir), 0.0);
          float toward = dot(normalize(d.xz + vec2(1e-5, 0.0)), normalize(sunDir.xz + vec2(1e-5, 0.0))) * 0.5 + 0.5;
          // on the sun side the warm band climbs higher before the blue takes over
          vec3 col = mix(mix(horizonAway, horizon, toward * toward), top, pow(h, 0.45 + 0.5 * toward * toward));
          float clear = 1.0 - cover;
          // stars: one jittered point per cell of a grid on the sphere
          if (night > 0.01 && d.y > 0.0) {
            vec3 g = d * 240.0, cell = floor(g);
            float r = hash3(cell);
            vec3 c = fract(g) - 0.5 - (vec3(hash3(cell + 1.3), hash3(cell + 2.7), hash3(cell + 4.1)) - 0.5) * 0.6;
            float star = step(0.975, r) * smoothstep(0.09, 0.0, length(c)) * (0.4 + 0.6 * fract(r * 91.0));
            col += vec3(0.9, 0.93, 1.0) * star * night * clear * smoothstep(0.0, 0.15, d.y);
          }
          // sun disc + glow, hidden behind cloud
          // warm in-scatter around the sun, strongest at the horizon, then halo and disc
          col = mix(col, glow * 1.08, pow(s, 2.0) * (1.0 - 0.6 * h) * 0.65);
          col += glow * (pow(s, 5.0) * 0.16 + pow(s, 60.0) * 0.22);
          col += vec3(1.0, 0.93, 0.78) * pow(s, 1600.0) * 5.0 * clear;
          // clouds: fbm on a plane above the camera
          if (d.y > 0.0 && cover > 0.01) {
            vec2 uv = d.xz / (d.y + 0.12) * 0.9 + cloudOff;
            float n = fbm(uv);
            float c = smoothstep(1.0 - cover * 0.95, 1.15 - cover * 0.8, n + cover * 0.25);
            c *= smoothstep(0.0, 0.18, d.y);
            float lit = 0.75 + 0.25 * smoothstep(0.3, 0.8, n) + pow(s, 6.0) * 0.4;
            // puffy clouds: sun-side edges catch gold, the rest stays soft lilac-white
            col = mix(col, cloudCol * lit + glow * pow(s, 3.0) * 0.55, c * 0.92);
          }
          col += flash * vec3(0.75, 0.8, 1.0);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x6f7f3c, 1.2);
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.Fog(DAY.horizon.clone(), 220, 1500);
    this.scene = scene;
    this.sunDir = new THREE.Vector3();
    this.timeOverride = null; // hours, for testing (e.g. ?t=18.5)
    this.weather = { cloud: 0.34, fog: 0, precip: 'none', intensity: 0, storm: false, windMs: 2, windFromDeg: 270 };
    this.flashT = 0;
    this.nextFlash = 6;
  }

  setWeather(w) {
    this.weather = w;
    this.envT = Infinity; // re-light from the new sky
  }

  /** Image-based lighting: a blurred cube map of this sky (PMREM), refreshed every 20 s. */
  attachEnvironment(renderer, scene) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(this.mesh.geometry, this.mesh.material));
    this.envTarget = null;
    this.envT = Infinity;
    this.hemiScale = 0.35; // the environment now provides most of the sky light
    scene.environmentIntensity = 1;
  }

  refreshEnvironment() {
    const old = this.envTarget;
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.04, 0.1, 10);
    this.scene.environment = this.envTarget.texture;
    old?.dispose();
    this.envT = 0;
  }

  update(camera, dt = 0) {
    // fixed spring day (high, warm sun); timeOverride picks the hour
    const now = new Date(2026, 3, 22);
    const h = this.timeOverride ?? 15;
    now.setHours(Math.floor(h), (h % 1) * 60, 0, 0);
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
    const warm = 1 - THREE.MathUtils.smoothstep(a, 6, 42); // golden-hour amount
    this.warm = warm;
    const away = this.uniforms.horizonAway.value.copy(hz).lerp(GOLD.horizon, warm * 0.3);
    t.lerp(GOLD.top, warm * 0.35);
    hz.lerp(GOLD.horizon, warm * 0.8);
    const w = this.weather, cover = w.cloud;
    // overcast: pull sky toward grey, darker when it is raining
    const gloom = cover * cover * (0.55 + 0.25 * w.intensity);
    GREY.setRGB(0.52, 0.56, 0.6).multiplyScalar(0.25 + 0.75 * day);
    t.lerp(GREY, gloom);
    hz.lerp(GREY, gloom * 0.8);
    away.lerp(GREY, gloom * 0.8);
    // haze takes the horizon's colour so distance melts into the sky: gold toward the sun,
    // softer and cooler away from it (the post pass blends the two by view direction)
    this.scene.fog.color.copy(hz);
    this.hazeAway = away;
    // fog distance: clear 120..900 m, thick fog 12..160 m
    // aerial perspective: distance turns soft blue early, like a painted backdrop
    this.scene.fog.near = THREE.MathUtils.lerp(70, 12, w.fog);
    this.scene.fog.far = THREE.MathUtils.lerp(900, 160, w.fog);
    // haze is a post pass (stylize.js); scene fog only finishes the far distance, where the
    // depth buffer can no longer tell hills from sky
    if (this.postAtmosphere) { this.scene.fog.near = 650; this.scene.fog.far = 1500; }

    const u = this.uniforms;
    u.cover.value = cover;
    u.night.value = 1 - THREE.MathUtils.smoothstep(a, -12, -4);
    u.cloudCol.value.copy(hz).lerp(WHITE, 0.15 + 0.6 * day * (1 - 0.6 * w.intensity)).multiplyScalar(0.35 + 0.65 * day);
    // drift clouds downwind. Wind blows FROM windFromDeg, i.e. travels along
    // (-sin, +cos) in world xz; features move opposite to the texture offset.
    const from = (w.windFromDeg * Math.PI) / 180, sp = 0.004 * (1 + w.windMs);
    u.cloudOff.value.x += Math.sin(from) * sp * dt;
    u.cloudOff.value.y -= Math.cos(from) * sp * dt;

    // lightning: double flash every few seconds in a thunderstorm
    let flash = 0;
    if (w.storm) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) { this.flashT = 0.35; this.nextFlash = 4 + Math.random() * 10; }
      if (this.flashT > 0) {
        this.flashT -= dt;
        flash = this.flashT > 0.25 || (this.flashT > 0.05 && this.flashT < 0.15) ? 0.8 : 0;
      }
    }
    u.flash.value = flash * 0.6;

    const sunDim = 1 - 0.75 * cover * cover;
    this.sun.intensity = (0.25 + 3.6 * day) * sunDim;
    // warm gold sunlight, deepening to orange as the sun drops
    this.sun.color.setHSL(0.1 - 0.035 * warm, Math.min(1, 0.6 * (1 - day) + 0.32 + 0.6 * warm), 0.62 + 0.27 * day - 0.18 * warm);
    this.sun.intensity *= 1 + 0.45 * warm;
    u.glow.value.copy(this.sun.color).lerp(GOLD.horizon, 0.6);
    this.hemi.intensity = ((0.55 + 0.75 * day) * (1 - 0.15 * cover)) * (this.hemiScale ?? 1) + flash * 2.5;
    this.night = 1 - THREE.MathUtils.smoothstep(a, -8, 2);
    if (this.pmrem) {
      this.envT += dt;
      if (this.envT > 20) this.refreshEnvironment();
    }
    // cool, blue-violet skylight in the shade; warm bounce from the ground
    this.hemi.color.copy(t).lerp(WHITE, 0.45);
    this.hemi.groundColor.setHex(0x7d6a40);
    this.shadowStrength = sunDim;

    this.mesh.position.copy(camera.position);
    this.mesh.scale.setScalar(camera.far * 0.9);
    return { alt: a, isNight: a < -4 };
  }
}
