import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
        // Sandboxed preload must be CJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: {
        input: {
          'overlay-stt/index': resolve(__dirname, 'src/renderer/overlay-stt/index.html'),
          'overlay-tts/index': resolve(__dirname, 'src/renderer/overlay-tts/index.html'),
          'settings/index': resolve(__dirname, 'src/renderer/settings/index.html'),
        },
      },
    },
  },
})
