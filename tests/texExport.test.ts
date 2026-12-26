import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { isTableTwoCol, isTwoCol, setTableTwoCol, setTwoCol } from '../src/qmd/attrs'
import { buildTexBundle, writeTexBundle } from '../src/texExport'
import type { Backend } from '../src/platform/backend'

function memoryBackend(files: Record<string, string>, svgToPdf?: (svg: string) => Promise<Uint8Array>): { backend: Backend; files: Record<string, string>; bytes: Record<string, Uint8Array> } {
  const store: Record<string, string> = { ...files }
  const bytes: Record<string, Uint8Array> = {}
  const backend = {
    kind: 'web',
    readText: async (p: string) => (p in store ? store[p] : null),
    readBytes: async (p: string) => bytes[p] ?? new TextEncoder().encode(store[p] ?? ''),
    writeText: async (p: string, text: string) => {
      store[p] = text
      return true
    },
    putFigure: async (p: string, data: Uint8Array) => {
      bytes[p] = data
    },
    ...(svgToPdf && { svgToPdf }),
  } as unknown as Backend
  return { backend, files: store, bytes }
}

describe('図・表の1段／2段通し属性 (#50)', () => {
  it('図の属性で fig-env="figure*" を付け外しでき、他の属性は残る', () => {
    expect(isTwoCol('{#fig-a width=80%}', 'fig')).toBe(false)
    const wide = setTwoCol('{#fig-a width=80%}', 'fig', true)
    expect(wide).toBe('{#fig-a width=80% fig-env="figure*"}')
    expect(isTwoCol(wide, 'fig')).toBe(true)
    const back = setTwoCol(wide, 'fig', false)
    expect(back).toBe('{#fig-a width=80%}')
    expect(isTwoCol(back, 'fig')).toBe(false)
  })

  it('表の説明行で tbl-env="table*" を付け外しできる', () => {
    const cap = ': 評価結果 {#tbl-perf}'
    expect(isTableTwoCol(cap)).toBe(false)
    const wide = setTableTwoCol(cap, true)
    expect(wide).toBe(': 評価結果 {#tbl-perf tbl-env="table*"}')
    expect(isTableTwoCol(wide)).toBe(true)
    expect(setTableTwoCol(wide, false)).toBe(': 評価結果 {#tbl-perf}')
  })
})

