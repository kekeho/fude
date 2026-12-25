import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** pseudocode の CSS は、KaTeX の CSS を外部の CDN から読もうとする。同じものを手元に持っているので外す。 */
const offline: Plugin = {
  name: 'no-remote-css',
  enforce: 'pre',
  transform: (code, id) => (/pseudocode.*\.css/.test(id) ? code.replace(/@import\s+url\([^)]*\);?/g, '') : null),
}

export default defineConfig({
  plugins: [offline, react()],
  clearScreen: false,
  resolve: {
    dedupe: ['katex'],
    alias: { mathjax: fileURLToPath(new URL('./src/editor/noMathjax.ts', import.meta.url)) },
  },
  server: { port: 5178, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/test-results/**', '**/site/**'] } },
  build: { target: 'safari18', chunkSizeWarningLimit: 4000 },
  // 種を変えて何度も回す試験は、ほかと重なると5秒を超えることがある。
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
})
