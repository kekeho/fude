import { expect, it } from 'vitest'
import { mathHtml, refs } from '../src/editor/render'
import { readMacros, parseMacros, texFiles } from '../src/qmd/macros'

const TEX = String.raw`
% \newcommand{\no}{x} 注釈の中は読まない
\newcommand{\hb}{\prec}                        % 先行関係
\newcommand{\Correct}{\mathit{Correct}}
\newcommand\Procs{\Pi}
\DeclareMathOperator{\ts}{T}
\DeclareMathOperator*{\argmax}{arg\,max}
\newcommand{\ev}[3]{\langle\,\mathit{#1},\,\mathsf{#2}\mid #3\,\rangle}
\newcommand{\pct}{50\%}
`

it('命令の定義を読み、数式に使う', () => {
  const macros = readMacros(TEX)
  expect(macros).toEqual({
    '\\hb': '\\prec',
    '\\Correct': '\\mathit{Correct}',
    '\\Procs': '\\Pi',
    '\\ts': '\\operatorname{T}',
    '\\argmax': '\\operatorname*{arg\\,max}',
    '\\ev': '\\langle\\,\\mathit{#1},\\,\\mathsf{#2}\\mid #3\\,\\rangle',
    '\\pct': '50\\%',
  })
  const tex = String.raw`e \hb e' \Rightarrow \ts(e) < \ts(e'),\ \ev{link}{Deliver}{p, m}`
  expect(mathHtml(tex, false)).toContain('broken')
  refs.macros = macros
  expect(mathHtml(tex, false)).not.toContain('broken')
  expect(mathHtml('\\nothing', false)).toContain('broken')
  // 数式の中の定義は、ほかの数式に漏れない。
  mathHtml('\\gdef\\leak{x}\\leak', false)
  expect(mathHtml('\\leak', false)).toContain('broken')
  refs.macros = {}
})

it('省略できる引数の付いたマクロを読み、既定値と指定値の両方で組む', () => {
  const { macros, unread } = parseMacros(String.raw`
\newcommand{\pd}[2][]{\frac{\partial #1}{\partial #2}}
\newcommand{\dd}[2]{\frac{d#1}{d#2}}
\newcommand{\norm}[2][2]{\|#2\|_{#1}}
\newcommand{\unit}[1][x]{#1^2}
\newcommand{\iv}[2][{[0,1]}]{#2 \in #1}
`)
  expect(unread).toEqual([])
  expect(Object.keys(macros)).toEqual(['\\pd', '\\dd', '\\norm', '\\unit', '\\iv'])
  refs.macros = macros
  const rendered = (tex: string) => mathHtml(tex, false).replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/, '')
  try {
    expect(rendered('\\pd{x}')).toBe(rendered('\\frac{\\partial }{\\partial x}'))
    expect(rendered('\\pd[f]{x}')).toBe(rendered('\\frac{\\partial f}{\\partial x}'))
    expect(rendered('\\pd[\\text{a b}]{x}')).toBe(rendered('\\frac{\\partial \\text{a b}}{\\partial x}'))
    expect(rendered('\\norm{v}')).toBe(rendered('\\|v\\|_{2}'))
    expect(rendered('\\norm[\\infty]{v}')).toBe(rendered('\\|v\\|_{\\infty}'))
    expect(rendered('\\unit')).toBe(rendered('x^2'))
    expect(rendered('\\unit[y]')).toBe(rendered('y^2'))
    expect(rendered('\\iv{x}')).toBe(rendered('x \\in [0,1]'))
    expect(rendered('\\iv[{[a,b]}]{x}')).toBe(rendered('x \\in [a,b]'))
  } finally {
    refs.macros = {}
  }
})

it('読めない定義を黙って飛ばさず、名前と行を返す', () => {
  const { macros, unread } = parseMacros(String.raw`
% \def\commented{x}
a \\def b
\newcommand{\ok}{x}
\newcommand{\broken}[2][a]{\frac{#1}{#2}
\newcommand{\zero}[0][a]{x}
\NewDocumentCommand{\xparse}{O{} m}{#1#2}
\def\rawdef#1{#1}
`)
  expect(Object.keys(macros)).toEqual(['\\ok'])
  expect(unread.map((u) => ({ name: u.name, line: u.line }))).toEqual([
    { name: '\\broken', line: 5 },
    { name: '\\zero', line: 6 },
    { name: '\\xparse', line: 7 },
    { name: '\\rawdef', line: 8 },
  ])
  expect(unread[0].source).toContain('\\broken')
})

it('設定に出てくる .tex を探す', () => {
  expect(texFiles('book: {title: a}\nnotation: notation.tex\nformat:\n  pdf:\n    include-in-header: [tex/pre.tex, {text: "\\\\usepackage{x.tex}"}]\n')).toEqual(['notation.tex', 'tex/pre.tex'])
  expect(texFiles(null)).toEqual([])
  expect(texFiles('a: [')).toEqual([])
})
