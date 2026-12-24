// Avatar 3D dari file GLB/VRM unggahan pengguna.
// - Tinggi dinormalisasi setara avatar chibi (±1,72), kaki di lantai,
//   pusat XZ di titik avatar, hadap mengikuti arah gerak (root avatar).
// - Klip animasi bawaan dicari dari namanya: idle / walk / run (crossfade)
//   dan klip aksi (loncat, backflip, lambai, joget, selebrasi, jempol,
//   tepuk tangan, hormat, duduk, pukul/tangkis boxing, emote), termasuk
//   variasi nama umum (locomotion, sprint, breathing, cheer, dst).
// - Rig/tulang saja tidak memberi animasi: model bertulang humanoid tanpa
//   klip untuk keadaan/aksi sekarang diberi pose prosedural mengikuti
//   keadaan aksi yang sama dengan avatar chibi (loncat & double jump,
//   backflip, lambai, joget, gerakan menu Q, emote emoji, duduk/sepeda/
//   mobil, boxing), supaya tidak tampil T-pose dan tidak diam membeku
//   saat chibi beraksi. Model tanpa tulang yang dikenali tetap ikut
//   bergerak sebagai badan utuh (terangkat saat loncat, berputar saat
//   backflip, bergoyang saat joget, terbaring saat KO).
// - Gagal muat/rusak/terlalu berat: promise menolak dengan pesan Bahasa
//   Indonesia; pemanggil kembali ke avatar chibi, scene tidak macet.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export const MODEL_TARGET_HEIGHT = 1.72;
const MAX_TRIANGLES = 1_600_000;
// Perkiraan tinggi pinggul model ternormalisasi; dipakai menurunkan badan
// saat duduk bila tulang pinggul tidak terukur.
const DEFAULT_HIP_HEIGHT = 0.92;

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

/**
 * Petakan klip animasi ke keadaan gerak + aksi dari namanya. Diekspor
 * untuk tes. Nama pose bind (t-pose/a-pose) tidak pernah dianggap
 * animasi. Klip aksi dicari lebih dulu dan tidak boleh dicuri pemetaan
 * idle/walk/run (mis. "Joget" adalah joget, bukan jog; "Jump" bukan idle
 * walau klip tunggal).
 */
export function classifyClips(clips) {
  const list = (clips || []).filter(
    (c) => !/t[-_ ]?pose|a[-_ ]?pose|bind|rest[-_ ]?pose/.test((c.name || '').toLowerCase()),
  );
  const claimed = new Set();
  const pick = (patterns, exclude) => {
    for (const re of patterns) {
      const hit = list.find((c) => {
        if (claimed.has(c)) return false;
        const name = (c.name || '').toLowerCase();
        return re.test(name) && !(exclude && exclude.test(name));
      });
      if (hit) {
        claimed.add(hit);
        return hit;
      }
    }
    return null;
  };
  const found = {};
  // Aksi lebih dulu: nama aksi lebih spesifik daripada gerak dasar.
  found.backflip = pick([/backflip|back[-_ ]?flip|salto/, /flip/]);
  found.doubleJump = pick([/double[-_ ]?jump|jump[-_ ]?double|air[-_ ]?spin|spin[-_ ]?jump/]);
  found.jump = pick([/jump|leap|hop/], /double/);
  found.celebrate = pick([/celebrat|cheer|victory|yay/]);
  found.thumbs = pick([/thumbs?[-_ ]?up/, /thumbs/, /approve/]);
  found.clap = pick([/clap|applause/]);
  found.salute = pick([/salute/]);
  found.wave = pick([/wave|hello|greet/]);
  found.dance = pick([/dance|dancing|joget|groove|samba|hip[-_ ]?hop/]);
  found.sit = pick([/sitting|seated/, /(^|[^a-z])sit([^a-z]|$)/]);
  found.punch = pick([/punch|jab|hook|uppercut/]);
  found.block = pick([/block|guard/]);
  found.boxing = pick([/boxing|fight|stance/]);
  found.emote = pick([/emote/]);
  // Gerak dasar.
  found.run = pick([/run/, /sprint/, /jog(?!et)/, /dash/]);
  found.walk = pick([/walk/, /stroll/, /locomotion/, /move/], /run|sprint|jog|dash/);
  found.idle = pick([/idle/, /stand/, /breath/, /wait/, /rest/, /still/], /walk|run|sprint|jog/);
  if (!found.idle && list.length === 1 && !claimed.has(list[0])) found.idle = list[0];
  for (const key of Object.keys(found)) found[key] = found[key] || null;
  return found;
}

// Emoji menu Q (shared/world.json) yang punya klip aksi padanan.
const EMOTE_CLIP = { '👍': 'thumbs', '👏': 'clap', '🎉': 'celebrate' };

