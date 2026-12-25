// PDF の表示に要る字形の対応表など。日本語の PDF は、これがないと文字が出ないことがある。
import { cpSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'node_modules/pdfjs-dist')
const to = join(root, 'public/pdfjs')
mkdirSync(to, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) cpSync(join(from, dir), join(to, dir), { recursive: true })
