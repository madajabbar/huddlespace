import { defineConfig } from 'vite';

// Saat pengembangan: `npm run dev` di port 5173, API & WebSocket diteruskan ke
// backend Rust di 8788. Produksi: `npm run build` → dist/, disajikan backend.
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8788',
      '/ws': { target: 'ws://localhost:8788', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 900,
  },
});
