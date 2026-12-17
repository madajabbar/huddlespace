// Cek logika MediaMesh tanpa browser: RTCPeerConnection, MediaStream, dan
// getUserMedia diganti tiruan sederhana ("SDP" tiruan membawa daftar track).
// Yang dibuktikan: negosiasi "perfect negotiation" konvergen walau kedua sisi
// menawar bersamaan (glare), track mic/kamera/layar sampai ke peer, layar
// dibedakan dari kamera lewat id stream yang diumumkan, mic mati = track null,
// dan koneksi ditutup saat peer keluar space.  Pakai: node frontend/scripts/media-check.mjs
let uid = 0;
const nid = (p) => `${p}-${++uid}`;

class FakeTrack {
  constructor(kind) { this.kind = kind; this.id = nid(kind); this.readyState = 'live'; }
  stop() { this.readyState = 'ended'; }
}
class FakeStream {
  constructor(tracks = []) { this.id = nid('stream'); this.tracks = [...tracks]; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
}
const remoteStreams = new Map(); // id stream pengirim → objek stream di sisi penerima (per pc)

class FakePC {
  constructor() {
    this.signalingState = 'stable';
    this.connectionState = 'new';
    this.senders = [];
    this.got = new Map();
    this.streams = new Map();
    FakePC.all.push(this);
  }
  addTrack(track, stream) {
    const s = { track, streamId: stream.id, mid: nid('mid'), replaceTrack: async (t) => { s.track = t; } };
    this.senders.push(s);
    this.needNeg();
    return s;
  }
  needNeg() {
    if (this.negQ) return;
    this.negQ = true;
    queueMicrotask(() => { this.negQ = false; if (this.signalingState !== 'closed' && this.onnegotiationneeded) this.onnegotiationneeded(); });
  }
  desc(type) { return { type, sdp: JSON.stringify(this.senders.map((s) => ({ mid: s.mid, kind: s.track ? s.track.kind : 'audio', trackId: s.track ? s.track.id : null, streamId: s.streamId }))) }; }
  async setLocalDescription(d) {
    await null;
    if (!d) d = this.desc(this.signalingState === 'have-remote-offer' ? 'answer' : 'offer');
    this.localDescription = d;
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
    if (d.type === 'answer') this.connectionState = 'connected';
  }
  async setRemoteDescription(d) {
    await null;
    if (d.type === 'offer') {
      if (this.signalingState === 'have-local-offer') FakePC.rollbacks++; // rollback implisit (pihak sopan)
      this.signalingState = 'have-remote-offer';
    } else {
      if (this.signalingState !== 'have-local-offer') throw new Error(`answer di state ${this.signalingState}`);
      this.signalingState = 'stable';
      this.connectionState = 'connected';
    }
    for (const t of JSON.parse(d.sdp)) {
      if (!t.trackId || this.got.has(t.mid)) continue;
      this.got.set(t.mid, true);
      let st = this.streams.get(t.streamId);
      if (!st) { st = new FakeStream(); st.id = t.streamId; this.streams.set(t.streamId, st); }
      const tr = new FakeTrack(t.kind);
      st.tracks.push(tr);
      this.ontrack && this.ontrack({ track: tr, streams: [st] });
    }
  }
  async addIceCandidate() {}
  restartIce() {}
  close() { this.signalingState = 'closed'; this.connectionState = 'closed'; FakePC.closed++; }
}
FakePC.all = [];
FakePC.rollbacks = 0;
FakePC.closed = 0;

const el = () => ({ style: {}, append() {}, remove() {}, play: () => Promise.resolve() });
globalThis.document = { createElement: el, body: { append() {} } };
globalThis.window = { isSecureContext: true };
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: {
  getUserMedia: async (c) => new FakeStream([new FakeTrack(c.audio ? 'audio' : 'video')]),
  getDisplayMedia: async () => new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]),
} }, configurable: true });
globalThis.RTCPeerConnection = FakePC;
globalThis.MediaStream = FakeStream;
void remoteStreams;

const { MediaMesh } = await import('../src/media.js');

