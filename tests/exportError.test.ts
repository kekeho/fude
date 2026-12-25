import { describe, expect, it } from 'vitest'
import { explain } from '../src/exportError'
import { Project } from '../src/project'
import { memory } from './helpers'

const book = async (chapter: string, other = '# 二章\n\n$a$と$b$の話。\n') => {
  const m = memory({ '_quarto.yml': 'project:\n  type: book\nbook:\n  title: 本\n  chapters:\n    - index.qmd\n    - a.qmd\n    - b.qmd\n', 'index.qmd': '# はじめに\n\n値は大きい。\n', 'a.qmd': `# 章\n\n前の段落。値は$x$である。\n\n${chapter}\n\n後ろの段落。\n`, 'b.qmd': other })
  return Project.open(m.backend, (await m.backend.currentProject())!)
}
/** Quarto が実際に出した形（2026-12-25、TeX Live 2025）。 */
const told = (...lines: string[]) => ['書き出せませんでした。', 'ERROR: ', 'compilation failed- error', ...lines, '', 'see /x/index.log for more information.'].join('\n')
const at = async (chapter: string, why: string) => {
  const project = await book(chapter)
  const { said, place } = explain(project, why)
  return [said, place && project.block({ file: place.path, block: place.block })?.textContent] as const
}

describe('書き出しの失敗を読み解く', () => {
  it('知らない命令', async () => {
    const [said, text] = await at('値は$\\foobar{x}$である。', told('Undefined control sequence.', 'l.195 値は\\(\\foobar', '                   {x}\\)である。'))
    expect(said).toContain('\\foobar という命令は使えません')
    expect(text).toBe('値はである。')
    expect((await at('\\undefinedcmd{本文}である。', told('Undefined control sequence.', 'l.195 \\undefinedcmd', '                 {本文}である。')))[1]).toContain('である。')
  })
  it('知らない環境、続いた添字、& の置き場所', async () => {
    const a = await book('$$\n\\begin{alignd} a &= b \\end{alignd}\n$$')
    const got = explain(a, told('LaTeX Error: Environment alignd undefined.', '', 'l.196 \\begin{alignd}', '                   a &= b \\end{alignd}'))
    expect(got.said).toContain('alignd という環境')
    expect(a.block({ file: got.place!.path, block: got.place!.block })!.type.name).toBe('mathBlock')
    expect(await at('値は$a_b_c$である。', told('Double subscript.', 'l.195 値は\\(a_b_', '                c\\)である。'))).toEqual([expect.stringContaining('添字が2つ'), '値はである。'])
    const b = await book('$$\na & b\n$$')
    expect(explain(b, told('Misplaced alignment tab character &.', 'l.196 a &', '        b')).place!.path).toBe('a.qmd')
  })
  it('$ の付け忘れ', async () => {
    expect((await at('`x_1`{=latex} は値。', told('Missing $ inserted.', '<inserted text> ', '$', 'l.195 x_', '      1 は値。')))[0]).toContain('$ で囲んでください')
  })
  it('波括弧の数が合わないときは、行が分からなくても、数えて探す', async () => {
    const [said, text] = await at('比は$\\frac{1}{2$である。', told('File ended while scanning use of \\frac .', '<inserted text> ', '\\par ', '<*> index.tex'))
    expect([said, text]).toEqual([expect.stringContaining('波括弧'), '比はである。'])
    // `\{` は数えない
    expect((await at('集合$\\{1, 2$の話。', told('File ended while scanning use of \\frac .')))[1]).toBeNull()
  })
  it('分からないものは、当て推量をしない', async () => {
    expect(await at('本文。', told('Emergency stop.', 'l.12 xyzzy'))).toEqual([null, null])
    expect(await at('本文。', '書き出せませんでした。')).toEqual([null, null])
  })
})
