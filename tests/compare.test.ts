import { describe, expect, it } from 'vitest'
import { compare, compareMeta, describe as sentence, weigh } from '../src/history/compare'
import { day, span, when } from '../src/history/when'
import { Project } from '../src/project'
import { serialize } from '../src/qmd/serialize'
import { memory } from './helpers'

const BOOK = '# 時間\n\n前書き．\n\n## 順序\n\n先行関係は推移的である．\n\n並行な出来事には順序がない．\n\n::: {#thm-a}\n定理の中身である．\n:::\n\n## 時計\n\n時計はずれる．\n'
const show = (before: string, after: string) => compare(before, after).map((c) => `${c.kind} ${c.section}${c.nth} ${c.before}→${c.after}`)

describe('段落ごとの違い', () => {
  it('変わらなければ空', () => expect(compare(BOOK, BOOK)).toEqual([]))
  it('長い章の、すべての段落に手が入っても、待たせない', () => {
    let seed = 7
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
    const W = '鐘 が 鳴る 庭 に 出た 栞 は 朝 の 光 を 見て 静かに 本 と 頁 も 雨 から 窓 へ 遠い 夜 図書館 階段 声 影 地図 鍵'.split(' ')
    const list = Array.from({ length: 600 }, () => `${Array.from({ length: 20 + rnd(70) }, () => W[rnd(W.length)]).join('')}。`)
    const before = `# 章\n\n${list.join('\n\n')}\n`
    // 途中に1段落足し、別の所で1段落消して、句読点を替える
    const next = [...list.slice(0, 200), '足した段落です。まったく新しい話をしています。', ...list.slice(200, 400), ...list.slice(401)]
    const start = performance.now()
    const got = compare(before, `# 章\n\n${next.join('\n\n').replaceAll('。', '．')}\n`)
    // 手元では 0.05 秒ほど。総当たりだと 3 秒かかる
    expect(performance.now() - start).toBeLessThan(1500)
    const kinds = Map.groupBy(got, (c) => c.kind)
    expect([kinds.get('changed')!.length, kinds.get('new')!.length, kinds.get('gone')!.length]).toEqual([599, 1, 1])
    expect(kinds.get('gone')![0].before).toBe(list[400])
    expect(kinds.get('changed')!.every((c) => c.before.replaceAll('。', '．') === c.after)).toBe(true)
  })
  it('直した、足した、消したを、節と番号つきで並べる', () => {
    const after = BOOK.replace('推移的である．', '推移的で，反射的でない．').replace('並行な出来事には順序がない．\n\n', '').replace('時計はずれる．\n', '時計はずれる．\n\nだから合わせる．\n')
    expect(show(BOOK, after)).toEqual([
      'changed 順序1 先行関係は推移的である．→先行関係は推移的で，反射的でない．',
      'gone 順序2 並行な出来事には順序がない．→',
      'new 時計2 →だから合わせる．',
    ])
    expect(weigh(compare(BOOK, after))).toEqual({ count: 3, chars: 5 - 14 + 8 })
  })
  it('動かしただけの段落は、動いたとだけ出す', () => {
    const after = BOOK.replace('前書き．\n\n', '').replace('時計はずれる．\n', '時計はずれる．\n\n前書き．\n')
    expect(show(BOOK, after)).toEqual(['moved 時計2 前書き．→前書き．'])
    expect(weigh(compare(BOOK, after)).chars).toBe(0)
  })
  it('囲みの中は段落で、囲みは始まりの行で比べる', () => {
    expect(show(BOOK, BOOK.replace('定理の中身である．', '定理の中身を直した．'))).toEqual(['changed 順序3 定理の中身である．→定理の中身を直した．'])
    expect(show(BOOK, BOOK.replace('{#thm-a}', '{#thm-a title="名"}'))).toEqual(['changed 順序2 ::: {#thm-a}→::: {#thm-a title="名"}'])
  })
  it('新規の原稿と、消えた原稿', () => {
    expect(compare('', BOOK).every((c) => c.kind === 'new')).toBe(true)
    expect(compare(BOOK, '').every((c) => c.kind === 'gone')).toBe(true)
  })
  it('300段落を書き換えても速い', () => {
    const text = (k: number) => Array.from({ length: 300 }, (_, i) => `段落${i}では，プロセスが送るメッセージの順序について述べる．その${i * k}番目．`).join('\n\n')
    const start = performance.now()
    expect(compare(text(1), text(2)).length).toBe(299)
    expect(performance.now() - start).toBeLessThan(1500)
  })
})

