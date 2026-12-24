// Cek pose avatar GLB tanpa browser: rig humanoid sintetis T-pose tanpa
// klip harus turun lengannya (idle), berayun (jalan), dan mengikuti
// semua aksi chibi (loncat/double jump, backflip, lambai, joget,
// gerakan + emote menu Q, duduk, boxing) lalu kembali idle; klip
// aksi bernama umum terpetakan dan diprioritaskan atas prosedural;
// model tanpa tulang tetap ikut bergerak sebagai badan utuh.
// Pakai: node frontend/scripts/model-avatar-check.mjs
import * as THREE from 'three';
import {
  classifyClips, createProceduralPose, findHumanoidBones,
  pickActionClip, resolveModelMode, wholeBodyTransform,
} from '../src/scene/modelAvatar.js';

function bone(name, x, y, z, parent) {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(x, y, z);
  if (parent) parent.add(b);
  return b;
}

// Rig T-pose gaya Mixamo: lengan lurus ke samping, kaki lurus ke bawah.
function mixamoRig() {
  const root = new THREE.Group();
  const hips = bone('mixamorig:Hips', 0, 0.95, 0, root);
  const spine = bone('mixamorig:Spine', 0, 0.15, 0, hips);
  const chest = bone('mixamorig:Spine2', 0, 0.2, 0, spine);
  bone('mixamorig:Neck', 0, 0.18, 0, chest);
  bone('mixamorig:Head', 0, 0.12, 0, chest.children[0]);
  for (const side of ['Left', 'Right']) {
    const s = side === 'Left' ? 1 : -1;
    const upper = bone(`mixamorig:${side}Arm`, s * 0.2, 0.12, 0, chest);
    const fore = bone(`mixamorig:${side}ForeArm`, s * 0.28, 0, 0, upper);
    bone(`mixamorig:${side}Hand`, s * 0.26, 0, 0, fore);
    const thigh = bone(`mixamorig:${side}UpLeg`, s * 0.1, -0.05, 0, hips);
    const shin = bone(`mixamorig:${side}Leg`, 0, -0.45, 0, thigh);
    bone(`mixamorig:${side}Foot`, 0, -0.45, 0.05, shin);
  }
  return root;
}

// Rig gaya VRM/VRoid.
function vrmRig() {
  const root = new THREE.Group();
  const hips = bone('hips', 0, 0.95, 0, root);
  const chest = bone('upperChest', 0, 0.35, 0, hips);
  bone('head', 0, 0.3, 0, chest);
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? 1 : -1;
    const upper = bone(`${side}UpperArm`, s * 0.2, 0.1, 0, chest);
    const lower = bone(`${side}LowerArm`, s * 0.28, 0, 0, upper);
    bone(`${side}Hand`, s * 0.26, 0, 0, lower);
    const thigh = bone(`${side}UpperLeg`, s * 0.1, -0.05, 0, hips);
    const shin = bone(`${side}LowerLeg`, 0, -0.45, 0, thigh);
    bone(`${side}Foot`, 0, -0.45, 0.05, shin);
  }
  return root;
}

function segmentDir(bones, from, to) {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  bones[from].getWorldPosition(a);
  bones[to].getWorldPosition(b);
  return b.sub(a).normalize();
}

