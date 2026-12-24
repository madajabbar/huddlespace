// Avatar 3D dari file GLB/VRM unggahan pengguna.
// - Tinggi dinormalisasi setara avatar chibi (±1,72), kaki di lantai,
//   pusat XZ di titik avatar, hadap mengikuti arah gerak (root avatar).
// - Klip animasi bawaan dicari dari namanya: idle / walk / run (crossfade),
//   termasuk variasi nama umum (locomotion, sprint, breathing, dst).
// - Rig/tulang saja tidak memberi animasi: model bertulang humanoid tanpa
//   klip untuk keadaan geraknya diberi pose prosedural (lengan turun
//   natural + napas halus saat diam, ayunan lengan/kaki saat jalan/lari),
//   supaya tidak tampil T-pose. Model tanpa tulang yang dikenali tetap
//   tampil apa adanya dengan goyangan badan prosedural.
// - Gagal muat/rusak/terlalu berat: promise menolak dengan pesan Bahasa
//   Indonesia; pemanggil kembali ke avatar chibi, scene tidak macet.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export const MODEL_TARGET_HEIGHT = 1.72;
const MAX_TRIANGLES = 1_600_000;

// Cache hasil parse per URL (URL berversi dari server, immutable): pemain
// lain dengan model sama tidak mengunduh/mengurai ulang. Clone per avatar
// supaya pose/animasi tiap orang mandiri; geometri/material berbagi.
const cache = new Map();
const loader = new GLTFLoader();

function loadGltf(url) {
  if (!cache.has(url)) {
    if (cache.size > 8) cache.delete(cache.keys().next().value);
    cache.set(url, loader.loadAsync(url));
  }
  return cache.get(url);
}

function pickClip(clips, patterns, exclude) {
  for (const re of patterns) {
    const hit = clips.find((c) => {
      const name = (c.name || '').toLowerCase();
      return re.test(name) && !(exclude && exclude.test(name));
    });
    if (hit) return hit;
  }
  return null;
}

/**
 * Petakan klip animasi ke idle/walk/run dari namanya. Diekspor untuk tes.
 * Nama pose bind (t-pose/a-pose) tidak pernah dianggap animasi.
 */
export function classifyClips(clips) {
  const list = (clips || []).filter(
    (c) => !/t[-_ ]?pose|a[-_ ]?pose|bind|rest[-_ ]?pose/.test((c.name || '').toLowerCase()),
  );
  const run = pickClip(list, [/run/, /sprint/, /jog/, /dash/]);
  const walk = pickClip(list, [/walk/, /stroll/, /locomotion/, /move/], /run|sprint|jog|dash/);
  let idle = pickClip(list, [/idle/, /stand/, /breath/, /wait/, /rest/, /still/], /walk|run|sprint|jog/);
  if (!idle && list.length === 1 && list[0] !== walk && list[0] !== run) idle = list[0];
  return { idle: idle || null, walk: walk || null, run: run || null };
}

// Nama tulang dinormalisasi: huruf kecil, buang namespace (mixamorig:,
// Armature|) dan semua non-alfanumerik, jadi "J_Bip_L_UpperArm",
// "mixamorigLeftArm", dan "upper_arm.L" semua bisa dicocokkan pola.
function normalizeBoneName(name) {
  return (name || '')
    .toLowerCase()
    .replace(/^.*[:|]/, '')
    .replace(/[^a-z0-9]/g, '');
}

