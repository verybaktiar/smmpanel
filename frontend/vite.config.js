import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Tailwind hanya dipakai halaman percobaan (trial.html). Plugin dipasang di sini
  // supaya berkas .css yang meng-@import tailwindcss ikut dikompilasi; halaman
  // utama tidak mengimpornya, jadi preflight tidak menyentuh 30 halaman lama.
  plugins: [react(), tailwindcss()],
  server: {
    port: 5175,
    proxy: {
      // API Express lama (port 3000) — frontend React ngobrol ke sini
      '/api': 'http://localhost:3000',
      '/config.js': 'http://localhost:3000',
      '/config.json': 'http://localhost:3000',
      '/farm': 'http://localhost:3000',
    },
  },
  build: {
    rollupOptions: {
      input: {
        // Entry utama tetap satu-satunya yang dibuka pengguna.
        main: 'index.html',
        // Halaman percobaan tema; dibuka manual di /trial.html.
        trial: 'trial.html',
      },
    },
  },
})
