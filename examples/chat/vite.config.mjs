import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { api } from './server.mjs'
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'ambit-chat',
      configureServer(server) {
        server.middlewares.use(api)
      },
    },
  ],
  build: {
    license: { fileName: 'third-party.md' },
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom/client'],
          markdown: ['react-markdown', 'remark-gfm'],
          core: ['@assistant-ui/core/react'],
          chat: ['@assistant-ui/react'],
        },
      },
    },
  },
  optimizeDeps: { exclude: ['ambit-character'] },
  server: {
    fs: { allow: ['.', '../../runtime/dist', '../../3Dmodels/boy', '../../3Dmodels/accessories'] },
  },
})