function checkRig(label, root) {
  const reference = new THREE.Group();
  reference.add(root);
  reference.updateMatrixWorld(true);
  const bones = findHumanoidBones(root);
  if (!bones) throw new Error(`${label}: rig tidak dikenali`);
  for (const role of ['leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm',
    'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg']) {
    if (!bones[role]) throw new Error(`${label}: tulang ${role} tidak ditemukan`);
  }
  // Sebelum pose: T-pose, lengan horizontal.
  const before = segmentDir(bones, 'leftUpperArm', 'leftLowerArm');
  if (Math.abs(before.y) > 0.2) throw new Error(`${label}: rig uji bukan T-pose (y=${before.y})`);

  const pose = createProceduralPose(root, reference);
  if (!pose) throw new Error(`${label}: pose prosedural null`);
  // Idle: lengan harus turun natural, kaki tetap ke bawah.
  for (let i = 0; i < 90; i++) pose.update(1 / 60, 0);
  reference.updateMatrixWorld(true);
  const armL = segmentDir(bones, 'leftUpperArm', 'leftLowerArm');
  const armR = segmentDir(bones, 'rightUpperArm', 'rightLowerArm');
  const foreL = segmentDir(bones, 'leftLowerArm', 'leftHand');
  const legL = segmentDir(bones, 'leftUpperLeg', 'leftLowerLeg');
  if (armL.y > -0.85 || armR.y > -0.85) {
    throw new Error(`${label}: lengan idle tidak turun (L y=${armL.y.toFixed(2)}, R y=${armR.y.toFixed(2)})`);
  }
  if (foreL.y > -0.7) throw new Error(`${label}: lengan bawah idle tidak turun (y=${foreL.y.toFixed(2)})`);
  if (legL.y > -0.9) throw new Error(`${label}: kaki idle miring (y=${legL.y.toFixed(2)})`);

  // Jalan: paha dan lengan berayun berlawanan, rentang ayunan nyata.
  let thighMin = 1; let thighMax = -1; let armMin = 1; let armMax = -1;
  let opposite = false;
  for (let i = 0; i < 240; i++) {
    pose.update(1 / 60, 3.2);
    reference.updateMatrixWorld(true);
    const thigh = segmentDir(bones, 'leftUpperLeg', 'leftLowerLeg');
    const arm = segmentDir(bones, 'leftUpperArm', 'leftLowerArm');
    thighMin = Math.min(thighMin, thigh.z); thighMax = Math.max(thighMax, thigh.z);
    armMin = Math.min(armMin, arm.z); armMax = Math.max(armMax, arm.z);
    if (Math.sign(thigh.z) !== Math.sign(arm.z) && Math.abs(thigh.z) > 0.2) opposite = true;
    if (arm.y > -0.5) throw new Error(`${label}: lengan jalan terangkat lagi (y=${arm.y.toFixed(2)})`);
  }
  if (thighMax - thighMin < 0.6) throw new Error(`${label}: ayunan kaki terlalu kecil (${(thighMax - thighMin).toFixed(2)})`);
  if (armMax - armMin < 0.6) throw new Error(`${label}: ayunan lengan terlalu kecil (${(armMax - armMin).toFixed(2)})`);
  if (!opposite) throw new Error(`${label}: ayunan lengan tidak berlawanan dengan kaki`);

  // Berhenti lagi: kembali idle lengan turun, tidak macet di pose jalan.
  for (let i = 0; i < 120; i++) pose.update(1 / 60, 0);
  reference.updateMatrixWorld(true);
  const stopped = segmentDir(bones, 'leftUpperArm', 'leftLowerArm');
  if (stopped.y > -0.85 || Math.abs(stopped.z) > 0.25) {
    throw new Error(`${label}: setelah berhenti pose tidak kembali idle (y=${stopped.y.toFixed(2)}, z=${stopped.z.toFixed(2)})`);
  }
  console.log(`${label}: T-pose -> idle lengan turun, jalan berayun berlawanan, berhenti kembali idle OK`);
}

checkRig('Mixamo', mixamoRig());
checkRig('VRM', vrmRig());

// Model tanpa tulang: tidak dipaksa, pose null (fallback tampil apa adanya).
const plain = new THREE.Group();
plain.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.7, 0.3)));
if (findHumanoidBones(plain) !== null) throw new Error('model tanpa tulang tidak boleh dikenali sebagai rig');
if (createProceduralPose(plain, plain) !== null) throw new Error('model tanpa tulang tidak boleh diberi pose prosedural');
console.log('tanpa tulang: fallback apa adanya OK');

