import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  build: { outDir: '../server/dist', emptyOutDir: true },
  server: {
    // Point the dev proxy at your own test server: CALLOUT_WS=ws://127.0.0.1:8101 pnpm dev
    proxy: { '/ws': { target: process.env.CALLOUT_WS ?? 'ws://127.0.0.1:8080', ws: true } },
  },
})