/**
 * Klip aksi yang harus diputar untuk keadaan aksi sekarang, atau null
 * bila tidak ada klipnya (pose prosedural yang bekerja). Durasi mengikuti
 * durasi aksi chibi yang sama; klip diskalakan ke durasi itu.
 * action: deskriptor dari Avatar.update (lihat avatar.js).
 */
export function pickActionClip(action, found) {
  if (!action || !found) return null;
  const g = action.gesture;
  if (action.boxing && action.boxing.ko) return null; // KO: badan utuh terbaring
  if (g && g.kind === 'backflip' && found.backflip) {
    return { key: 'backflip', dur: g.dur, loop: false, t: g.t };
  }
  if (action.jump) {
    const key = action.jump.n === 2 && found.doubleJump ? 'doubleJump' : found.jump ? 'jump' : null;
    if (key) return { key, dur: action.jump.dur, loop: false, t: action.jump.t };
  }
  if (g && found[g.kind]) return { key: g.kind, dur: g.dur, loop: false, t: g.t };
  if (action.emote) {
    const specific = EMOTE_CLIP[action.emote.emoji];
    if (specific && found[specific]) return { key: specific, dur: action.emote.dur, loop: false, t: action.emote.t };
    if (found.emote) return { key: 'emote', dur: action.emote.dur, loop: false, t: action.emote.t };
  }
  if (action.wave && found.wave) return { key: 'wave', dur: action.wave.dur, loop: true, t: action.wave.t };
  if (action.boxing) {
    const b = action.boxing;
    if (b.blocking && found.block) return { key: 'block', dur: 0, loop: true, t: 0 };
    if (b.punchT != null && b.punchT >= 0 && b.punchT < 0.28 && found.punch) {
      return { key: 'punch', dur: 0.28, loop: false, t: b.punchT };
    }
    if (found.boxing) return { key: 'boxing', dur: 0, loop: true, t: 0 };
  }
  if (action.dancing && found.dance) return { key: 'dance', dur: 0, loop: true, t: 0 };
  if (action.pose === 'sit' && found.sit) return { key: 'sit', dur: 0, loop: true, t: 0 };
  return null;
}

/** Ada aksi/pose khusus yang sedang berjalan (bukan sekadar idle/jalan)? */
export function hasModelAction(action) {
  if (!action) return false;
  return !!(
    action.gesture || action.jump || action.wave || action.emote ||
    action.dancing || action.boxing ||
    action.pose === 'sit' || action.pose === 'bike' || action.pose === 'car'
  );
}

/**
 * Jalur animasi model untuk frame ini: klip aksi diprioritaskan atas
 * pose prosedural; aksi tanpa klip memakai prosedural (menimpa klip
 * gerak dasar); tanpa aksi kembali ke gerak dasar (klip idle/jalan/lari
 * bila ada, selain itu prosedural idle/jalan). Diekspor untuk tes.
 */
export function resolveModelMode(action, found) {
  const clip = pickActionClip(action, found);
  if (clip) return { mode: 'clip', ...clip };
  if (hasModelAction(action)) return { mode: 'procedural' };
  return { mode: 'locomotion' };
}

const ease = (k) => k * k * (3 - 2 * k);
const clamp01 = (v) => THREE.MathUtils.clamp(v, 0, 1);
// Sampul masuk/keluar halus gerakan berdurasi, sama dengan chibi.
const envelope = (t, dur) => (dur > 0 ? clamp01(Math.min(t / (dur * 0.15), (dur - t) / (dur * 0.15), 1)) : 1);

/**
 * Transform badan utuh model untuk keadaan aksi sekarang: ketinggian
 * loncat sebenarnya, putaran backflip penuh mengelilingi tengah badan,
 * lompatan kecil selebrasi, goyangan joget, penurunan pinggul saat
 * duduk, terbaring saat KO. Berlaku juga untuk model tanpa tulang.
 * clipKey: klip aksi yang sedang diputar (klip memikul gerakannya
 * sendiri, jadi transform prosedural untuk aksi itu dilewati; ketinggian
 * loncat tetap diterapkan karena itu ketinggian gameplay).
 * Diekspor untuk tes.
 */
