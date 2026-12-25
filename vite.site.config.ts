import { mergeConfig } from 'vitest/config'
import base from './vite.config'

/** 製品ページ（site/）に置く試用版。どの場所に置いても動くように、道は相対にする。 */
export default mergeConfig(base, {
  base: './',
  publicDir: false,
  build: {
    outDir: 'site/demo',
    emptyOutDir: true,
    // 置き場所によっては .mjs がスクリプトとして返らない。
    rollupOptions: { output: { assetFileNames: (a: { names: string[] }) => (a.names[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]') } },
  },
})
