import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import seoPages from './seo-pages.js'

export default defineConfig({
  plugins: [react(), seoPages()],
  build: { outDir: 'dist' }
})
