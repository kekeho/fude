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
`
  const macros = readMacros(tex)
  expect(Object.keys(macros)).toEqual(['\\pd', '\\dd', '\\norm'])
  expect(expandOptionalMacros('\\pd{x}', macros)).toBe('\\frac{\\partial }{\\partial x}')
  expect(expandOptionalMacros('\\pd[f]{x}', macros)).toBe('\\frac{\\partial f}{\\partial x}')
  expect(expandOptionalMacros('\\norm{v}', macros)).toBe('\\|v\\|_{2}')
  expect(expandOptionalMacros('\\norm[\\infty]{v}', macros)).toBe('\\|v\\|_{\\infty}')

  const merged = mergeMacros([macros])
  refs.macros = merged
  expect(mathHtml('\\pd{x} + \\pd[f]{x} + \\dd{y}{t}', false)).not.toContain('broken')
  refs.macros = {}
})

it('読めないマクロ定義を警告として返す (#38)', () => {
  const warnings = readMacroWarnings('\\newcommand{\\broken}[2] no_braces\n\\NewDocumentCommand{\\fancy}{O{}m}{#1#2}')
  expect(warnings.map((w) => w.name)).toEqual(['\\broken', '\\fancy'])
})
