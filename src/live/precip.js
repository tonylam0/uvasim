// Rain / snow: one static LineSegments buffer animated entirely on the GPU.
// Each drop has a random seed inside a box; the vertex shader moves it by time and
// wind and wraps it around the camera, so drops stay put in the world as you walk
// and the CPU does no per-drop work.
import * as THREE from 'three';

const COUNT = 6000;
const BOX = 60; // metres, horizontal size of the box around the camera
const HEIGHT = 30;

export class Precipitation {
  constructor(scene) {
    const seeds = new Float32Array(COUNT * 2 * 3);
    const tail = new Float32Array(COUNT * 2);
    for (let i = 0; i < COUNT; i++) {
      const x = Math.random() * BOX, y = Math.random() * HEIGHT, z = Math.random() * BOX;
      seeds.set([x, y, z, x, y, z], i * 6);
      tail[i * 2 + 1] = 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    geo.setAttribute('tail', new THREE.BufferAttribute(tail, 1));

    this.uniforms = {
      time: { value: 0 },
      cam: { value: new THREE.Vector3() },
      fall: { value: 11 }, // m/s
      wind: { value: new THREE.Vector2() },
      streak: { value: 0.045 }, // seconds of motion blur
      flutter: { value: 0 },
      color: { value: new THREE.Color(0xaabbd0) },
      opacity: { value: 0.5 },
      density: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float time, fall, streak, flutter, density;
        uniform vec3 cam; uniform vec2 wind;
        attribute float tail;
        varying float vFade;
        void main() {
          vec3 s = position;
          float id = s.x * 12.9898 + s.z * 78.233;
          float t = time - tail * streak;
          vec3 vel = vec3(wind.x, -fall, wind.y);
          vec3 p = s + vel * t;
          p.x += sin(t * 1.3 + id) * flutter;
          p.z += cos(t * 1.1 + id * 1.7) * flutter;
          // wrap into the box centred on the camera
          p.xz = mod(p.xz - cam.xz + ${BOX / 2}.0, ${BOX}.0) - ${BOX / 2}.0 + cam.xz;
          p.y = mod(p.y - cam.y + ${HEIGHT / 2}.0, ${HEIGHT}.0) - ${HEIGHT / 2}.0 + cam.y;
          // thin out by density (hash on seed) and fade at the box edges
          float keep = step(fract(sin(id) * 43758.5453), density);
          vec2 d = abs(p.xz - cam.xz) / ${BOX / 2}.0;
          vFade = keep * (1.0 - smoothstep(0.6, 1.0, max(d.x, d.y)));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color; uniform float opacity;
        varying float vFade;
        void main() {
          if (vFade < 0.01) discard;
          gl_FragColor = vec4(color, opacity * vFade);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.LineSegments(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  set(state) {
    const u = this.uniforms;
    this.mesh.visible = state.precip !== 'none';
    const from = (state.windFromDeg * Math.PI) / 180; // wind blows FROM this bearing
    const speed = Math.min(state.windMs, 12);
    // bearing -> world: north is -z, east is +x; wind travels opposite to "from"
    u.wind.value.set(-Math.sin(from) * speed, Math.cos(from) * speed);
    u.density.value = 0.25 + 0.75 * state.intensity;
    if (state.precip === 'snow') {
      u.fall.value = 1.4;
      u.streak.value = 0.06;
      u.flutter.value = 0.5;
      u.color.value.set(0xffffff);
      u.opacity.value = 0.9;
      u.wind.value.multiplyScalar(0.4);
    } else {
      u.fall.value = 11;
      u.streak.value = 0.045;
      u.flutter.value = 0;
      u.color.value.set(0xaabbd0);
      u.opacity.value = 0.45;
    }
  }

  update(dt, camera) {
    if (!this.mesh.visible) return;
    this.uniforms.time.value = (this.uniforms.time.value + dt) % 3600; // keep float precision
    this.uniforms.cam.value.copy(camera.position);
  }
}
