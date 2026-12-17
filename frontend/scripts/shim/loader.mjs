// Loader hook Node untuk game-check.mjs: saat game.js / avatarEditor.js mengimpor
// 'three', berikan three-shim.mjs (semua ekspor three asli, kecuali WebGLRenderer
// yang diganti tiruan karena Node tidak punya WebGL). Modul lain memakai three asli.
export async function resolve(specifier, context, next) {
  if (specifier === 'three' && context.parentURL && /\/src\/(game|ui\/avatarEditor)\.js$/.test(context.parentURL)) {
    return { url: new URL('./three-shim.mjs', import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