// Pemetaan nama klip.
const clip = (name) => ({ name });
let found = classifyClips([clip('Armature|Idle_Breathing'), clip('Walking'), clip('Sprint_Loop')]);
if (!found.idle || !found.walk || !found.run) throw new Error(`klip umum tidak terpetakan: ${JSON.stringify(Object.keys(found))}`);
found = classifyClips([clip('Locomotion'), clip('Standing')]);
if (!found.walk || !found.idle) throw new Error('locomotion/standing tidak terpetakan');
found = classifyClips([clip('T-Pose')]);
if (found.idle || found.walk || found.run) throw new Error('klip T-pose tidak boleh dianggap animasi');
found = classifyClips([clip('Animation')]);
if (!found.idle) throw new Error('klip tunggal tanpa nama jelas harus jadi idle');
found = classifyClips([]);
if (found.idle || found.walk || found.run) throw new Error('tanpa klip harus kosong (pose prosedural yang bekerja)');
console.log('nama klip: idle/walk/run/locomotion/sprint terpetakan, T-pose ditolak OK');

// ---------- aksi: pose prosedural mengikuti keadaan aksi chibi ----------
// Durasi sama dengan avatar.js: GESTURE_DUR, loncat 0,6/0,8 dtk,
// lambai & emote 2,2 dtk, pukulan 0,28 dtk.

function actionRig() {
  const root = mixamoRig();
  const reference = new THREE.Group();
  reference.add(root);
  reference.updateMatrixWorld(true);
  const bones = findHumanoidBones(root);
  const pose = createProceduralPose(root, reference);
  // Panaskan sampai idle stabil (lengan turun).
  for (let i = 0; i < 90; i++) pose.update(1 / 60, 0, { now: i / 60, pose: 'stand' });
  reference.updateMatrixWorld(true);
  return { root, reference, bones, pose };
}

function runFrames(rig, frames, actionFn, speed = 0) {
  for (let i = 0; i < frames; i++) {
    rig.pose.update(1 / 60, speed, actionFn(i));
  }
  rig.reference.updateMatrixWorld(true);
}

function expectIdle(rig, label) {
  runFrames(rig, 150, (i) => ({ now: 100 + i / 60, pose: 'stand' }));
  const armL = segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm');
  const armR = segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm');
  const legL = segmentDir(rig.bones, 'leftUpperLeg', 'leftLowerLeg');
  if (armL.y > -0.85 || armR.y > -0.85 || legL.y > -0.9) {
    throw new Error(`${label}: tidak kembali idle (armL y=${armL.y.toFixed(2)}, armR y=${armR.y.toFixed(2)}, legL y=${legL.y.toFixed(2)})`);
  }
}

// Loncat: kaki menekuk ke depan, lengan naik ke samping; badan utuh
// terangkat setinggi loncat sebenarnya.
{
  const rig = actionRig();
  const jumpY = 0.65;
  runFrames(rig, 18, (i) => ({
    now: 10 + i / 60, pose: 'stand',
    jump: { n: 1, t: 0.3, dur: 0.6, y: jumpY },
  }));
  const thigh = segmentDir(rig.bones, 'leftUpperLeg', 'leftLowerLeg');
  const arm = segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm');
  if (thigh.z > -0.45) throw new Error(`loncat: paha tidak menekuk ke depan (z=${thigh.z.toFixed(2)})`);
  if (arm.y < -0.35) throw new Error(`loncat: lengan tidak naik (y=${arm.y.toFixed(2)})`);
  const whole = wholeBodyTransform({ pose: 'stand', jump: { n: 1, t: 0.3, dur: 0.6, y: jumpY } });
  if (Math.abs(whole.pos.y - jumpY) > 1e-6) throw new Error(`loncat: badan utuh tidak terangkat ${jumpY} (y=${whole.pos.y})`);
  expectIdle(rig, 'loncat');
  console.log('loncat: paha menekuk, lengan naik, badan terangkat setinggi loncat, kembali idle OK');
}

