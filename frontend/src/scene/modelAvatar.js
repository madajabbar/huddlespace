// Avatar 3D dari file GLB/VRM unggahan pengguna.
// - Tinggi dinormalisasi setara avatar chibi (±1,72), kaki di lantai,
//   pusat XZ di titik avatar, hadap mengikuti arah gerak (root avatar).
// - Klip animasi bawaan dicari dari namanya: idle / walk / run (crossfade).
//   Tanpa klip, model tetap tampil dan bergoyang prosedural saat bergerak.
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

function pickClip(clips, patterns) {
  for (const re of patterns) {
    const hit = clips.find((c) => re.test((c.name || '').toLowerCase()));
    if (hit) return hit;
  }
  return null;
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

  const clips = gltf.animations || [];
  const idleClip = pickClip(clips, [/idle/, /stand/, /breath/, /wait/])
    || (clips.length === 1 && !/t[-_ ]?pose|a[-_ ]?pose/.test((clips[0].name || '').toLowerCase()) ? clips[0] : null);
  const walkClip = pickClip(clips, [/walk/, /stroll/]);
  const runClip = pickClip(clips, [/run/, /sprint/, /jog/]);
  let mixer = null;
  const actions = {};
  if (idleClip || walkClip || runClip) {
    mixer = new THREE.AnimationMixer(scene);
    for (const [key, clip] of [['idle', idleClip], ['walk', walkClip], ['run', runClip]]) {
      if (!clip) continue;
      const a = mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity);
      actions[key] = a;
    }
  }
  let current = null;
  let phase = 0;
  const play = (key) => {
    const next = actions[key] || actions.idle || actions.walk || null;
    if (!next || next === current) return;
    next.reset().setEffectiveWeight(1).fadeIn(0.25).play();
    if (current) current.fadeOut(0.25);
    current = next;
  };
  play('idle');

  return {
    group,
    triangles: Math.round(triangles),
    hasAnimation: !!mixer,
    update(dt, speed) {
      const moving = speed > 0.15;
      if (mixer) {
        play(!moving ? 'idle' : speed > 4.2 && actions.run ? 'run' : 'walk');
        if (current === actions.walk) current.timeScale = THREE.MathUtils.clamp(speed / 3.2, 0.6, 1.7);
        if (current === actions.run) current.timeScale = THREE.MathUtils.clamp(speed / 6.0, 0.7, 1.4);
        mixer.update(dt);
      }
      // Tanpa klip jalan: goyangan prosedural supaya tidak meluncur kaku.
      if (!actions.walk && moving) {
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
