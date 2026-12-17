// three asli + WebGLRenderer tiruan (lihat loader.mjs).
export * from 'three';

export class WebGLRenderer {
  constructor({ canvas } = {}) {
    this.domElement = canvas;
    this.shadowMap = { enabled: false, type: 0 };
    this.renders = 0;
    WebGLRenderer.instances.push(this);
  }
  setPixelRatio(r) { this.pixelRatio = r; }
  getPixelRatio() { return this.pixelRatio || 1; }
  setSize(w, h) { this.size = [w, h]; }
  render(scene, camera) {
    if (!scene || !camera) throw new Error('render tanpa scene/kamera');
    this.renders++;
  }
  dispose() { this.disposed = true; }
}
WebGLRenderer.instances = [];
