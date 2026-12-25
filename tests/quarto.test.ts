import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { INDEX_FILES, INDEX_FILTER, INDEX_YML, pageText } from '../src/qmd/backmatter'

const quarto = [join(homedir(), '.local/share/quarto/bin/quarto'), '/usr/local/bin/quarto', '/opt/homebrew/bin/quarto'].find((p) => existsSync(p))

/** 実際の Quarto で組む。入っていない環境では飛ばす。 */
describe.skipIf(!quarto)('索引のページを組む', () => {
  const book = (chapters: string) => ({
    '_quarto.yml': `project:\n  type: book\nlang: ja\nbook:\n  title: 本\n  chapters:\n${chapters}format:\n  html: default\nmetadata-files:\n  - ${INDEX_FILES.yml}\n`,
    'index.qmd': '# はじめに {.unnumbered}\n\nまえがき\\index{まえがき}。\n',
    'a.qmd': '# 時計\n\n時計\\index{とけい@時計}がずれる。\n',
    'term-index.qmd': pageText('index', 'ja'),
    [INDEX_FILES.lua]: INDEX_FILTER,
    [INDEX_FILES.yml]: INDEX_YML,
  })
  for (const [name, chapters] of [
    ['章だけの本', '    - index.qmd\n    - a.qmd\n    - term-index.qmd\n'],
    ['部のある本', '    - index.qmd\n    - part: 第一部\n      chapters:\n        - a.qmd\n    - term-index.qmd\n'],
    ['付録のある本', '    - index.qmd\n    - a.qmd\n  appendices:\n    - term-index.qmd\n'],
  ] as const)
    it(name, { timeout: 120_000 }, () => {
      const dir = mkdtempSync(join(tmpdir(), 'fude-quarto-'))
      try {
        for (const [path, text] of Object.entries(book(chapters))) {
          mkdirSync(dirname(join(dir, path)), { recursive: true })
          writeFileSync(join(dir, path), text)
        }
        execFileSync(quarto!, ['render', dir, '--to', 'html'], { stdio: ['ignore', 'pipe', 'pipe'] })
        const page = readFileSync(join(dir, '_book/term-index.html'), 'utf8')
        expect(page).toMatch(/時計.*href="[^"]*a\.html#idx-1"/s)
        expect(page).toContain('まえがき')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
})
