import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// WebXR needs a secure context. basicSsl serves a self-signed HTTPS cert so the
// Quest browser can reach the dev server over your LAN (host: true).
export default defineConfig({
  base: './',
  build: { chunkSizeWarningLimit: 1000, target: 'es2022' }, // three.js alone is ~650 kB
  plugins: [basicSsl()],
  server: { host: true },
  preview: { host: true },
});
