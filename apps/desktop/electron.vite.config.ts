import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { defineConfig } from 'electron-vite'

// Plain-JavaScript helpers the sherpa packages start at runtime (a worker thread, a forked child). They are not
// imported, so the bundler never sees them; the packages find them with `new URL('./x.mjs', import.meta.url)`,
// which after bundling is relative to the chunk that holds the package code (out/main/chunks/, or out/main/ when
// it is in the entry). So each file is copied to both, whole (worker.mjs imports its siblings by relative path).
const sherpaHelpers = [
  'packages/stt-sherpa/src/worker.mjs',
  'packages/stt-sherpa/src/agc.mjs',
  'packages/stt-sherpa/src/decodeQueue.mjs',
  'packages/stt-sherpa/src/recognizerCore.mjs',
  'packages/stt-sherpa/src/turnAudio.mjs',
  'packages/tts-sherpa/src/engine-host.mjs',
].map((file) => resolve(__dirname, '../..', file))

const copySherpaHelpers = {
  name: 'copy-sherpa-helpers',
  buildStart(this: { addWatchFile(id: string): void }) {
    for (const file of sherpaHelpers) this.addWatchFile(file)
  },
  generateBundle(this: { emitFile(f: { type: 'asset'; fileName: string; source: string }): void }, _: unknown, bundle: Record<string, unknown>) {
    for (const file of sherpaHelpers) {
      const source = readFileSync(file, 'utf8')
      for (const dir of ['', 'chunks/']) {
        const fileName = `${dir}${basename(file)}`
        if (fileName in bundle) throw new Error(`copy-sherpa-helpers: ${fileName} collides with a bundled file`)
        this.emitFile({ type: 'asset', fileName, source })
      }
    }
  },
}

// The project icon (assets/icon.svg) for the tray and the window, rendered at build time and inlined as PNG data URLs:
// `import icons from 'virtual:app-icons'` gives { 16: 'data:image/png;base64,...', ... }. No PNG file to ship or commit.
const iconSvg = resolve(__dirname, '../../assets/icon.svg')
const APP_ICON_SIZES = [16, 32, 48, 256]
const appIcons = {
  name: 'app-icons',
  resolveId(id: string) {
    return id === 'virtual:app-icons' ? '\0virtual:app-icons' : null
  },
  load(this: { addWatchFile(id: string): void }, id: string) {
    if (id !== '\0virtual:app-icons') return null
    this.addWatchFile(iconSvg)
    const svg = readFileSync(iconSvg)
    const urls = Object.fromEntries(
      APP_ICON_SIZES.map((size) => {
        const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng()
        return [size, `data:image/png;base64,${png.toString('base64')}`]
      }),
    )
    return `export default ${JSON.stringify(urls)}`
  },
}

export default defineConfig({
  main: {
    plugins: [copySherpaHelpers, appIcons],
    build: {
      // Third-party deps stay external (resolved from node_modules at runtime).
      // @pva/* export raw .ts sources, so they must be bundled.
      externalizeDeps: { exclude: ['@pva/core', '@pva/protocol', '@pva/stt-deepgram', '@pva/stt-sherpa', '@pva/tts-cartesia', '@pva/tts-elevenlabs', '@pva/tts-sherpa', '@pva/agent-claude-code'] },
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
