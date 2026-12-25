import { describe, expect, it } from 'vitest'
import { mathTrouble } from '../src/review/math'
import { Project } from '../src/project'
import { checkRefs, nearest } from '../src/review/refs'
import { memory } from './helpers'

const YML = 'book:\n  chapters:\n    - index.qmd\n    - a.qmd\nbibliography: refs.bib\n'
const BIB = '@article{lamport1978time,\n  title = {Time},\n  year = {1978},\n}\n'
async function check(files: Record<string, string>, paths = ['a.qmd'], images: string[] = []) {
  const { backend, info } = memory({ '_quarto.yml': YML, 'refs.bib': BIB, 'index.qmd': '# はじめに\n', ...files }, { readBytes: async (p) => (images.includes(p) ? new Uint8Array() : Promise.reject(new Error(p))) })
  const project = await Project.open(backend, info)
  return (await checkRefs(project, paths)).map((f) => [f.path, f.message.replace(/`/g, ''), f.quote?.exact ?? null, f.suggestion])
}

describe('参照のチェック', () => {
  it('参照先のない参照と文献を見つけ、近い名前を案として出す', async () => {
    const found = await check({ 'a.qmd': '# 章 {#sec-a}\n\n::: {#def-hb}\n定義．\n:::\n\n[@def-hd]と[@lamport1987time, p. 3]と[@thm-none; @def-hb]を見よ．\n' })
    expect(found).toEqual([
      ['a.qmd', '参照先のラベル def-hd が、本の中にありません。', '[@def-hd]', '[@def-hb]'],
      ['a.qmd', '文献 lamport1987time が、文献リストにありません。', '[@lamport1987time, p. 3]', '[@lamport1978time, p. 3]'],
      ['a.qmd', '参照先のラベル thm-none が、本の中にありません。', '[@thm-none; @def-hb]', null],
    ])
  })
  it('ほかの章、数式、擬似コードの行、本が独自に決めたラベルは、あるものとして扱う', async () => {
    const other = '# 前 {#sec-i}\n\n::: {#mod-pl}\n完全リンク．\n:::\n\n$$\nx\n$$ {#eq-x}\n\n```pseudocode\n#| label: alg-a\n\\State $x$ \\label{ln-max}\n```\n'
    expect(await check({ 'index.qmd': other, 'a.qmd': '# 章\n\n[@sec-i; @mod-pl]と[@eq-x]と[@alg-a]の[@ln-max]．\n' })).toEqual([])
    expect(await check({ 'index.qmd': other, 'a.qmd': '# 章\n\n[@mod-xyzw]．\n' })).toEqual([['a.qmd', '参照先のラベル mod-xyzw が、本の中にありません。', '[@mod-xyzw]', null]])
  })
  it('図のファイルがないときと、図や表がどこからも参照されていないとき', async () => {
    const a = '# 章\n\n[@fig-a]．\n\n![図1](figures/a.svg){#fig-a}\n\n![図2](figures/b.svg){#fig-b}\n\n![](https://example.com/x.png)\n\n| a |\n|---|\n| 1 |\n\n: 表 {#tbl-t}\n'
    expect(await check({ 'a.qmd': a }, ['a.qmd'], ['figures/b.svg'])).toEqual([
      ['a.qmd', 'この図は、本文から参照されていません。', null, null],
      ['a.qmd', 'この表は、本文から参照されていません。', null, null],
      ['a.qmd', '図のファイル figures/a.svg が見つかりません。', null, null],
    ])
  })
  it('同じラベル、脚注、案内の相手', async () => {
    const a = '# 章 {#sec-a}\n\n本文[^x]と[^y]．\n\n[^x]: 注．\n\n## 節 {#sec-i}\n\n::: {.tosecond to="sec-none"}\n案内．\n:::\n'
    expect(await check({ 'index.qmd': '# 前 {#sec-i}\n', 'a.qmd': a })).toEqual([
      ['a.qmd', '脚注 y の内容が、この章にありません。', '[^y]', null],
      ['a.qmd', 'ラベル sec-i は、「前」でも使われています。', null, null],
      ['a.qmd', '案内先のラベル sec-none が、本の中にありません。', null, null],
    ])
  })
  it('表の中の参照も見る。コードの中は見ない', async () => {
    const a = '# 章\n\n| a |\n|---|\n| [@def-no] |\n\n```python\nx = "[@def-no2]"\n```\n\nメール a@example.com は参照ではない。\n'
    expect((await check({ 'a.qmd': a })).map((f) => f[1])).toEqual(['参照先のラベル def-no が、本の中にありません。'])
  })
  it('案は、近いものが1つに決まるときだけ', () => {
    expect([nearest('sec-tiem', ['sec-time', 'sec-order']), nearest('sec-b', ['sec-a', 'sec-c']), nearest('xyz', ['sec-a'])]).toEqual(['sec-time', null, null])
  })
})

describe('書き出すと必ず失敗する数式', () => {
  it('続いた添字、環境の外の &、数の合わない波括弧を見つける', () => {
    expect(mathTrouble('a_b_c')).toContain('添字が2つ')
    expect(mathTrouble('a^b^c')).toContain('添字が2つ')
    expect(mathTrouble('a & b')).toContain('& は')
    expect(mathTrouble('x + \\frac{1}{2')).toContain('波括弧')
    expect(mathTrouble('a}')).toContain('波括弧')
  })
  it('正しい式や、知らない命令、書き始めたばかりの式には言わない', () => {
    for (const tex of ['', '  ', 'a_{b_c}', "a'^2", '\\{1, 2\\}', '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}', '\\SI{3}{m}', '\\begin{mine} a \\end{mine}', '\\foo']) expect(mathTrouble(tex), tex).toBeNull()
  })
})

it('数式の多い本でも、2回目からは待たせない', async () => {
  const chapter = (c: number) => `# 章${c}\n\n${Array.from({ length: 200 }, (_, i) => `値$x_{${c},${i}} + \\alpha^{${i}}$と$\\frac{a_{${i}}}{b_{${c}}}$．`).join('\n\n')}\n`
  const files: Record<string, string> = { '_quarto.yml': `project:\n  type: book\nbook:\n  title: 本\n  chapters:\n    - index.qmd\n${Array.from({ length: 15 }, (_, i) => `    - c${i}.qmd\n`).join('')}`, 'index.qmd': '# はじめに\n' }
  for (let i = 0; i < 15; i++) files[`c${i}.qmd`] = chapter(i)
  const m = memory(files)
  const project = await Project.open(m.backend, (await m.backend.currentProject())!)
  expect(await checkRefs(project)).toEqual([])
  const start = performance.now()
  await checkRefs(project)
  // 6,000の式を覚えていれば 0.03 秒ほど。毎回調べ直すと 0.3 秒を超える
  expect(performance.now() - start).toBeLessThan(200)
})
