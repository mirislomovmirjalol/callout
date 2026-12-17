import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { tokensPlugin } from './vite-tokens.ts'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    tokensPlugin(),
    {
      // The phone deck page (/d/<space>/<code>) and the deck tab (/deck-tab) are their own entry, not the main app.
      name: 'deck-route',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url?.startsWith('/d/') || req.url === '/deck-tab') req.url = '/deck.html'
          next()
        })
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url === '/deck-tab') req.url = '/deck.html'
          next()
        })
      },
      // `vite preview` serves the built files the same way, so the deck page can be measured there.
      configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (req.url?.startsWith('/d/')) req.url = '/deck.html'
          next()
        })
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@shared': path.resolve(import.meta.dirname, '../shared'),
    },
  },
  build: {
    outDir: '../server/dist',
    emptyOutDir: true,
    rollupOptions: { input: { main: path.resolve(import.meta.dirname, 'index.html'), deck: path.resolve(import.meta.dirname, 'deck.html') } },
  },
  server: {
    fs: { allow: ['..'] },
    // Point the dev proxy at your own test server: CALLOUT_WS=ws://127.0.0.1:8101 pnpm dev
    proxy: { '/ws': { target: process.env.CALLOUT_WS ?? 'ws://127.0.0.1:8080', ws: true } },
  },
})
