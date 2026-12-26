import { expect, it } from 'vitest'
import { mathHtml, refs } from '../src/editor/render'
import { expandOptionalMacros, mergeMacros, readMacros, readMacroWarnings, texFiles } from '../src/qmd/macros'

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

it('設定に出てくる .tex を探す', () => {
  expect(texFiles('book: {title: a}\nnotation: notation.tex\nformat:\n  pdf:\n    include-in-header: [tex/pre.tex, {text: "\\\\usepackage{x.tex}"}]\n')).toEqual(['notation.tex', 'tex/pre.tex'])
  expect(texFiles(null)).toEqual([])
  expect(texFiles('a: [')).toEqual([])
})

it('省略できる引数の付いたマクロを読み、展開して表示できる (#38)', () => {
  const tex = String.raw`
\newcommand{\pd}[2][]{\frac{\partial #1}{\partial #2}}
\newcommand{\dd}[2]{\frac{d#1}{d#2}}
\newcommand{\norm}[2][2]{\|#2\|_{#1}}
\newcommand{\myop}[1][x]{#1^2}
\newcommand{\iv}[2][{[0,1]}]{#2 \in #1}
\newcommand{\ro}[2][{[0,1)}]{#2 \in #1}
`
  const macros = readMacros(tex)
  expect(Object.keys(macros)).toEqual(['\\pd', '\\dd', '\\norm', '\\myop', '\\iv', '\\ro'])
  expect(expandOptionalMacros('\\pd{x}', macros)).toBe('\\frac{\\partial }{\\partial x}')
  expect(expandOptionalMacros('\\pd[f]{x}', macros)).toBe('\\frac{\\partial f}{\\partial x}')
  expect(expandOptionalMacros('\\pd[\\text{a b}]{x}', macros)).toBe('\\frac{\\partial \\text{a b}}{\\partial x}')
  expect(expandOptionalMacros('\\norm{v}', macros)).toBe('\\|v\\|_{2}')
  expect(expandOptionalMacros('\\norm[\\infty]{v}', macros)).toBe('\\|v\\|_{\\infty}')
  expect(expandOptionalMacros('\\myop', macros)).toBe('x^2')
  expect(expandOptionalMacros('\\myop[y]', macros)).toBe('y^2')
  expect(expandOptionalMacros('\\iv{x}', macros)).toBe('x \\in [0,1]')
  expect(expandOptionalMacros('\\iv[{[a,b]}]{x}', macros)).toBe('x \\in [a,b]')
  expect(expandOptionalMacros('\\ro{x}', macros)).toBe('x \\in [0,1)')

  const merged = mergeMacros([macros])
  refs.macros = merged
  expect(mathHtml('\\pd{x} + \\pd[f]{x} + \\dd{y}{t} + \\iv{x} + \\myop[y]', false)).not.toContain('broken')
  refs.macros = {}
})

it('読めないマクロ定義を行番号付きで警告として返し、\\\\def は誤検出しない (#38)', () => {
  const tex = String.raw`% \def\commented{x}
a \\def b
\newcommand{\ok}{x}
\newcommand{\broken}[2][a]{\frac{#1}{#2}
\newcommand{\zero}[0][a]{x}
\NewDocumentCommand{\xparse}{O{}m}{#1#2}
\def\rawdef#1{#1}
`
  const warnings = readMacroWarnings(tex)
  expect(warnings.map((w) => ({ name: w.name, line: w.line }))).toEqual([
    { name: '\\broken', line: 4 },
    { name: '\\zero', line: 5 },
    { name: '\\xparse', line: 6 },
    { name: '\\rawdef', line: 7 },
  ])
})
