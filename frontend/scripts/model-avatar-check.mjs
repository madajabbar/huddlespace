// Cek pose avatar GLB tanpa browser: rig humanoid sintetis T-pose tanpa
// klip harus turun lengannya (idle) dan berayun (jalan); nama klip umum
// harus terpetakan; model tanpa tulang tidak dipaksa.
// Pakai: node frontend/scripts/model-avatar-check.mjs
import * as THREE from 'three';
import { classifyClips, createProceduralPose, findHumanoidBones } from '../src/scene/modelAvatar.js';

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
