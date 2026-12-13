import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { threeLibs } from '../scripts/copy-three-libs.mjs'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

const API_TARGET = process.env.API_TARGET ?? 'http://127.0.0.1:8787'

export default defineConfig({
  root: here('.'),
  publicDir: here('../video/public'),
  plugins: [react(), tailwindcss(), threeLibs()],
  resolve: {
    alias: {
      '@shared': here('../shared'),
      '@video': here('../video'),
    },
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client'],
  },
  server: {
    host: '127.0.0.1', port: 5173,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
      '/files': { target: API_TARGET, changeOrigin: true },
      '/static': { target: API_TARGET, changeOrigin: true },
    },
  },
  build: {
    outDir: here('dist'),
    emptyOutDir: true,
  },
})