describe('\\input 用の TeX 断片書き出し (#50)', () => {
  const sampleQmd = `---
title: "Logical Time and Consensus"
author:
  - name: Alice Tanaka
    affiliations:
      - name: University of Tokyo
abstract: |
  This paper studies logical clocks and consensus.
bibliography: references.bib
---

# Introduction {#sec-intro}

Distributed systems rely on event ordering [@lamport1978time; @fischer1985impossibility].

$$
\\Delta t(\\tau) \\le 2 \\rho \\tau
$$ {#eq-drift}

As shown in [@eq-drift] and [@sec-intro], physical clocks drift.

![Single-column diagram.](figures/spacetime.svg){#fig-single width=85%}

![Two-column spanning diagram.](figures/wide.svg){#fig-wide width=90% fig-env="figure*"}

| Nodes | Median (ms) | p99 (ms) |
|-------|------------:|---------:|
| 3     | 1.2         | 3.8      |
| 5     | 1.9         | 5.4      |

: Performance summary. {#tbl-perf tbl-env="table*"}

\`\`\`pseudocode
#| label: alg-lamport
#| html-line-number: true

\\begin{algorithm}
\\caption{Lamport Clock}
\\begin{algorithmic}
\\Procedure{Tick}{}
  \\State $l \\gets l + 1$
\\EndProcedure
\\end{algorithmic}
\\end{algorithm}
\`\`\`
`

  const sampleBib = `@article{lamport1978time,
  author = {Leslie Lamport},
  title = {Time, Clocks, and the Ordering of Events},
  year = {1978}
}
`

  it('プリアンブルなしのクリーンな body.tex と abstract.tex を生成する', async () => {
    const { backend } = memoryBackend({
      'paper.qmd': sampleQmd,
      'references.bib': sampleBib,
      'figures/spacetime.svg': '<svg/>',
      'figures/wide.svg': '<svg/>',
    })
    const project = await Project.open(backend, { name: 'paper', path: '/tmp/paper', files: ['paper.qmd'], quarto: null })
    // #49: frontmatter の title が見出しより優先され、単一原稿の bibliography も読まれる
    expect(project.title('paper.qmd')).toBe('Logical Time and Consensus')
    expect(project.references).toHaveLength(1)
    expect(project.numbers().size).toBe(0)

    const bundle = buildTexBundle(project, project.editions[0], true)
    expect(bundle.body).not.toContain('\\documentclass')
    expect(bundle.body).not.toContain('\\begin{document}')
    expect(bundle.body).not.toContain('longtable')
    expect(bundle.body).toContain('% Required packages:')
    expect(bundle.body).toContain('\\section{Introduction}\\label{sec-intro}')
    expect(bundle.body).toContain('\\cite{lamport1978time,fischer1985impossibility}')
    expect(bundle.body).toContain('\\eqref{eq-drift}')
    expect(bundle.body).toContain('\\ref{sec-intro}')
    expect(bundle.body).toContain('\\begin{figure}[htbp]')
    expect(bundle.body).toContain('\\includegraphics[width=0.85\\linewidth]{figures/spacetime.pdf}')
    expect(bundle.body).toContain('\\begin{figure*}[t]')
    expect(bundle.body).toContain('\\includegraphics[width=0.9\\textwidth]{figures/wide.pdf}')
    expect(bundle.body).toContain('\\begin{table*}[t]')
    expect(bundle.body).toContain('\\begin{tabular}{lrr}')
    expect(bundle.body).toContain('\\toprule')
    expect(bundle.body).toContain('\\caption{Lamport Clock}\\label{alg-lamport}')
    expect(bundle.abstract).toBe('This paper studies logical clocks and consensus.\n')
    expect(bundle.packages).toEqual(expect.arrayContaining(['amsmath', 'booktabs', 'graphicx', 'algorithm', 'algpseudocode']))
  })

  it('writeTexBundle が _tex/ に本文・要旨・文献・変換済み図を書き出す', async () => {
    const fakePdf = new Uint8Array([0x25, 0x50, 0x44, 0x46])
    const { backend, files, bytes } = memoryBackend(
      {
        'paper.qmd': sampleQmd,
        'references.bib': sampleBib,
        'figures/spacetime.svg': '<svg/>',
        'figures/wide.svg': '<svg/>',
      },
      async () => fakePdf,
    )
    const project = await Project.open(backend, { name: 'paper', path: '/tmp/paper', files: ['paper.qmd'], quarto: null })
    const out = await writeTexBundle(project, project.editions[0])
    expect(out.path).toBe('_tex/body.tex')
    expect(out.failedFigures).toEqual([])
    expect(files['_tex/body.tex']).toContain('\\section{Introduction}')
    expect(files['_tex/abstract.tex']).toContain('logical clocks')
    expect(files['_tex/references.bib']).toContain('lamport1978time')
    expect(bytes['_tex/figures/spacetime.pdf']).toEqual(fakePdf)
    expect(bytes['_tex/figures/wide.pdf']).toEqual(fakePdf)
  })

  it('要旨の数式・単一引用のページ番号・ネストした擬似コード見出し・本の章タイトル優先を正しく扱う', async () => {
    const qmd = `---
title: "YAML Title"
abstract: "Runs in $O(n)$ time with 100% accuracy."
---

# Chapter Heading {#sec-ch}

See [@lamport1978time, p. 3].

\`\`\`pseudocode
#| label: alg-nested

\\begin{algorithm}
\\caption{Lamport \\textbf{Clock}}
\\begin{algorithmic}
\\State $x \\gets 1$
\\end{algorithmic}
\\end{algorithm}
\`\`\`
`
    const quarto = `project:\n  type: book\nbook:\n  chapters:\n    - ch1.qmd\n`
    const { backend } = memoryBackend({ 'ch1.qmd': qmd })
    const project = await Project.open(backend, { name: 'b', path: '/tmp/b', files: ['ch1.qmd'], quarto })
    // 章の一覧がある本では見出しが優先される
    expect(project.title('ch1.qmd')).toBe('Chapter Heading')
    const bundle = buildTexBundle(project, project.editions[0], true)
    expect(bundle.abstract).toBe('Runs in $O(n)$ time with 100\\% accuracy.\n')
    expect(bundle.body).toContain('\\cite[p. 3]{lamport1978time}')
    expect(bundle.body).toContain('\\caption{Lamport \\textbf{Clock}}\\label{alg-nested}')
  })

  it('表セル内の引用を \\cite に変換し、複数図パネルやバックスラッシュを壊さない', async () => {
    const qmd = `# Results

| Method | Ref |
|--------|-----|
| Raft   | [@lamport1978time] |

: Comparison with [@lamport1978time]. {#tbl-comp}

::: {#fig-panels}
![Panel A](figures/a.svg){#fig-a}

![Panel B](figures/b.svg){#fig-b}
:::
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }).backend, { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const bundle = buildTexBundle(project, project.editions[0], false)
    expect(bundle.body).toContain('\\cite{lamport1978time}')
    expect(bundle.body).not.toContain('[@lamport1978time]')
    expect(bundle.figures).toHaveLength(2)
  })
})
