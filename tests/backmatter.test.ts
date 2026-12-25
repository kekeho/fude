import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { backPageIn, citesAll, dropRefTitle, pageText, setCitesAll, usesExtension } from '../src/qmd/backmatter'
import { newBook } from '../src/newbook'
import { createEdition } from '../src/editions/create'
import { Project } from '../src/project'
import { memory, open } from './helpers'

const book = (more: Record<string, string> = {}) => {
  const files = newBook({ title: '本', author: '著者', kind: 'practical', lang: 'ja', vertical: false, paper: '' })
  return memory({ ...files, 'bib/references.bib': '@book{knuth, author={Donald Knuth}, title={TAOCP}, publisher={AW}, year=1968}\n', 'chapters/chapter-1.qmd': '# 時計\n\n先行関係\\index{せんこうかんけい@先行関係}と家族\\index{かぞく@家族} [@knuth]。\n\n先行関係\\index{せんこうかんけい@先行関係}。\n', ...more })
}
const opened = async (m = book()) => ({ ...m, p: await Project.open(m.backend, (await m.backend.currentProject())!) })

describe('巻末のページ', () => {
  it('読み書きしても変わらず、どのページかが分かる', () => {
    for (const kind of ['references', 'index'] as const) {
      const text = pageText(kind, 'ja')
      const { doc, lossless } = open(text)
      expect([lossless, backPageIn(doc)]).toEqual([true, kind])
    }
    expect(backPageIn(open('# 索引\n\n本文\n').doc)).toBeNull()
  })
  it('設定の1行だけを変える', () => {
    const yml = '# 注\nlang: ja\nreference-section-title: 参考文献 # 題\nbibliography: a.bib\n'
    expect(dropRefTitle(yml)).toBe('# 注\nlang: ja\nbibliography: a.bib\n')
    expect(setCitesAll(yml, true)).toBe(`${yml}nocite: "@*"\n`)
    expect(citesAll(setCitesAll(yml, true))).toBe(true)
    expect(setCitesAll(setCitesAll(yml, true), false)).toBe(yml)
  })
  it('索引はいちばん後ろ、参考文献はその前に置く。何度足しても増えない', async () => {
    const { p, files } = await opened()
    await p.addBackPage('index')
    await p.addBackPage('references')
    expect(p.book).toEqual(['index.qmd', 'chapters/chapter-1.qmd', 'references.qmd', 'term-index.qmd'])
    const yml = files.get('_quarto.yml')!
    expect(yml).toContain('  - _filters/fude-index.yml')
    expect(yml).not.toContain('reference-section-title')
    expect(files.get('_filters/fude-index.lua')).toContain('index-terms')
    expect([p.canAddBackPage('index'), p.canAddBackPage('references')]).toEqual([false, false])
    // 章を足すときも、巻末のページは後ろに残る。
    await p.addChapter('chapters/chapter-2.qmd', 'chapters/chapter-1.qmd', '# 次\n')
    expect(p.book.slice(-3)).toEqual(['chapters/chapter-2.qmd', 'references.qmd', 'term-index.qmd'])
  })
  it('言語版にも、その言語の題で入る', async () => {
    const { p, files } = await opened()
    await p.addBackPage('index')
    await createEdition(p, { lang: 'en', title: 'Book', subtitle: '', author: 'A', parts: [] })
    expect(files.get('en/term-index.qmd')).toBe(pageText('index', 'en'))
    expect(files.get('en/_filters/fude-index.lua')).toBe(files.get('_filters/fude-index.lua'))
    await p.addBackPage('references')
    expect(files.get('en/references.qmd')).toBe(pageText('references', 'en'))
    expect(p.editions[1].book).toEqual(['en/index.qmd', 'en/chapters/chapter-1.qmd', 'en/references.qmd', 'en/term-index.qmd'])
  })
  it('専用の拡張で組む本には、足さない', () => {
    expect(usesExtension('format:\n  textbook-html: default\n  textbook-pdf: default\n')).toBe(true)
    expect(usesExtension('format:\n  html: default\n  pdf:\n    documentclass: jlreq\n')).toBe(false)
  })

  const quarto = ['/usr/local/bin/quarto', join(homedir(), '.local/share/quarto/bin/quarto'), '/Applications/quarto/bin/quarto'].find(existsSync)
  it.skipIf(!quarto)('本物の Quarto で、EPUB に索引と文献の一覧が入る', async () => {
    const { p, files } = await opened(book({ 'chapters/app.qmd': '# 数学\n\n家族\\index{かぞく@家族}。\n' }))
    await p.arrange((q) => q.replace('chapters/chapter-1.qmd\n', 'chapters/chapter-1.qmd\n  appendices:\n    - chapters/app.qmd\n'))
    await p.addBackPage('index')
    await p.addBackPage('references')
    const root = mkdtempSync(join(tmpdir(), 'fude-back-'))
    try {
      for (const [path, text] of files) (mkdirSync(dirname(join(root, path)), { recursive: true }), writeFileSync(join(root, path), text))
      execFileSync(quarto!, ['render', '--to', 'epub'], { cwd: root, stdio: 'pipe' })
      execFileSync('/usr/bin/unzip', ['-oq', '_book/本.epub', '-d', 'x'], { cwd: root })
      const pages = [1, 2, 3, 4, 5].map((n) => readFileSync(join(root, `x/EPUB/text/ch00${n}.xhtml`), 'utf8'))
      const index = pages.at(-1)!
      const words = index.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
      expect(words).toContain('索引 か 家族 1 , A さ 先行関係 1')
      expect(index).toMatch(/href="ch002\.xhtml#idx-\d+">1<\/a>/)
      expect(pages.at(-2)).toContain('Knuth, Donald')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 120_000)
})
