import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Tema Hummingbird dipakai seluruh app. Aturan Hummingbird hidup di @layer,
  // sedangkan CSS halaman lama unlayered: unlayered menang, jadi halaman yang
  // belum dimigrasikan tetap tampil seperti sebelumnya.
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
})
