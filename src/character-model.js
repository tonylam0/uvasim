// Optional skinned character: loads a rigged glTF and drives its skeleton from the
// procedural rig in player.js, so the same gait (walk, sprint, skid, jump) plays on it.
// Bones are found by name (Mixamo, VRM, Blender/Rigify, Unreal and Biped naming all work).
// If the file is missing or has no usable skeleton, the procedural avatar stays.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// glTF characters face +z; the procedural rig faces -z.
const MODEL_YAW = Math.PI;
const HIP_JOINT = 0.86; // procedural thigh pivot height (m): the model is scaled so its legs match

const ALIASES = {
  hips: ['hips', 'pelvis'],
  spine: ['spine', 'spine0', 'spine00', 'spine1', 'spine01', 'spine2', 'spine02', 'spine3', 'chest', 'upperchest'],
  neck: ['neck', 'neck1', 'neck01'],
  head: ['head'],
  thigh: ['upleg', 'thigh', 'upperleg', 'thigh01'],
  shin: ['leg', 'calf', 'shin', 'lowerleg', 'knee', 'calf01'],
  foot: ['foot', 'ankle'],
  upper: ['arm', 'upperarm', 'upperarm01'],
  fore: ['forearm', 'lowerarm', 'elbow', 'forearm01'],
};
const PREFIX = /^(mixamorig\d*|j|bip|bip0?1|c|def|org|b|bn|bone|jnt|cc|base)$/;

/** Splits a bone name into {key, side}: 'mixamorig:LeftUpLeg' -> {key: 'upleg', side: 'L'}. */
function parseBone(name) {
  const tokens = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let side = '';
  const rest = [];
  for (const t of tokens) {
    if (t === 'left' || t === 'l') side = 'L';
    else if (t === 'right' || t === 'r') side = 'R';
    else if (!PREFIX.test(t)) rest.push(t);
  }
  return { key: rest.join(''), side };
}

function findBones(root) {
  const found = {};
  root.traverse((o) => {
    if (!o.isBone) return;
    const { key, side } = parseBone(o.name);
    for (const [role, names] of Object.entries(ALIASES)) {
      if (!names.includes(key)) continue;
      const id = role + side;
      if (!found[id]) found[id] = o; // traversal is parent-first: keep the topmost match
    }
  });
  return found;
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Accumulated rotation of `node` relative to `ancestor` (ignores the body's squash scale). */
function rotationUnder(node, ancestor, out) {
  out.identity();
  for (let o = node; o && o !== ancestor; o = o.parent) out.premultiply(o.quaternion);
  return out;
}

export async function loadCharacterModel(player, url) {
  let gltf;
  try {
    gltf = await new GLTFLoader().loadAsync(url);
  } catch {
    return null; // no model supplied: keep the procedural avatar
  }
  const model = gltf.scene;
  const bones = findBones(model);
  const need = ['hips', 'thighL', 'thighR', 'shinL', 'shinR', 'upperL', 'upperR', 'foreL', 'foreR'];
  const missing = need.filter((k) => !bones[k]);
  if (missing.length) {
    console.warn(`[character] ${url}: no bones for ${missing.join(', ')}; keeping the built-in avatar`);
    return null;
  }

  // Holder sits in the body group, so bob, lean and squash-and-stretch still apply.
  const holder = new THREE.Group();
  holder.rotation.y = MODEL_YAW;
  holder.add(model);
  model.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false; // bind-pose bounds don't follow the animation
    }
  });

  // Scale so the hip joints sit at the procedural rig's hip height (feet then stay planted),
  // then stand the soles on the ground.
  model.updateMatrixWorld(true);
  const hipY = (bones.thighL.getWorldPosition(_v).y + bones.thighR.getWorldPosition(_v2).y) / 2;
  const box = new THREE.Box3().setFromObject(model);
  const s = HIP_JOINT / Math.max(1e-3, hipY - box.min.y);
  model.scale.setScalar(s);
  model.position.y = -box.min.y * s;

  player.root.traverse((o) => { if (o.isMesh) o.visible = false; });
  player.body.add(holder);
  holder.updateMatrixWorld(true);

  // Each driven bone: its procedural pivot, and its rest orientation in holder space.
  // Limbs are straightened to hang down first, so T-pose and A-pose rigs both work.
  const P = player;
  const pairs = [
    ['hips', P.hips], ['spine', P.chest], ['neck', P.neck], ['head', P.head],
    ['thighL', P.legL.thigh, 'shinL'], ['shinL', P.legL.shin, 'footL'], ['footL', P.legL.foot],
    ['thighR', P.legR.thigh, 'shinR'], ['shinR', P.legR.shin, 'footR'], ['footR', P.legR.foot],
    ['upperL', P.armL.upper, 'foreL'], ['foreL', P.armL.fore, 'handL'],
    ['upperR', P.armR.upper, 'foreR'], ['foreR', P.armR.fore, 'handR'],
  ];
  const drive = [];
  for (const [id, pivot, childId] of pairs) {
    const bone = bones[id];
    if (!bone) continue;
    const rest = rotationUnder(bone, holder, new THREE.Quaternion());
    const child = childId && (bones[childId] || bone.children.find((c) => c.isBone));
    if (child) {
      const dir = holder.worldToLocal(child.getWorldPosition(_v)).sub(holder.worldToLocal(bone.getWorldPosition(_v2))).normalize();
      if (dir.lengthSq() > 0) rest.premultiply(_q.setFromUnitVectors(dir, DOWN));
    }
    let depth = 0;
    for (let o = bone; o; o = o.parent) depth++;
    drive.push({ bone, pivot, rest, depth });
  }
  drive.sort((a, b) => a.depth - b.depth); // parents before children

  // Procedural pivots live in body space; the model in holder space (yawed by MODEL_YAW).
  const yaw = holder.quaternion.clone(), yawInv = yaw.clone().invert();
  const parentQ = new THREE.Quaternion(), want = new THREE.Quaternion();
  const skin = {
    model,
    sync() {
      for (const d of drive) {
        // wanted orientation in holder space = pivot rotation (conjugated into holder space) * rest
        rotationUnder(d.pivot, player.body, _q2);
        want.copy(yawInv).multiply(_q2).multiply(yaw).multiply(d.rest);
        rotationUnder(d.bone.parent, holder, parentQ);
        d.bone.quaternion.copy(parentQ.invert().multiply(want));
      }
    },
  };
  player.skin = skin;
  return skin;
}