export function wholeBodyTransform(action, { hipHeight = DEFAULT_HIP_HEIGHT, clipKey = null } = {}) {
  const pos = { x: 0, y: 0, z: 0 };
  const rot = { x: 0, y: 0, z: 0 };
  if (!action) return { pos, rot };
  const now = action.now || 0;

  if (action.boxing && action.boxing.ko) {
    rot.x = 1.42;
    pos.y = 0.16;
    return { pos, rot };
  }

  const g = action.gesture;
  if (g && g.kind === 'backflip' && clipKey !== 'backflip') {
    const k = clamp01(g.t / g.dur);
    if (k < 0.14) {
      pos.y = -0.08 * ease(k / 0.14); // jongkok ancang-ancang
    } else if (k < 0.86) {
      const u = (k - 0.14) / 0.72;
      const th = Math.PI * 2 * ease(u);
      const jump = 0.95 * Math.sin(Math.PI * u);
      const c = MODEL_TARGET_HEIGHT / 2; // putar di sekitar tengah badan
      rot.x = th;
      pos.y = jump + c - c * Math.cos(th);
      pos.z = -c * Math.sin(th);
    } else {
      pos.y = -0.06 * Math.sin(Math.PI * ((k - 0.86) / 0.14)); // mendarat
    }
    return { pos, rot };
  }

  // Pose duduk/sepeda/mobil: pinggul turun ke tinggi dudukan.
  if (action.pose === 'sit' && clipKey !== 'sit') {
    pos.y += (action.seatH ?? 0.46) - hipHeight;
  } else if (action.pose === 'bike') {
    pos.y += 0.18;
    pos.z += 0.04;
    rot.x = -0.2;
  } else if (action.pose === 'car') {
    pos.y += (action.seatH ?? 0.46) - hipHeight;
    pos.z += 0.15;
  }

  if (action.dancing && clipKey !== 'dance') {
    const t = now * 6;
    rot.z = Math.sin(t) * 0.18;
    rot.y = Math.sin(t * 0.5) * 0.4;
    pos.y += Math.abs(Math.sin(t)) * 0.09;
  }

  if (g && g.kind === 'celebrate' && action.pose === 'stand' && clipKey !== 'celebrate') {
    const k = clamp01(g.t / g.dur);
    pos.y = Math.max(pos.y, Math.abs(Math.sin(k * Math.PI * 2)) * 0.36);
  }
  if (action.emote && action.emote.emoji === '🎉' && !clipKey) {
    const k = clamp01(action.emote.t / action.emote.dur);
    pos.y = Math.max(pos.y, Math.abs(Math.sin(k * Math.PI * 3)) * 0.16 * envelope(action.emote.t, action.emote.dur));
  }

  if (action.boxing && !clipKey) {
    const b = action.boxing;
    if (b.blocking) rot.x += 0.08;
    if (b.punchT != null && b.punchT >= 0 && b.punchT < 0.28) {
      rot.y += (b.punchArm === 0 ? 0.25 : -0.25) * Math.sin(Math.PI * (b.punchT / 0.28));
    }
    if (b.hitT != null && b.hitT >= 0 && b.hitT < 0.35) {
      rot.x -= 0.15 * Math.sin(Math.PI * (b.hitT / 0.35));
    }
  }

  // Loncat: badan terangkat mengikuti ketinggian loncat sebenarnya.
  if (action.jump) pos.y += action.jump.y || 0;
  return { pos, rot };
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

// Arah segmen dinyatakan di ruang reference (group avatar model: hadap
// -Z, kiri -X, atas +Y). Arah dinyatakan sebagai [x, y, z] belum tentu
// ternormalisasi; dicampur antarpose lalu dinormalisasi saat diarahkan.
const mixDir = (cur, target, w) => {
  if (w <= 0) return cur;
  const k = clamp01(w);
  return [
    cur[0] + (target[0] - cur[0]) * k,
    cur[1] + (target[1] - cur[1]) * k,
    cur[2] + (target[2] - cur[2]) * k,
  ];
};

/**
 * Pose prosedural untuk rig humanoid tanpa klip. Arah target dinyatakan
 * di ruang `reference`, jadi tidak tergantung orientasi bind tiap rig:
 * arah segmen tulang saat ini diukur dari posisi dunia, lalu tulang
 * diputar ke arah target. update(dt, speed, action) mengikuti keadaan
 * aksi chibi yang sama (lihat deskriptor di avatar.js); tanpa action
 * hanya idle/jalan/lari. Mengembalikan null bila rig tidak dikenali.
 * Diekspor untuk tes.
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
  // Bobot pose berkelanjutan (duduk/joget/boxing/kendaraan) dihaluskan
  // supaya masuk/keluar pose tidak patah.
  const sustained = { sit: 0, bike: 0, car: 0, dance: 0, boxing: 0 };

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

  // Putar tulang sebesar angle mengelilingi sumbu ruang reference
  // ('x' condong depan/belakang, 'z' miring samping).
  function tilt(bone, angle, weight, axis = 'x') {
    if (!bone || weight <= 0 || !angle) return;
    bone.updateWorldMatrix(true, false);
    _q2.setFromAxisAngle(axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0), angle * weight);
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

  const dir = (a) => new THREE.Vector3(a[0], a[1], a[2]).normalize();

  return {
    bones,
    restore() {
      for (const [bone, q] of bind) bone.quaternion.copy(q);
      blend = 0;
      for (const key of Object.keys(sustained)) sustained[key] = 0;
      root.updateMatrixWorld(true);
    },
    update(dt, speed, action = {}) {
      time += dt;
      blend = Math.min(1, blend + dt * 2.5);
      speedSmooth += (speed - speedSmooth) * Math.min(1, dt * 8);
      const move = THREE.MathUtils.clamp(speedSmooth / 3.2, 0, 1.35);
      if (speedSmooth > 0.15) phase += dt * (4.2 + speedSmooth * 1.7);
      const swing = Math.sin(phase) * move;
      const breath = Math.sin(time * 1.7) * 0.02;
      const now = action.now ?? time;

      const targets = {
        sit: action.pose === 'sit' ? 1 : 0,
        bike: action.pose === 'bike' ? 1 : 0,
        car: action.pose === 'car' ? 1 : 0,
        dance: action.dancing ? 1 : 0,
        boxing: action.boxing && !action.boxing.ko ? 1 : 0,
      };
      for (const key of Object.keys(sustained)) {
        sustained[key] += (targets[key] - sustained[key]) * Math.min(1, dt * 7);
        if (Math.abs(targets[key] - sustained[key]) < 0.001) sustained[key] = targets[key];
      }

      // Pose dasar idle/jalan/lari: lengan turun natural, berayun
      // berlawanan dengan kaki; lutut menekuk mengikuti fase langkah.
      const kneeL = 0.16 * move * (0.5 + 0.5 * Math.cos(phase));
      const kneeR = 0.16 * move * (0.5 - 0.5 * Math.cos(phase));
      const D = {
        upperArmL: [-0.24, -1, -0.04 + swing * 0.62],
        upperArmR: [0.24, -1, -0.04 - swing * 0.62],
        lowerArmL: [-0.2, -1, -0.38 + swing * 0.4],
        lowerArmR: [0.2, -1, -0.38 - swing * 0.4],
        upperLegL: [-0.05, -1, -swing * 0.66],
        upperLegR: [0.05, -1, swing * 0.66],
        lowerLegL: [-0.05, -1, -swing * 0.3 + kneeL],
        lowerLegR: [0.05, -1, swing * 0.3 + kneeR],
      };
      let chestX = -(0.07 * move + breath);
      let headX = 0.05 * move - breath * 0.6;
      let headZ = 0;

      const applyPose = (pose, w) => {
        if (w <= 0) return;
        for (const key of Object.keys(pose)) {
          if (key === 'chestX') chestX += (pose.chestX - chestX) * clamp01(w);
          else if (key === 'headX') headX += (pose.headX - headX) * clamp01(w);
          else if (key === 'headZ') headZ += (pose.headZ - headZ) * clamp01(w);
          else D[key] = mixDir(D[key], pose[key], w);
        }
      };

      // ---- pose berkelanjutan ----
      if (sustained.sit > 0) {
        // Duduk di kursi: paha ke depan mendatar, betis turun, tangan
        // di pangkuan. Pinggul diturunkan wholeBodyTransform.
        applyPose({
          upperLegL: [-0.08, -0.1, -1], upperLegR: [0.08, -0.1, -1],
          lowerLegL: [-0.08, -1, 0.1], lowerLegR: [0.08, -1, 0.1],
          upperArmL: [-0.3, -1, -0.35], upperArmR: [0.3, -1, -0.35],
          lowerArmL: [-0.15, -0.5, -1], lowerArmR: [0.15, -0.5, -1],
          chestX: -0.04,
        }, sustained.sit);
      }
      if (sustained.bike > 0) {
        const ph = action.pedal || 0;
        applyPose({
          upperLegL: [-0.08, -0.6 - 0.4 * Math.cos(ph), -0.7 + 0.35 * Math.sin(ph)],
          upperLegR: [0.08, -0.6 + 0.4 * Math.cos(ph), -0.7 - 0.35 * Math.sin(ph)],
          lowerLegL: [-0.08, -1, 0.35 + 0.3 * Math.sin(ph)],
          lowerLegR: [0.08, -1, 0.35 - 0.3 * Math.sin(ph)],
          upperArmL: [-0.32, -0.45, -1], upperArmR: [0.32, -0.45, -1],
          lowerArmL: [-0.25, -0.3, -1], lowerArmR: [0.25, -0.3, -1],
          chestX: -0.28, headX: 0.18,
        }, sustained.bike);
      }
      if (sustained.car > 0) {
        const steer = Math.sin(now * 1.7) * 0.08;
        applyPose({
          upperLegL: [-0.1, -0.25, -1], upperLegR: [0.1, -0.25, -1],
          lowerLegL: [-0.1, -1, 0.25], lowerLegR: [0.1, -1, 0.25],
          upperArmL: [-0.42 + steer, -0.35, -1], upperArmR: [0.42 + steer, -0.35, -1],
          lowerArmL: [-0.2 + steer, -0.1, -1], lowerArmR: [0.2 + steer, -0.1, -1],
        }, sustained.car);
      }
      if (sustained.dance > 0) {
        // Joget: lengan ke atas bergantian, langkah kecil bergantian,
        // kepala miring mengikuti irama (goyangan badan di wholeBody).
        const t = now * 6;
        applyPose({
          upperArmL: [-0.75, 0.85 + 0.5 * Math.sin(t), -0.1],
          upperArmR: [0.75, 0.85 + 0.5 * Math.sin(t + Math.PI), -0.1],
          lowerArmL: [-0.45, 1, -0.15 + 0.3 * Math.sin(t + 1)],
          lowerArmR: [0.45, 1, -0.15 + 0.3 * Math.sin(t + Math.PI + 1)],
          upperLegL: [-0.07, -1, -Math.max(0, Math.sin(t)) * 0.55],
          upperLegR: [0.07, -1, -Math.max(0, -Math.sin(t)) * 0.55],
          lowerLegL: [-0.07, -1, Math.max(0, Math.sin(t)) * 0.3],
          lowerLegR: [0.07, -1, Math.max(0, -Math.sin(t)) * 0.3],
          headZ: Math.sin(t + 1) * 0.15,
        }, sustained.dance);
      }
      if (sustained.boxing > 0) {
        // Kuda-kuda boxing: kedua lengan bawah naik menjaga wajah,
        // kaki sedikit menyilang langkah.
        applyPose({
          upperArmL: [-0.38, -0.8, -0.55], upperArmR: [0.38, -0.8, -0.55],
          lowerArmL: [-0.18, 0.9, -0.4], lowerArmR: [0.18, 0.9, -0.4],
          upperLegL: [-0.08, -1, -0.35], upperLegR: [0.08, -1, 0.3],
          lowerLegL: [-0.08, -1, 0.25], lowerLegR: [0.08, -1, -0.1],
          chestX: -0.14,
        }, sustained.boxing);
        const b = action.boxing;
        if (b && b.punchT != null && b.punchT >= 0 && b.punchT < 0.28 && !b.blocking) {
          // Pukulan: lengan pemukul lurus ke depan, satunya tetap jaga.
          const ext = Math.sin(Math.PI * (b.punchT / 0.28));
          if (b.punchArm === 0) {
            applyPose({ upperArmL: [-0.14, -0.05, -1], lowerArmL: [-0.08, 0.02, -1] }, ext);
          } else {
            applyPose({ upperArmR: [0.14, -0.05, -1], lowerArmR: [0.08, 0.02, -1] }, ext);
          }
        }
        if (b && b.hitT != null && b.hitT >= 0 && b.hitT < 0.35) {
          const j = Math.sin(Math.PI * (b.hitT / 0.35));
          headX -= 0.35 * j;
          chestX += 0.15 * j;
        }
      }

      // ---- gerakan berdurasi (menu Q) ----
      const g = action.gesture;
      if (g && g.kind !== 'backflip') {
        const env = envelope(g.t, g.dur);
        if (g.kind === 'thumbs') {
          applyPose({
            upperArmR: [0.3, -0.15, -1],
            lowerArmR: [0.18, 1, -0.3 + Math.sin(g.t * 9) * 0.08],
            headX: Math.sin(g.t * 6) * 0.08,
          }, env);
        } else if (g.kind === 'clap') {
          const c = 0.3 + 0.35 * (0.5 + 0.5 * Math.sin(g.t * 17));
          applyPose({
            upperArmL: [-0.5, -0.25, -1], upperArmR: [0.5, -0.25, -1],
            lowerArmL: [-c, 0.15, -1], lowerArmR: [c, 0.15, -1],
          }, env);
        } else if (g.kind === 'salute') {
          applyPose({
            upperArmR: [0.95, 0.3, -0.12],
            lowerArmR: [-0.9, 0.45, -0.2],
            headX: -0.06, chestX: 0.03,
          }, env);
        } else if (g.kind === 'celebrate') {
          const w = Math.sin(g.t * 14) * 0.22;
          applyPose({
            upperArmL: [-0.55 + w, 1, -0.1], upperArmR: [0.55 - w, 1, -0.1],
            lowerArmL: [-0.35, 1, -0.1], lowerArmR: [0.35, 1, -0.1],
            upperLegL: [-0.07, -0.85, -0.4], upperLegR: [0.07, -0.85, -0.4],
            lowerLegL: [-0.07, -1, 0.35], lowerLegR: [0.07, -1, 0.35],
            headX: -0.15,
          }, env);
        }
      }

      // ---- emote emoji (durasi sama dengan sprite melayang) ----
      if (action.emote) {
        const e = action.emote;
        const env = envelope(e.t, e.dur);
        const t = e.t;
        switch (e.emoji) {
          case '👍':
            applyPose({ upperArmR: [0.3, -0.15, -1], lowerArmR: [0.18, 1, -0.3] }, env);
            break;
          case '😂': // tertawa: membungkuk bergetar, tangan di perut
            applyPose({
              upperArmL: [-0.35, -0.85, -0.45], upperArmR: [0.35, -0.85, -0.45],
              lowerArmL: [-0.1, -0.35, -1], lowerArmR: [0.1, -0.35, -1],
              chestX: -0.42 + Math.sin(t * 16) * 0.07, headX: 0.3, // kepala mendongak tertawa
            }, env);
            break;
          case '❤️': // kedua lengan melengkung ke atas kepala
            applyPose({
              upperArmL: [-0.8, 0.75, -0.1], upperArmR: [0.8, 0.75, -0.1],
              lowerArmL: [0.55, 0.85, -0.1], lowerArmR: [-0.55, 0.85, -0.1],
              headX: 0.1,
            }, env);
            break;
          case '🎉':
            applyPose({
              upperArmL: [-0.6, 1, -0.1], upperArmR: [0.6, 1, -0.1],
              lowerArmL: [-0.3 + Math.sin(t * 14) * 0.25, 1, -0.1],
              lowerArmR: [0.3 - Math.sin(t * 14) * 0.25, 1, -0.1],
              headX: -0.15,
            }, env);
            break;
          case '👏': {
            const c = 0.3 + 0.35 * (0.5 + 0.5 * Math.sin(t * 17));
            applyPose({
              upperArmL: [-0.5, -0.25, -1], upperArmR: [0.5, -0.25, -1],
              lowerArmL: [-c, 0.15, -1], lowerArmR: [c, 0.15, -1],
            }, env);
            break;
          }
          case '😮': // kaget: lengan terangkat ke samping, kepala mundur
            applyPose({
              upperArmL: [-1, 0.45, -0.15], upperArmR: [1, 0.45, -0.15],
              lowerArmL: [-0.7, 0.8, -0.2], lowerArmR: [0.7, 0.8, -0.2],
              chestX: 0.16, headX: 0.22,
            }, env);
            break;
          case '🤔': // berpikir: tangan kanan di dagu, kepala miring
            applyPose({
              upperArmR: [0.42, -0.9, -0.3], lowerArmR: [-0.25, 0.95, -0.45],
              upperArmL: [-0.45, -0.8, -0.5], lowerArmL: [0.55, -0.25, -0.8],
              headZ: 0.18, headX: -0.12,
            }, env);
            break;
          case '☕': { // memegang cangkir, sesekali menyeruput
            const sip = Math.max(0, Math.sin(t * 2.4)) ** 3;
            applyPose({
              upperArmR: [0.35, -0.75, -0.5],
              lowerArmR: [0.05, -0.15 + sip * 0.85, -1 + sip * 0.45],
              headX: -sip * 0.14,
            }, env);
            break;
          }
          case '🔥': { // joget singkat membara
            const tt = now * 7;
            applyPose({
              upperArmL: [-0.7, 0.9 + 0.5 * Math.sin(tt), -0.1],
              upperArmR: [0.7, 0.9 + 0.5 * Math.sin(tt + Math.PI), -0.1],
              lowerArmL: [-0.4, 1, -0.1], lowerArmR: [0.4, 1, -0.1],
              headZ: Math.sin(tt) * 0.12,
            }, env);
            break;
          }
          case '🙏': // kedua telapak bertemu di depan dada, kepala menunduk
            applyPose({
              upperArmL: [-0.42, -0.75, -0.55], upperArmR: [0.42, -0.75, -0.55],
              lowerArmL: [0.28, 0.95, -0.4], lowerArmR: [-0.28, 0.95, -0.4],
              headX: -0.24, chestX: -0.1,
            }, env);
            break;
          default: // emoji lain: sambutan kecil kedua lengan terangkat
            applyPose({
              upperArmL: [-0.75, 0.55, -0.15], upperArmR: [0.75, 0.55, -0.15],
              lowerArmL: [-0.5, 0.85, -0.15], lowerArmR: [0.5, 0.85, -0.15],
            }, env);
            break;
        }
      }

      // ---- lambai: lengan kanan terangkat melambai ----
      if (action.wave) {
        const env = envelope(action.wave.t, action.wave.dur);
        applyPose({
          upperArmR: [0.5, 1, -0.05],
          lowerArmR: [0.45 + Math.sin(now * 12) * 0.55, 1, -0.05],
          headZ: Math.sin(now * 6) * 0.06,
        }, env);
      }

      // ---- tangkisan boxing menimpa gerakan (sama dengan chibi) ----
      if (action.boxing && action.boxing.blocking && !action.boxing.ko) {
        applyPose({
          upperArmL: [-0.34, -0.55, -0.8], upperArmR: [0.34, -0.55, -0.8],
          lowerArmL: [0.3, 1, -0.35], lowerArmR: [-0.3, 1, -0.35],
          chestX: -0.2, headX: -0.14,
        }, sustained.boxing);
      }

      // ---- loncat: kaki menekuk, lengan naik; double jump lengan V ----
      if (action.jump) {
        const tuck = clamp01((action.jump.y || 0) / 0.5);
        const deep = action.jump.n === 2 ? 1 : 0.8;
        applyPose({
          upperLegL: [-0.07, -0.4, -0.95], upperLegR: [0.07, -0.4, -0.95],
          lowerLegL: [-0.06, -0.7, 0.7], lowerLegR: [0.06, -0.7, 0.7],
        }, tuck * deep);
        if (!action.boxing) {
          if (action.jump.n === 2) {
            applyPose({
              upperArmL: [-0.55, 1, -0.1], upperArmR: [0.55, 1, -0.1],
              lowerArmL: [-0.4, 1, -0.1], lowerArmR: [0.4, 1, -0.1],
              headX: 0.12,
            }, tuck);
          } else {
            applyPose({
              upperArmL: [-0.95, 0.2, -0.15], upperArmR: [0.95, 0.2, -0.15],
              lowerArmL: [-0.85, 0.6, -0.2], lowerArmR: [0.85, 0.6, -0.2],
            }, tuck * 0.9);
          }
        }
      }

      // ---- backflip: jongkok, meringkuk saat berputar, mendarat ----
      if (g && g.kind === 'backflip') {
        const k = clamp01(g.t / g.dur);
        if (k < 0.14) {
          applyPose({
            upperArmL: [-0.28, -0.7, 0.6], upperArmR: [0.28, -0.7, 0.6],
            lowerArmL: [-0.2, -0.9, 0.35], lowerArmR: [0.2, -0.9, 0.35],
            upperLegL: [-0.07, -0.8, -0.55], upperLegR: [0.07, -0.8, -0.55],
            lowerLegL: [-0.06, -1, 0.45], lowerLegR: [0.06, -1, 0.45],
            chestX: -0.3,
          }, ease(k / 0.14));
        } else if (k < 0.86) {
          const u = (k - 0.14) / 0.72;
          const tuck = Math.sin(Math.PI * u);
          applyPose({
            upperLegL: [-0.08, 0.15, -1], upperLegR: [0.08, 0.15, -1],
            lowerLegL: [-0.06, -0.85, 0.6], lowerLegR: [0.06, -0.85, 0.6],
            upperArmL: [-0.35, -0.3, -1], upperArmR: [0.35, -0.3, -1],
            lowerArmL: [-0.2, -0.9, -0.45], lowerArmR: [0.2, -0.9, -0.45],
            chestX: -0.45, headX: -0.25,
          }, Math.max(0.35, tuck));
        } else {
          applyPose({
            upperLegL: [-0.07, -0.85, -0.45], upperLegR: [0.07, -0.85, -0.45],
            lowerLegL: [-0.06, -1, 0.35], lowerLegR: [0.06, -1, 0.35],
            upperArmL: [-0.7, 0.25, -0.2], upperArmR: [0.7, 0.25, -0.2],
            chestX: -0.18,
          }, Math.sin(Math.PI * ((k - 0.86) / 0.14)));
        }
      }

      // ---- KO: lengan terentang, kaki lurus (badan terbaring) ----
      if (action.boxing && action.boxing.ko) {
        applyPose({
          upperArmL: [-1, -0.1, 0.1], upperArmR: [1, -0.1, 0.1],
          lowerArmL: [-1, 0.3, 0.25], lowerArmR: [1, 0.3, 0.25],
          upperLegL: [-0.09, -1, -0.08], upperLegR: [0.09, -1, 0.12],
          lowerLegL: [-0.09, -1, 0.05], lowerLegR: [0.09, -1, 0.05],
          chestX: 0, headX: 0, headZ: 0.2,
        }, 1);
      }

      for (const [bone, q] of bind) bone.quaternion.copy(q);
      root.updateMatrixWorld(true);

      // Dada condong + napas halus; kepala menahan/mengikuti aksi.
      tilt(bones.chest || bones.spine, chestX, blend);
      tilt(bones.head, headX, blend);
      tilt(bones.head, headZ, blend, 'z');

      aimSegment(bones.leftUpperArm, bones.leftLowerArm || bones.leftHand, dir(D.upperArmL), blend);
      aimSegment(bones.rightUpperArm, bones.rightLowerArm || bones.rightHand, dir(D.upperArmR), blend);
      aimSegment(bones.leftLowerArm, bones.leftHand, dir(D.lowerArmL), blend);
      aimSegment(bones.rightLowerArm, bones.rightHand, dir(D.lowerArmR), blend);
      aimSegment(bones.leftUpperLeg, bones.leftLowerLeg || bones.leftFoot, dir(D.upperLegL), blend);
      aimSegment(bones.rightUpperLeg, bones.rightLowerLeg || bones.rightFoot, dir(D.upperLegR), blend);
      aimSegment(bones.leftLowerLeg, bones.leftFoot, dir(D.lowerLegL), blend);
      aimSegment(bones.rightLowerLeg, bones.rightFoot, dir(D.lowerLegR), blend);
    },
  };
}

/**
 * Muat model dan kembalikan pengendali:
 * { group, update(dt, speed, action), dispose() }
 * update: speed = kecepatan gerak avatar (unit/detik); action =
 * deskriptor keadaan aksi yang sama dengan avatar chibi (boleh kosong).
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
  if (Object.values(found).some(Boolean)) {
    mixer = new THREE.AnimationMixer(scene);
    for (const [key, clip] of Object.entries(found)) {
      if (!clip) continue;
      const a = mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity);
      actions[key] = a;
    }
  }
  // Rig tanpa klip (atau klip tidak mencakup keadaan/aksi sekarang):
  // pose prosedural menggantikan T-pose bind dan memikul aksinya.
  const procedural = createProceduralPose(scene, group);
  let hipHeight = DEFAULT_HIP_HEIGHT;
  if (procedural && procedural.bones.hips) {
    group.updateMatrixWorld(true);
    const hipsY = procedural.bones.hips.getWorldPosition(new THREE.Vector3()).y;
    if (Number.isFinite(hipsY) && hipsY > 0.3 && hipsY < MODEL_TARGET_HEIGHT) hipHeight = hipsY;
  }
  let proceduralActive = false;
  let current = null;
  let currentKey = null;
  let currentT = 0;
  let phase = 0;

  const playClip = (key, { loop = true, dur = 0, t = 0 } = {}) => {
    const next = actions[key] || null;
    if (!next) return false;
    // Aksi yang sama dipicu ulang (t mundur) harus mulai dari awal lagi.
    const restart = next !== current || (!loop && t < currentT - 0.05);
    if (restart) {
      next.reset();
      next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
      next.clampWhenFinished = !loop;
      // Skalakan klip ke durasi aksi chibi yang sama.
      const clipDur = next.getClip().duration || 0;
      next.timeScale = !loop && dur > 0 && clipDur > 0
        ? THREE.MathUtils.clamp(clipDur / dur, 0.2, 5)
        : 1;
      next.setEffectiveWeight(1).fadeIn(0.18).play();
      if (current && current !== next) current.fadeOut(0.18);
      current = next;
      currentKey = key;
    }
    currentT = t;
    return true;
  };

  const stopClips = () => {
    for (const a of Object.values(actions)) a.stop();
    current = null;
    currentKey = null;
  };

  return {
    group,
    triangles: Math.round(triangles),
    hasAnimation: !!mixer || !!procedural,
    hasProceduralPose: !!procedural,
    clipNames: (gltf.animations || []).map((c) => c.name || ''),
    actionClips: Object.keys(found).filter((k) => found[k]),
    update(dt, speed, action = {}) {
      const moving = speed > 0.15;
      const resolved = resolveModelMode(action, found);
      let clipKey = null;

      if (resolved.mode === 'clip' && playClip(resolved.key, resolved)) {
        clipKey = resolved.key;
        if (proceduralActive && procedural) {
          procedural.restore();
          proceduralActive = false;
        }
        mixer.update(dt);
      } else if (resolved.mode === 'locomotion') {
        const locoKey = !moving
          ? (actions.idle ? 'idle' : null)
          : speed > 4.2 && actions.run
            ? 'run'
            : actions.walk
              ? 'walk'
              : actions.run
                ? 'run'
                : null;
        if (locoKey && playClip(locoKey, { loop: true })) {
          clipKey = locoKey;
          if (proceduralActive && procedural) {
            procedural.restore();
            proceduralActive = false;
          }
          if (current === actions.walk) current.timeScale = THREE.MathUtils.clamp(speed / 3.2, 0.6, 1.7);
          if (current === actions.run) current.timeScale = THREE.MathUtils.clamp(speed / 6.0, 0.7, 1.4);
          mixer.update(dt);
        } else if (procedural) {
          if (current) stopClips();
          procedural.update(dt, speed, action);
          proceduralActive = true;
        }
      } else if (procedural) {
        // Aksi tanpa klipnya: prosedural menimpa klip gerak dasar.
        if (current) stopClips();
        procedural.update(dt, speed, action);
        proceduralActive = true;
      }
      // Model tanpa tulang + tanpa klip aksi: tidak ada pose, tetapi
      // transform badan utuh di bawah tetap membuatnya ikut beraksi.

      const whole = wholeBodyTransform(action, { hipHeight, clipKey });
      group.position.set(whole.pos.x, whole.pos.y, whole.pos.z);
      group.rotation.set(whole.rot.x, whole.rot.y, whole.rot.z);
      // Goyangan badan saat jalan: hanya bila tidak ada klip jalan yang
      // memikulnya dan tidak sedang beraksi khusus.
      if (!actions.walk && !actions.run && moving && resolved.mode === 'locomotion') {
        phase += dt * (5 + speed * 1.6);
        group.position.y += Math.abs(Math.sin(phase)) * 0.05;
        group.rotation.z += Math.sin(phase) * 0.045;
      } else if (!actions.idle && !moving && resolved.mode === 'locomotion') {
        group.position.y += Math.sin(performance.now() / 900) * 0.008;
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