// Double jump: kedua lengan V ke atas (beda dari loncat biasa).
{
  const rig = actionRig();
  runFrames(rig, 18, (i) => ({
    now: 10 + i / 60, pose: 'stand',
    jump: { n: 2, t: 0.4, dur: 0.8, y: 1.35 },
  }));
  const armL = segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm');
  const armR = segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm');
  if (armL.y < 0.65 || armR.y < 0.65) {
    throw new Error(`double jump: lengan tidak V ke atas (L y=${armL.y.toFixed(2)}, R y=${armR.y.toFixed(2)})`);
  }
  expectIdle(rig, 'double jump');
  console.log('double jump: lengan V ke atas, kembali idle OK');
}

// Backflip: badan utuh berputar penuh ke belakang sekali, pose meringkuk
// di tengah putaran, mendarat kembali tegak.
{
  const rig = actionRig();
  const dur = 1.1;
  const at = (k) => ({ now: 10, pose: 'stand', gesture: { kind: 'backflip', t: k * dur, dur } });
  const start = wholeBodyTransform(at(0));
  const mid = wholeBodyTransform(at(0.5));
  const nearEnd = wholeBodyTransform(at(0.85));
  const end = wholeBodyTransform(at(0.999));
  if (Math.abs(start.rot.x) > 0.01) throw new Error(`backflip: awal harus tegak (rot.x=${start.rot.x})`);
  if (mid.rot.x < Math.PI * 0.75 || mid.rot.x > Math.PI * 1.25) {
    throw new Error(`backflip: tengah putaran harus terbalik (rot.x=${mid.rot.x.toFixed(2)})`);
  }
  if (mid.pos.y < 0.8) throw new Error(`backflip: badan tidak terangkat saat berputar (y=${mid.pos.y.toFixed(2)})`);
  if (nearEnd.rot.x < Math.PI * 1.85) throw new Error(`backflip: putaran tidak penuh (rot.x=${nearEnd.rot.x.toFixed(2)})`);
  if (Math.abs(end.rot.x) > 0.01 || Math.abs(end.pos.y) > 0.02) {
    throw new Error(`backflip: mendarat tidak kembali tegak (rot.x=${end.rot.x.toFixed(2)}, y=${end.pos.y.toFixed(2)})`);
  }
  runFrames(rig, 18, () => at(0.5));
  const thigh = segmentDir(rig.bones, 'leftUpperLeg', 'leftLowerLeg');
  if (thigh.z > -0.6) throw new Error(`backflip: kaki tidak meringkuk (thigh z=${thigh.z.toFixed(2)})`);
  expectIdle(rig, 'backflip');
  console.log('backflip: putaran penuh ke belakang, meringkuk, mendarat, kembali idle OK');
}

// Lambai: lengan kanan terangkat, kiri tetap turun.
{
  const rig = actionRig();
  runFrames(rig, 30, (i) => ({
    now: 10 + i / 60, pose: 'stand',
    wave: { t: 1.0, dur: 2.2 },
  }));
  const armR = segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm');
  const armL = segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm');
  if (armR.y < 0.6) throw new Error(`lambai: lengan kanan tidak terangkat (y=${armR.y.toFixed(2)})`);
  if (armL.y > -0.7) throw new Error(`lambai: lengan kiri ikut terangkat (y=${armL.y.toFixed(2)})`);
  expectIdle(rig, 'lambai');
  console.log('lambai: lengan kanan terangkat melambai, kembali idle OK');
}

