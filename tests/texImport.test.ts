import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { importTexEdits, texToQmd } from '../src/review/texImport'
import { buildTexBundle } from '../src/texExport'
import type { Backend } from '../src/platform/backend'

function memoryBackend(files: Record<string, string>): Backend {
  return {
    kind: 'web',
    readText: async (p: string) => (p in files ? files[p] : null),
    readBytes: async (p: string) => new TextEncoder().encode(files[p] ?? ''),
    writeText: async () => true,
  } as unknown as Backend
}

describe('書き出した TeX の修正取り込み (#55)', () => {
  it('LaTeX のインライン記法（ネスト含む）を素直な QMD に戻せる', () => {
    expect(texToQmd('See \\textbf{bold}, \\emph{italic}, and \\cite{a,b}.')).toBe('See **bold**, *italic*, and [@a; @b].')
    expect(texToQmd('Nested \\textbf{very \\emph{important}} note.')).toBe('Nested **very *important*** note.')
    expect(texToQmd('Equation \\eqref{eq-1} with 50\\% overhead.')).toBe('Equation [@eq-1] with 50% overhead.')
  })

  it('書き出した body.tex への共著者の修正を提案とメモとして取り込む', async () => {
    const qmd = `# Introduction {#sec-intro}

Distributed systems rely on physical clocks to order events across nodes.

Consensus requires a majority of replicas to agree on each log entry.
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const exported = buildTexBundle(project, project.editions[0], false).body

    // 共著者が1つ目の段落を修正し、さらに末尾に全く新しい段落を追加したケース
    const returned =
      exported.replace('physical clocks to order events', 'logical clocks to order causal events') +
      '\nA completely new concluding paragraph added by a coauthor.\n'

    const res = importTexEdits(project, project.book, exported, returned)
    expect(res.findings.length).toBeGreaterThanOrEqual(1)
    expect(res.findings[0].path).toBe('paper.qmd')
    expect(res.findings[0].finding.suggestion).toContain('logical')
    expect(res.unmatched).toHaveLength(1)
    expect(res.unmatched[0].body).toContain('A completely new concluding paragraph')

    // 共著者が2つ目の段落を削除したケースも削除提案として検出する
    const withDeletion = exported.replace(/Consensus requires a majority of replicas to agree on each log entry\.\s*/m, '')
    const delRes = importTexEdits(project, project.book, exported, withDeletion)
    expect(delRes.findings.some((f) => f.finding.suggestion === '')).toBe(true)
  })
})
