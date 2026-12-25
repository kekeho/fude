import { describe, expect, it } from 'vitest'
import { numbers, UNLISTED } from '../src/book'
import { schema } from '../src/editor/schema'
import { openQmd } from '../src/qmd/open'
import { liftDrafts } from '../src/qmd/drafts'
import type { Note } from '../src/sidecar/types'
import { headings, isHit, nextUnwritten, progressOf, treeRows, type ChapterInfo, type Look } from '../src/ui/tree'
import { sections } from '../src/book'

const chapter = (path: string, qmd: string): ChapterInfo => {
  const opened = openQmd(schema, qmd)
  const { doc, drafts } = liftDrafts(opened.doc, opened.source)
  const notes = drafts.map((d, i): Note => ({ id: `${path}-${i}`, kind: d.kind, block: d.block, quote: null, body: d.body, created: '' }))
  let title = ''
  doc.forEach((n) => void (title ||= n.type.name === 'heading' ? n.textContent : ''))
  return { path, title, doc, notes }
}
const book = Object.fromEntries(
  [
    chapter('index.qmd', '# はじめに {.unnumbered}\n\n前書き．\n'),
    chapter('a.qmd', '# 時計\n\n::: plan\nねらい\n:::\n\n## 先行関係\n\n順序である．続き．\n\n## クロック\n\n::: memo\n論理クロックを書く\n:::\n\n::: todo\n図を足すか\n:::\n\n## まとめ\n\n### 復習\n\n問い．\n'),
    chapter('b.qmd', '# 複製\n\n## 手順\n\n## 障害\n\n::: memo\nクロックのずれに触れる\n:::\n'),
    chapter('c.qmd', '# 記号\n'),
    chapter('d.qmd', '# 下書き\n'),
  ].map((c) => [c.path, c]),
)
const parts = [
  { title: '', chapters: ['index.qmd'] },
  { title: '1周目', chapters: ['a.qmd', 'b.qmd'] },
  { title: '付録', chapters: ['c.qmd'] },
  { title: UNLISTED, chapters: ['d.qmd'] },
]
const number = numbers(parts, (p) => p === 'index.qmd')
const look: Look = { current: 'a.qmd', depth: 'auto', opened: {}, alone: false, only: null, query: '' }
const show = (change: Partial<Look> = {}) =>
  treeRows(parts, (p) => book[p], number, { ...look, ...change }).map((r) => {
    if (r.kind === 'part') return `[${r.title}]`
    if (r.kind === 'chapter') return `${r.number || '-'} ${r.title} ${r.written}/${r.total}${r.open ? ' 開' : ''}`
    if (r.kind === 'section') return `${'　'.repeat(r.indent + 1)}${r.item.progress} ${r.item.text}`
    return r.kind === 'line' ? `　　文 ${r.item.text}` : `　　メモ ${r.note.body}`
  })

describe('本全体の木', () => {
  it('いまの章だけを開き、書いていない節には覚え書きを出す', () => {
    expect(show()).toEqual([
      '- はじめに 0/0',
      '[1周目]',
      '1 時計 2/3 開',
      '　written 先行関係',
      '　　文 順序である．',
      '　planned クロック',
      '　　メモ 論理クロックを書く',
      '　　メモ 図を足すか',
      '　written まとめ',
      '　　written 復習',
      '　　文 問い．',
      '2 複製 0/2',
      '[付録]',
      'A 記号 0/0',
      `[${UNLISTED}]`,
    ])
  })
  it('目次にない原稿は畳んでおく。開いたとき、いま見ているとき、探しているときは出す', () => {
    const extra = '- 下書き 0/0'
    expect(show()).not.toContain(extra)
    expect(show({ opened: { [UNLISTED]: true } })).toContain(extra)
    expect(show({ query: '下書き' })).toContainEqual(expect.stringContaining('下書き'))
  })
  it('深さは全章に効き、手で開け閉めした章はそのまま', () => {
    expect(show({ depth: 'chapters' }).filter((r) => r.startsWith('　'))).toEqual([])
    expect(show({ depth: 'sections' }).filter((r) => r.startsWith('　'))).toHaveLength(6)
    expect(show({ depth: 'sections', opened: { 'a.qmd': false } }).filter((r) => r.startsWith('　'))).toEqual(['　blank 手順', '　planned 障害'])
    expect(show({ alone: true })[1]).toBe('1 時計 2/3 開')
  })
  it('当たった行と親だけを残す', () => {
    expect(show({ query: 'クロック' })).toEqual(['[1周目]', '1 時計 2/3 開', '　planned クロック', '　　メモ 論理クロックを書く', '2 複製 0/2 開', '　planned 障害', '　　メモ クロックのずれに触れる'])
    expect(show({ query: '記号' })).toEqual(['[付録]', 'A 記号 0/0'])
    expect(show({ query: 'ない言葉' })).toEqual([])
    const rows = treeRows(parts, (p) => book[p], number, { ...look, query: 'クロック' })
    expect(rows.filter((r) => isHit(r, 'クロック'))).toHaveLength(3)
  })
  it('まだの節、未決に絞る', () => {
    expect(show({ only: 'unwritten' })).toEqual(['[1周目]', '1 時計 2/3 開', '　planned クロック', '　　メモ 論理クロックを書く', '　　メモ 図を足すか', '2 複製 0/2 開', '　blank 手順', '　planned 障害', '　　メモ クロックのずれに触れる'])
    expect(show({ only: 'todo' })).toEqual(['[1周目]', '1 時計 2/3 開', '　planned クロック', '　　メモ 図を足すか'])
  })
  it('書けた節の数と、次のまだの節', () => {
    const chapters = parts.flatMap((p) => p.chapters).map((p) => book[p])
    expect(progressOf(chapters)).toEqual({ written: 2, total: 5, todo: 1 })
    const at = (path: string, text: string) => headings(sections(book[path].doc, [])).find((h) => h.item.text === text)!.item
    expect(nextUnwritten(chapters, 'a.qmd', 0)).toEqual({ path: 'a.qmd', block: at('a.qmd', 'クロック').bid })
    expect(nextUnwritten(chapters, 'a.qmd', at('a.qmd', 'クロック').pos)).toEqual({ path: 'b.qmd', block: at('b.qmd', '手順').bid })
    expect(nextUnwritten(chapters, 'b.qmd', at('b.qmd', '障害').pos)?.path).toBe('a.qmd')
  })
})