// Pola per peran humanoid, urut dari paling spesifik. Mencakup VRM
// (leftUpperArm), Mixamo (mixamorigLeftArm/LeftForeArm/LeftUpLeg/LeftLeg),
// VRoid (J_Bip_L_UpperArm), dan Blender (upper_arm.L, thigh.L).
const BONE_PATTERNS = [
  ['hips', [/^hips$/, /hips$/, /^pelvis$/, /pelvis$/]],
  ['chest', [/upperchest/, /^chest$/, /chest$/, /spine2/, /spine1/]],
  ['spine', [/^spine$/, /spine$/]],
  ['neck', [/^neck$/, /neck$/]],
  ['head', [/^head$/, /head$/]],
  ['leftUpperArm', [/leftupperarm/, /lupperarm/, /upperarml$/, /^leftarm$/, /leftarm$/]],
  ['rightUpperArm', [/rightupperarm/, /rupperarm/, /upperarmr$/, /^rightarm$/, /rightarm$/]],
  ['leftLowerArm', [/leftlowerarm/, /leftforearm/, /llowerarm/, /lforearm/, /lowerarml$/, /forearml$/]],
  ['rightLowerArm', [/rightlowerarm/, /rightforearm/, /rlowerarm/, /rforearm/, /lowerarmr$/, /forearmr$/]],
  ['leftHand', [/lefthand/, /lhand/, /handl$/]],
  ['rightHand', [/righthand/, /rhand/, /handr$/]],
  ['leftUpperLeg', [/leftupperleg/, /leftupleg/, /lupperleg/, /lupleg/, /upperlegl$/, /leftthigh/, /thighl$/]],
  ['rightUpperLeg', [/rightupperleg/, /rightupleg/, /rupperleg/, /rupleg/, /upperlegr$/, /rightthigh/, /thighr$/]],
  ['leftLowerLeg', [/leftlowerleg/, /llowerleg/, /lowerlegl$/, /leftshin/, /shinl$/, /leftcalf/, /calfl$/, /^leftleg$/, /leftleg$/]],
  ['rightLowerLeg', [/rightlowerleg/, /rlowerleg/, /lowerlegr$/, /rightshin/, /shinr$/, /rightcalf/, /calfr$/, /^rightleg$/, /rightleg$/]],
  ['leftFoot', [/leftfoot/, /lfoot/, /footl$/]],
  ['rightFoot', [/rightfoot/, /rfoot/, /footr$/]],
];

/**
 * Cari tulang humanoid di bawah root. Mengembalikan peta peran -> Bone,
 * atau null bila tidak ada pasangan lengan atas / kaki atas yang dikenali
 * (model tanpa rig: jangan dipaksa, tampil apa adanya). Diekspor untuk tes.
 */
