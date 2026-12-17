// Loader hook Node untuk game-check.mjs: saat game.js / avatarEditor.js mengimpor
// 'three', berikan three-shim.mjs (semua ekspor three asli, kecuali WebGLRenderer
// yang diganti tiruan karena Node tidak punya WebGL). Modul lain memakai three asli.
// auth-check.mjs: main.js diuji tanpa scene 3D, jadi impor './game.js' dari
// main.js diganti game-stub.mjs, dan file CSS diganti modul kosong.
export async function resolve(specifier, context, next) {
  if (specifier.endsWith('.css')) return { url: 'data:text/javascript,export default {}', shortCircuit: true };
  if (specifier === './game.js' && context.parentURL && /\/src\/main\.js(\?.*)?$/.test(context.parentURL)) {
    return { url: new URL('./game-stub.mjs', import.meta.url).href, shortCircuit: true };
  }
  if (specifier === 'three' && context.parentURL && /\/src\/(game|ui\/avatarEditor)\.js$/.test(context.parentURL)) {
    return { url: new URL('./three-shim.mjs', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
