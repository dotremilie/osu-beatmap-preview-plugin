import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('.', import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/osu-proxy': {
        target: 'https://osu.ppy.sh',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/osu-proxy/, ''),
      },
      '/beatconnect-proxy': {
        target: 'https://beatconnect.io',
        changeOrigin: true,
        rewrite: path => path.replace(/^\/beatconnect-proxy/, ''),
      },
    },
  },
  build: {
    rollupOptions: {
      input: {
        popup: `${rootDir}index.html`,
        background: `${rootDir}src/background.ts`,
      },
      output: {
        entryFileNames: chunk => chunk.name === 'background'
          ? 'background.js'
          : 'assets/[name]-[hash].js',
      },
    },
  },
})
