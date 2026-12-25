import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { captureBaseline, diffMarkupHtml, responseLetterMarkdown, splitReviewText, type RebuttalState } from '../src/review/rebuttal'
import type { Backend } from '../src/platform/backend'

function memoryBackend(files: Record<string, string>): Backend {
  const store = { ...files }
  return {
    kind: 'web',
    readText: async (p: string) => (p in store ? store[p] : null),
    readBytes: async (p: string) => new TextEncoder().encode(store[p] ?? ''),
    writeText: async (p: string, text: string) => {
      store[p] = text
      return true
    },
  } as unknown as Backend
}

describe('査読コメントと回答書・色付き差分 (#54)', () => {
  it('貼り付けた査読文を査読者ごと・項目ごとに分割する', () => {
    const raw = `Reviewer #1:
1. Please clarify the latency overhead in Section 3.
2. Add a comparison against Paxos.

Reviewer #2
- The abstract is too long.
- Figure 1 lacks axis labels.
`
    const items = splitReviewText(raw)
    expect(items).toEqual([
      { reviewer: 'Reviewer #1', body: 'Please clarify the latency overhead in Section 3.' },
      { reviewer: 'Reviewer #1', body: 'Add a comparison against Paxos.' },
      { reviewer: 'Reviewer #2', body: 'The abstract is too long.' },
      { reviewer: 'Reviewer #2', body: 'Figure 1 lacks axis labels.' },
    ])
    // コロンなしで同一行に本文が続く行は、見出しとして吸い込まない
    expect(splitReviewText('Reviewer 1 Please clarify Figure 2.')).toEqual([
      { reviewer: '', body: 'Reviewer 1 Please clarify Figure 2.' },
    ])
  })

  it('基準版との差分を含む回答書（Markdown）と色付き差分（HTML）を生成する', async () => {
    const initial = `# 評価\n\n遅延は 5ms であった。\n`
    const backend = memoryBackend({ 'paper.qmd': initial })
    const project = await Project.open(backend, { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const baseline = captureBaseline(project)

    // 段落を修正した状態をシミュレート
    const bid = project.chapter('paper.qmd').doc.child(1).attrs.bid as string
    const updated = `# 評価\n\n遅延は 1.2ms であった。\n`
    const backend2 = memoryBackend({ 'paper.qmd': updated })
    const project2 = await Project.open(backend2, { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const bid2 = project2.chapter('paper.qmd').doc.child(1).attrs.bid as string
    // テスト用に同じ bid キーへ基準版をマッピング
    const mappedBaseline = { ...baseline, [`paper.qmd#${bid2}`]: baseline[`paper.qmd#${bid}`] }

    const state: RebuttalState = {
      baseline: mappedBaseline,
      baselineAt: '2026-12-26T00:00:00Z',
      comments: [
        {
          id: 'c1',
          reviewer: 'Reviewer 1',
          body: '数値を最新の測定結果に更新してください。',
          reply: '実測値 1.2ms に更新しました。',
          target: { path: 'paper.qmd', block: bid2 },
          done: true,
        },
      ],
    }

    const md = responseLetterMarkdown(project2, state)
    expect(md).toContain('Reviewer 1')
    expect(md).toContain('数値を最新の測定結果に更新してください。')
    expect(md).toContain('実測値 1.2ms に更新しました。')
    expect(md).toContain('遅延は 5ms であった。')
    expect(md).toContain('遅延は 1.2ms であった。')

    const html = diffMarkupHtml(project2, state)
    expect(html).toContain('<del>')
    expect(html).toContain('<ins>')
    expect(html).toContain('5ms')
    expect(html).toContain('1.2ms')

    // 基準版にあった段落が削除された場合も <del> に含まれる
    const removedState: RebuttalState = {
      ...state,
      baseline: { ...state.baseline, 'paper.qmd#deleted-bid': 'この段落は査読後に削除された。' },
    }
    expect(diffMarkupHtml(project2, removedState)).toContain('<del>この段落は査読後に削除された。</del>')
  })
})