let fail = 0;
const ok = (c, label) => { console.log(`${c ? '  ✔' : '  ✘'} ${label}`); if (!c) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Dua klien, relay sinyal asinkron (seperti lewat server).
const announced = new Map(); // id pemain → id stream layar yang diumumkan (pesan `media`)
const mesh = {};
const mk = (id) => new MediaMesh({
  myId: id,
  send: (to, data) => setTimeout(() => mesh[to].onSignal(id, JSON.parse(JSON.stringify(data))), 2 + Math.random() * 6),
  onChange: () => {},
  screenIdOf: (pid) => announced.get(pid) || null,
});
mesh[1] = mk(1);
mesh[2] = mk(2);

console.log('MediaMesh dengan RTCPeerConnection tiruan');
// Keduanya menyalakan mic SEBELUM tahu satu sama lain, lalu bertemu bersamaan → glare.
await mesh[1].setMic(true);
await mesh[2].setMic(true);
mesh[1].setPeers(new Set([2]));
mesh[2].setPeers(new Set([1]));
await sleep(120);
const pc1 = mesh[1].peers.get(2).pc, pc2 = mesh[2].peers.get(1).pc;
ok(pc1.signalingState === 'stable' && pc2.signalingState === 'stable', 'negosiasi konvergen ke "stable" walau kedua sisi menawar bersamaan');
ok(FakePC.rollbacks >= 1, `tabrakan offer ditangani pihak sopan (rollback: ${FakePC.rollbacks})`);
ok(mesh[1].streamsOf(2).main?.getAudioTracks().length === 1 && mesh[2].streamsOf(1).main?.getAudioTracks().length === 1, 'suara mic sampai ke dua arah');

await mesh[2].setCam(true);
await sleep(80);
ok(mesh[1].streamsOf(2).main?.getVideoTracks().length === 1, 'kamera B sampai ke A (stream utama)');

const sid = await mesh[2].startShare(() => {});
announced.set(2, sid);
await sleep(80);
const st = mesh[1].streamsOf(2);
ok(st.screen && st.screen.id === sid && st.screen.getVideoTracks().length === 1, 'layar B dikenali sebagai stream layar (id diumumkan)');
ok(st.main && st.main.id !== sid && st.main.getVideoTracks().length === 1, 'kamera B tetap di stream utama, tidak tertukar dengan layar');
ok(mesh[1].audioTracks().length >= 2, 'perekam A bisa mencampur audio mic A + B (+ audio layar)');

const micSender = mesh[1].peers.get(2).senders.mic;
await mesh[1].setMic(false);
await sleep(20);
ok(micSender.track === null && mesh[1].mic === null, 'mic dimatikan: track dilepas (replaceTrack null), perangkat berhenti');
await mesh[1].setMic(true);
await sleep(20);
ok(mesh[1].peers.get(2).senders.mic.track === mesh[1].mic, 'mic dinyalakan lagi tanpa negosiasi ulang (track baru di sender yang sama)');

mesh[2].stopShare();
announced.delete(2); // server mengosongkan screen_stream
await sleep(20);
ok(mesh[2].screen === null && mesh[2].peers.get(1).senders.screen.track === null, 'berhenti berbagi: track layar dilepas');
const after = mesh[1].streamsOf(2);
ok(after.screen === null && after.main && after.main.id !== sid && after.main.getVideoTracks().length === 1, 'setelah berhenti berbagi, kamera B tetap dikenali sebagai kamera (stream layar lama tidak tertukar)');

const closedBefore = FakePC.closed;
mesh[1].setPeers(new Set());
mesh[2].setPeers(new Set());
ok(FakePC.closed - closedBefore === 2 && mesh[1].peers.size === 0, 'keluar space: koneksi ditutup di kedua sisi');
await mesh[1].onSignal(2, { candidate: { candidate: 'x' } });
ok(mesh[1].peers.size === 0, 'sinyal terlambat dari bekas peer diabaikan');

// Sisi baru menerima offer sebelum pesan `space` diproses → koneksi dibuat saat itu.
mesh[3] = mk(3);
mesh[1].setPeers(new Set([3]));
await sleep(80);
ok(mesh[3].peers.has(1) && mesh[3].peers.get(1).pc.signalingState === 'stable', 'offer datang lebih dulu dari pesan space → tetap tersambung');

mesh[1].stopAllLocal();
mesh[2].stopAllLocal();
console.log(fail ? `\nGAGAL: ${fail}` : '\nSEMUA PEMERIKSAAN MEDIA LOLOS');
process.exit(fail ? 1 : 0);