// Joget: lengan ke atas bergantian + goyangan badan utuh berirama.
{
  const rig = actionRig();
  let armLMax = -1; let armRMax = -1; let swayMin = 1; let swayMax = -1;
  for (let i = 0; i < 180; i++) {
    const now = 10 + i / 60;
    rig.pose.update(1 / 60, 0, { now, pose: 'stand', dancing: true });
    rig.reference.updateMatrixWorld(true);
    armLMax = Math.max(armLMax, segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm').y);
    armRMax = Math.max(armRMax, segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm').y);
    const whole = wholeBodyTransform({ now, pose: 'stand', dancing: true });
    swayMin = Math.min(swayMin, whole.rot.z);
    swayMax = Math.max(swayMax, whole.rot.z);
  }
  if (armLMax < 0.4 || armRMax < 0.4) throw new Error(`joget: lengan tidak ke atas bergantian (L=${armLMax.toFixed(2)}, R=${armRMax.toFixed(2)})`);
  if (swayMax - swayMin < 0.25) throw new Error(`joget: goyangan badan terlalu kecil (${(swayMax - swayMin).toFixed(2)})`);
  expectIdle(rig, 'joget');
  console.log('joget: lengan bergantian ke atas, badan bergoyang, berhenti kembali idle OK');
}

// Gerakan menu Q: jempol, tepuk tangan, hormat, selebrasi.
{
  const cases = [
    ['thumbs', 1.6, (b) => segmentDir(b, 'rightLowerArm', 'rightHand').y > 0.6, 'lengan bawah kanan tidak tegak jempol'],
    ['clap', 1.8, (b) => segmentDir(b, 'leftLowerArm', 'leftHand').z < -0.65
      && segmentDir(b, 'rightLowerArm', 'rightHand').z < -0.65, 'kedua lengan bawah tidak ke depan tepuk'],
    ['salute', 1.6, (b) => segmentDir(b, 'rightUpperArm', 'rightLowerArm').y > 0.1
      && segmentDir(b, 'rightLowerArm', 'rightHand').x < -0.45, 'lengan kanan tidak hormat ke dahi'],
    ['celebrate', 1.8, (b) => segmentDir(b, 'leftUpperArm', 'leftLowerArm').y > 0.6
      && segmentDir(b, 'rightUpperArm', 'rightLowerArm').y > 0.6, 'kedua lengan tidak ke atas selebrasi'],
  ];
  for (const [kind, dur, check, msg] of cases) {
    const rig = actionRig();
    runFrames(rig, 24, (i) => ({
      now: 10 + i / 60, pose: 'stand',
      gesture: { kind, t: dur / 2, dur },
    }));
    if (!check(rig.bones)) throw new Error(`${kind}: ${msg}`);
    expectIdle(rig, kind);
  }
  // Selebrasi juga melompat kecil sebagai badan utuh.
  let hopMax = 0;
  for (let k = 0; k <= 1; k += 0.05) {
    hopMax = Math.max(hopMax, wholeBodyTransform({
      pose: 'stand', gesture: { kind: 'celebrate', t: k * 1.8, dur: 1.8 },
    }).pos.y);
  }
  if (hopMax < 0.25) throw new Error(`selebrasi: tidak melompat kecil (hop=${hopMax.toFixed(2)})`);
  console.log('gerakan Q: jempol, tepuk tangan, hormat, selebrasi (+lompat kecil) terbaca, kembali idle OK');
}

// Emote emoji menu Q (shared/world.json): tiap emote mengubah pose.
{
  const emotes = ['👍', '😂', '❤️', '🎉', '👏', '😮', '🤔', '☕', '🔥', '🙏'];
  for (const emoji of emotes) {
    const rig = actionRig();
    const idleArm = segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm').clone();
    const idleFore = segmentDir(rig.bones, 'rightLowerArm', 'rightHand').clone();
    const idleArmL = segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm').clone();
    let maxChange = 0;
    for (let i = 0; i < 90; i++) {
      const t = 0.4 + i / 60;
      rig.pose.update(1 / 60, 0, { now: 10 + i / 60, pose: 'stand', emote: { emoji, t, dur: 2.2 } });
      rig.reference.updateMatrixWorld(true);
      maxChange = Math.max(maxChange,
        segmentDir(rig.bones, 'rightUpperArm', 'rightLowerArm').distanceTo(idleArm),
        segmentDir(rig.bones, 'rightLowerArm', 'rightHand').distanceTo(idleFore),
        segmentDir(rig.bones, 'leftUpperArm', 'leftLowerArm').distanceTo(idleArmL));
    }
    if (maxChange < 0.35) throw new Error(`emote ${emoji}: pose tidak berubah terbaca (delta=${maxChange.toFixed(2)})`);
    expectIdle(rig, `emote ${emoji}`);
  }
  console.log('emote Q: 10 emoji mengubah pose terbaca, kembali idle OK');
}

// Duduk: paha mendatar ke depan, betis turun, pinggul turun ke dudukan.
{
  const rig = actionRig();
  runFrames(rig, 60, (i) => ({ now: 10 + i / 60, pose: 'sit', seatH: 0.46 }));
  const thigh = segmentDir(rig.bones, 'leftUpperLeg', 'leftLowerLeg');
  const shin = segmentDir(rig.bones, 'leftLowerLeg', 'leftFoot');
  if (thigh.z > -0.8 || Math.abs(thigh.y) > 0.35) {
    throw new Error(`duduk: paha tidak mendatar ke depan (y=${thigh.y.toFixed(2)}, z=${thigh.z.toFixed(2)})`);
  }
  if (shin.y > -0.8) throw new Error(`duduk: betis tidak turun (y=${shin.y.toFixed(2)})`);
  const whole = wholeBodyTransform({ pose: 'sit', seatH: 0.46 }, { hipHeight: 0.92 });
  if (Math.abs(whole.pos.y - (0.46 - 0.92)) > 1e-6) throw new Error(`duduk: pinggul tidak turun ke dudukan (y=${whole.pos.y})`);
  expectIdle(rig, 'duduk');
  console.log('duduk: paha mendatar, betis turun, pinggul di dudukan, berdiri kembali idle OK');
}

// Boxing: kuda-kuda jaga wajah, pukulan lurus ke depan, tangkisan,
// KO terbaring.
{
  const rig = actionRig();
  const stance = (extra = {}) => (i) => ({
    now: 10 + i / 60, pose: 'stand',
    boxing: { blocking: false, ko: false, punchT: null, punchArm: 1, hitT: null, ...extra },
  });
  runFrames(rig, 60, stance());
  const guard = segmentDir(rig.bones, 'rightLowerArm', 'rightHand');
  if (guard.y < 0.45) throw new Error(`boxing: lengan bawah tidak menjaga wajah (y=${guard.y.toFixed(2)})`);
  runFrames(rig, 12, stance({ punchT: 0.14 }));
  const punch = segmentDir(rig.bones, 'rightLowerArm', 'rightHand');
  if (punch.z > -0.75) throw new Error(`boxing: pukulan tidak lurus ke depan (z=${punch.z.toFixed(2)})`);
  runFrames(rig, 30, stance({ blocking: true }));
  const blockL = segmentDir(rig.bones, 'leftLowerArm', 'leftHand');
  const blockR = segmentDir(rig.bones, 'rightLowerArm', 'rightHand');
  if (blockL.y < 0.5 || blockR.y < 0.5 || blockL.x < 0.05 || blockR.x > -0.05) {
    throw new Error(`boxing: tangkisan tidak menutup wajah (L=${blockL.x.toFixed(2)},${blockL.y.toFixed(2)} R=${blockR.x.toFixed(2)},${blockR.y.toFixed(2)})`);
  }
  const ko = wholeBodyTransform({ pose: 'stand', boxing: { ko: true } });
  if (Math.abs(ko.rot.x - 1.42) > 1e-6) throw new Error(`boxing KO: badan tidak terbaring (rot.x=${ko.rot.x})`);
  expectIdle(rig, 'boxing');
  console.log('boxing: jaga wajah, pukulan ke depan, tangkisan menutup wajah, KO terbaring, kembali idle OK');
}

// Model tanpa tulang: badan utuh tetap ikut loncat/backflip/joget/duduk.
{
  const jump = wholeBodyTransform({ pose: 'stand', jump: { n: 2, t: 0.4, dur: 0.8, y: 1.35 } });
  if (jump.pos.y !== 1.35) throw new Error('tanpa tulang: loncat tidak mengangkat badan');
  const flip = wholeBodyTransform({ pose: 'stand', gesture: { kind: 'backflip', t: 0.55, dur: 1.1 } });
  if (Math.abs(flip.rot.x) < 1) throw new Error('tanpa tulang: backflip tidak memutar badan');
  console.log('tanpa tulang: badan utuh ikut terangkat loncat dan berputar backflip OK');
}

// Klip aksi: terpetakan dari nama umum, tidak dicuri idle/walk/run, dan
// diprioritaskan atas pose prosedural.
{
  const found = classifyClips([
    clip('Idle'), clip('Walking'), clip('Running'),
    clip('Jump'), clip('DoubleJump'), clip('Backflip'), clip('Wave_Hello'),
    clip('Dance'), clip('Cheer'), clip('ThumbsUp'), clip('Clapping'),
    clip('Salute'), clip('Sitting'), clip('Punch'), clip('Block'), clip('Emote_Happy'),
  ]);
  for (const key of ['idle', 'walk', 'run', 'jump', 'doubleJump', 'backflip', 'wave',
    'dance', 'celebrate', 'thumbs', 'clap', 'salute', 'sit', 'punch', 'block', 'emote']) {
    if (!found[key]) throw new Error(`klip aksi ${key} tidak terpetakan`);
  }
  if (found.idle.name !== 'Idle' || found.walk.name !== 'Walking' || found.run.name !== 'Running') {
    throw new Error('klip gerak dasar dicuri klip aksi');
  }
  const joget = classifyClips([clip('Joget'), clip('Idle')]);
  if (!joget.dance || joget.run) throw new Error('klip Joget harus joget, bukan lari/jog');
  const onlyJump = classifyClips([clip('Jump')]);
  if (!onlyJump.jump || onlyJump.idle) throw new Error('klip Jump tunggal tidak boleh jadi idle');

  const waveAction = { pose: 'stand', wave: { t: 0.5, dur: 2.2 } };
  if (resolveModelMode(waveAction, found).mode !== 'clip') throw new Error('klip wave harus diprioritaskan atas prosedural');
  if (resolveModelMode(waveAction, classifyClips([clip('Idle')])).mode !== 'procedural') {
    throw new Error('wave tanpa klip harus prosedural');
  }
  const flipAction = { pose: 'stand', gesture: { kind: 'backflip', t: 0.3, dur: 1.1 } };
  const flipMode = resolveModelMode(flipAction, found);
  if (flipMode.mode !== 'clip' || flipMode.key !== 'backflip' || flipMode.dur !== 1.1) {
    throw new Error('klip backflip harus diputar dengan durasi aksi chibi');
  }
  const jump2 = { pose: 'stand', jump: { n: 2, t: 0.2, dur: 0.8, y: 1 } };
  if (pickActionClip(jump2, found).key !== 'doubleJump') throw new Error('double jump harus memakai klip doubleJump');
  if (pickActionClip(jump2, classifyClips([clip('Jump')])).key !== 'jump') {
    throw new Error('double jump tanpa klip khusus harus memakai klip jump');
  }
  const emoteAction = { pose: 'stand', emote: { emoji: '👍', t: 0.5, dur: 2.2 } };
  if (pickActionClip(emoteAction, found).key !== 'thumbs') throw new Error('emote jempol harus memakai klip thumbs');
  if (resolveModelMode({ pose: 'stand' }, found).mode !== 'locomotion') {
    throw new Error('tanpa aksi harus kembali gerak dasar');
  }
  // Klip backflip memikul putarannya sendiri: transform badan utuh tidak
  // memutar lagi (tidak dobel), tetapi ketinggian loncat tetap diterapkan.
  const clipFlip = wholeBodyTransform(flipAction, { clipKey: 'backflip' });
  if (clipFlip.rot.x !== 0) throw new Error('klip backflip tidak boleh diputar dobel oleh badan utuh');
  const clipJump = wholeBodyTransform(jump2, { clipKey: 'doubleJump' });
  if (clipJump.pos.y !== 1) throw new Error('klip loncat tetap harus terangkat setinggi loncat');
  console.log('klip aksi: terpetakan, diprioritaskan atas prosedural, durasi aksi sama, tidak dobel putar OK');
}

console.log('model-avatar-check: semua lolos');