export function findHumanoidBones(root) {
  const bones = [];
  root.traverse((o) => {
    if (o.isBone) bones.push(o);
  });
  if (!bones.length) return null;
  const found = {};
  const claimed = new Set();
  for (const [role, patterns] of BONE_PATTERNS) {
    for (const re of patterns) {
      const hit = bones.find((b) => !claimed.has(b) && re.test(normalizeBoneName(b.name)));
      if (hit) {
        found[role] = hit;
        claimed.add(hit);
        break;
      }
    }
  }
  const hasArms = found.leftUpperArm && found.rightUpperArm;
  const hasLegs = found.leftUpperLeg && found.rightUpperLeg;
  return hasArms || hasLegs ? found : null;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();

/**
 * Pose prosedural untuk rig humanoid tanpa klip. Arah target dinyatakan di
 * ruang `reference` (group avatar model: hadap -Z, kiri -X, atas +Y),
 * jadi tidak tergantung orientasi bind tiap rig: arah segmen tulang saat
 * ini diukur dari posisi dunia, lalu tulang diputar ke arah target.
 * Mengembalikan null bila rig tidak dikenali. Diekspor untuk tes.
 */
export function createProceduralPose(root, reference) {
  const bones = findHumanoidBones(root);
  if (!bones) return null;
  const ref = reference || root;
  const bind = new Map();
  for (const bone of Object.values(bones)) bind.set(bone, bone.quaternion.clone());

  let phase = 0;
  let blend = 0;
  let speedSmooth = 0;
  let time = 0;

  // Putar tulang (dari pose bind yang baru dipulihkan) supaya segmen
  // tulang->anak mengarah ke targetDir di ruang reference.
  function aimSegment(bone, child, targetDir, weight) {
    if (!bone || !child || weight <= 0) return;
    bone.updateWorldMatrix(true, true);
    bone.getWorldPosition(_v1);
    child.getWorldPosition(_v2);
    _v2.sub(_v1);
    if (_v2.lengthSq() < 1e-10) return;
    // Arah segmen saat ini, dibawa ke ruang reference.
    ref.getWorldQuaternion(_q1).invert();
    _v2.normalize().applyQuaternion(_q1);
    _q2.setFromUnitVectors(_v2, targetDir);
    if (weight < 1) _q2.slerp(new THREE.Quaternion(), 1 - weight);
    // Delta ruang reference -> delta dunia: D = Qref * Dref * Qref^-1.
    ref.getWorldQuaternion(_q1);
    _q3.copy(_q1).multiply(_q2).multiply(_q1.clone().invert());
    // Lokal baru: L' = P^-1 * D * P * L (P = rotasi dunia induk).
    const parent = bone.parent;
    if (parent) parent.getWorldQuaternion(_q1);
    else _q1.identity();
    bone.quaternion.copy(
      _q1.clone().invert().multiply(_q3).multiply(_q1).multiply(bone.quaternion),
    );
    bone.updateWorldMatrix(false, true);
  }

  function tilt(bone, angleX, weight) {
    if (!bone || weight <= 0) return;
    bone.updateWorldMatrix(true, false);
    _q2.setFromAxisAngle(new THREE.Vector3(1, 0, 0), angleX * weight);
    ref.getWorldQuaternion(_q1);
    _q3.copy(_q1).multiply(_q2).multiply(_q1.clone().invert());
    const parent = bone.parent;
    if (parent) parent.getWorldQuaternion(_q1);
    else _q1.identity();
    bone.quaternion.copy(
      _q1.clone().invert().multiply(_q3).multiply(_q1).multiply(bone.quaternion),
    );
    bone.updateWorldMatrix(false, true);
  }

  const dir = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

  return {
    bones,
    restore() {
      for (const [bone, q] of bind) bone.quaternion.copy(q);
      blend = 0;
      root.updateMatrixWorld(true);
    },
    update(dt, speed) {
      time += dt;
      blend = Math.min(1, blend + dt * 2.5);
      speedSmooth += (speed - speedSmooth) * Math.min(1, dt * 8);
      const move = THREE.MathUtils.clamp(speedSmooth / 3.2, 0, 1.35);
      if (speedSmooth > 0.15) phase += dt * (4.2 + speedSmooth * 1.7);
      const swing = Math.sin(phase) * move;
      const breath = Math.sin(time * 1.7) * 0.02;

      for (const [bone, q] of bind) bone.quaternion.copy(q);
      root.updateMatrixWorld(true);

      // Dada condong sedikit ke depan saat bergerak + napas halus;
      // kepala menahan supaya pandangan tetap lurus.
      tilt(bones.chest || bones.spine, -(0.07 * move + breath), blend);
      tilt(bones.head, 0.05 * move - breath * 0.6, blend);

      // Lengan: turun natural di sisi badan saat diam (bukan T-pose),
      // berayun berlawanan dengan kaki saat jalan/lari.
      aimSegment(bones.leftUpperArm, bones.leftLowerArm || bones.leftHand,
        dir(-0.24, -1, -0.04 + swing * 0.62), blend);
      aimSegment(bones.rightUpperArm, bones.rightLowerArm || bones.rightHand,
        dir(0.24, -1, -0.04 - swing * 0.62), blend);
      // Lengan bawah: tekuk siku halus ke depan.
      aimSegment(bones.leftLowerArm, bones.leftHand,
        dir(-0.2, -1, -0.38 + swing * 0.4), blend);
      aimSegment(bones.rightLowerArm, bones.rightHand,
        dir(0.2, -1, -0.38 - swing * 0.4), blend);

      // Kaki: diam lurus ke bawah, jalan berayun; lutut menekuk ke
      // belakang mengikuti fase langkah.
      aimSegment(bones.leftUpperLeg, bones.leftLowerLeg || bones.leftFoot,
        dir(-0.05, -1, -swing * 0.66), blend);
      aimSegment(bones.rightUpperLeg, bones.rightLowerLeg || bones.rightFoot,
        dir(0.05, -1, swing * 0.66), blend);
      const kneeL = 0.16 * move * (0.5 + 0.5 * Math.cos(phase));
      const kneeR = 0.16 * move * (0.5 - 0.5 * Math.cos(phase));
      aimSegment(bones.leftLowerLeg, bones.leftFoot,
        dir(-0.05, -1, -swing * 0.3 + kneeL), blend);
      aimSegment(bones.rightLowerLeg, bones.rightFoot,
        dir(0.05, -1, swing * 0.3 + kneeR), blend);
    },
  };
}

/**
 * Muat model dan kembalikan pengendali:
 * { group, update(dt, speed), dispose() }
 * update: speed = kecepatan gerak avatar (unit/detik).
 */
export async function loadModelAvatar(url) {
  let gltf;
  try {
    gltf = await loadGltf(url);
  } catch (e) {
    cache.delete(url);
    throw new Error('Model 3D gagal dimuat (file rusak atau tidak didukung). Avatar kembali ke bawaan.');
  }
  const scene = SkeletonUtils.clone(gltf.scene);

  let triangles = 0;
  scene.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
      o.frustumCulled = false; // skinned mesh: bounding sphere sering meleset
      const g = o.geometry;
      if (g) triangles += (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3;
    }
  });
  if (triangles > MAX_TRIANGLES) {
    throw new Error(`Model 3D terlalu berat (${Math.round(triangles).toLocaleString('id-ID')} segitiga). Avatar kembali ke bawaan.`);
  }

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0.001) {
    throw new Error('Model 3D tidak punya ukuran yang sah. Avatar kembali ke bawaan.');
  }
  const scale = MODEL_TARGET_HEIGHT / size.y;
  const inner = new THREE.Group();
  inner.add(scene);
  inner.scale.setScalar(scale);
  inner.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  // glTF/VRM menghadap +Z; avatar HuddleSpace menghadap -Z lokal.
  inner.rotation.y = Math.PI;
  const group = new THREE.Group();
  group.add(inner);
  group.userData.sharedModel = true;

  const found = classifyClips(gltf.animations || []);
  let mixer = null;
  const actions = {};
  if (found.idle || found.walk || found.run) {
    mixer = new THREE.AnimationMixer(scene);
    for (const [key, clip] of Object.entries(found)) {
      if (!clip) continue;
      const a = mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity);
      actions[key] = a;
    }
  }
  // Rig tanpa klip (atau klip tidak mencakup keadaan gerak sekarang):
  // pose prosedural menggantikan T-pose bind.
  const procedural = createProceduralPose(scene, group);
  let proceduralActive = false;
  let current = null;
  let phase = 0;
  const play = (key) => {
    const next = actions[key] || null;
    if (!next || next === current) return;
    next.reset().setEffectiveWeight(1).fadeIn(0.25).play();
    if (current) current.fadeOut(0.25);
    current = next;
  };

  return {
    group,
    triangles: Math.round(triangles),
    hasAnimation: !!mixer || !!procedural,
    hasProceduralPose: !!procedural,
    clipNames: (gltf.animations || []).map((c) => c.name || ''),
    update(dt, speed) {
      const moving = speed > 0.15;
      const clipKey = !moving
        ? (actions.idle ? 'idle' : null)
        : speed > 4.2 && actions.run
          ? 'run'
          : actions.walk
            ? 'walk'
            : actions.run
              ? 'run'
              : null;
      if (clipKey) {
        if (proceduralActive && procedural) {
          procedural.restore();
          proceduralActive = false;
        }
        play(clipKey);
        if (current === actions.walk) current.timeScale = THREE.MathUtils.clamp(speed / 3.2, 0.6, 1.7);
        if (current === actions.run) current.timeScale = THREE.MathUtils.clamp(speed / 6.0, 0.7, 1.4);
        mixer.update(dt);
      } else if (procedural) {
        if (current) {
          for (const a of Object.values(actions)) a.stop();
          current = null;
        }
        procedural.update(dt, speed);
        proceduralActive = true;
      }
      // Goyangan badan: hanya bila tidak ada klip jalan yang memikulnya.
      if (!actions.walk && !actions.run && moving) {
        phase += dt * (5 + speed * 1.6);
        group.position.y = Math.abs(Math.sin(phase)) * 0.05;
        group.rotation.z = Math.sin(phase) * 0.045;
      } else if (!actions.idle && !moving) {
        group.position.y = Math.sin(performance.now() / 900) * 0.008;
        group.rotation.z *= 0.9;
      } else {
        group.position.y *= 0.8;
        group.rotation.z *= 0.8;
      }
    },
    dispose() {
      if (mixer) {
        mixer.stopAllAction();
        mixer.uncacheRoot(scene);
      }
      // Geometri/material berbagi dari cache: tidak di-dispose di sini.
      group.removeFromParent();
    },
  };
}