it('メモの増減を数える', () => {
  const meta = (notes: object[]) => JSON.stringify({ notes, evidence: [], findings: [], anchors: {} })
  expect(compareMeta(meta([{ id: 'a', body: '1' }, { id: 'b', body: '2' }]), meta([{ id: 'a', body: '直した' }, { id: 'c', body: '3' }]))).toMatchObject({ notes: 3, evidence: 0 })
  expect(compareMeta(null, meta([{ id: 'a' }]))).toMatchObject({ notes: 1 })
  expect(compareMeta('壊れている', null)).toMatchObject({ notes: 0 })
})

it('一言を、変わった所の名から作る', () => {
  const change = (section: string) => compare('', `## ${section}\n\n文．\n`)
  expect(sentence([{ title: '時間の理論', changes: change('順序') }], false)).toBe('時間の理論: 順序')
  expect(sentence([{ title: '時間の理論', changes: ['甲', '乙', '丙'].flatMap(change) }], true)).toBe('時間の理論: 甲、乙ほか1節')
  expect(sentence([{ title: '時間', changes: [] }, { title: '複製', changes: [] }], false)).toBe('時間、複製を編集')
  expect(sentence([], true)).toBe('メモを編集')
})

it('日付を短く言う', () => {
  const now = new Date(2026, 11, 24, 18)
  const at = (...a: [number, number, number, number, number]) => new Date(...a).toISOString()
  expect(when(at(2026, 11, 24, 9, 5), now)).toBe('今日 9:05')
  expect(when(at(2026, 11, 23, 22, 41), now)).toBe('昨日 22:41')
  expect(day(at(2025, 0, 2, 3, 4), now)).toBe('2025年1月2日')
  expect(span(at(2026, 11, 24, 14, 2), at(2026, 11, 24, 15, 20), now)).toBe('今日 14:02〜15:20')
  expect(span(at(2026, 11, 23, 14, 2), at(2026, 11, 24, 15, 20), now)).toBe('昨日 14:02〜今日 15:20')
})

describe('過去の原文から戻す', () => {
  const path = 'a.qmd'
  const openBook = async (text: string) => {
    const m = memory({ [path]: text })
    return Project.open(m.backend, m.info)
  }
  const block = (p: Project, text: string) => {
    let bid = ''
    p.chapter(path).doc.descendants((n) => void (!bid && n.type.name === 'paragraph' && n.textContent.includes(text) && (bid = n.attrs.bid)))
    return { file: path, block: bid }
  }
  it('段落のIDを引き継ぎ、原文のまま書き出せる', async () => {
    const p = await openBook(BOOK)
    const c = p.chapter(path)
    const ref = block(p, '先行関係')
    expect(p.trace(ref)).toMatchObject({ src: '先行関係は推移的である．', type: 'paragraph', label: null })
    // 記号の書き方がふつうと違う原文でも、そのまま戻る。
    const old = 'まるで違う文に、__強調__と\n改行がある．'
    const [node] = p.revive(path, old, [p.block(ref)!])
    expect(node.attrs.bid).toBe(ref.block)
    const now = p.block(ref)!
    let at = 0
    c.doc.forEach((n, pos) => void (n === now && (at = pos)))
    const doc = c.doc.replace(at, at + now.nodeSize, c.doc.slice(0, 0)).copy(c.doc.content.replaceChild(3, node))
    expect(serialize(doc, c.opened.source)).toBe(BOOK.replace('先行関係は推移的である．', old))
    // 取り消した後の文書も、元の原文のまま書き出せる。
    expect(serialize(c.doc, c.opened.source)).toBe(BOOK)
  })
  it('章を戻すと、過去の版と1文字も違わない', async () => {
    const now = BOOK.replace('前書き．\n\n', '').replace('時計はずれる．', '時計は必ずずれる．').replace('## 順序', '## 出来事の順序')
    const p = await openBook(now)
    const c = p.chapter(path)
    const kids = Array.from({ length: c.doc.childCount }, (_, i) => c.doc.child(i))
    const nodes = p.revive(path, BOOK, kids)
    const doc = c.doc.type.create(null, nodes)
    expect(serialize(doc, c.opened.source)).toBe(BOOK)
    expect(serialize(c.doc, c.opened.source)).toBe(now)
    const id = (d: typeof doc, text: string) => {
      let bid = ''
      d.descendants((n) => void (!bid && n.isTextblock && n.textContent.includes(text) && (bid = n.attrs.bid)))
      return bid
    }
    expect(id(doc, 'ずれる')).toBe(id(c.doc, 'ずれる'))
    expect(id(doc, '定理の中身')).toBe(id(c.doc, '定理の中身'))
  })
})
