import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  // catalog.json and all it points to are served, and copied into a build, as they are.
  publicDir: '../3Dmodels',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom', 'ambit-character'] },
  optimizeDeps: { exclude: ['ambit-character', 'ambit-character-react'] },
  server: { fs: { allow: ['.', '../runtime/dist', '../react/dist', '../3Dmodels'] } },
})
