import { describe, expect, test } from 'vitest'
import { eachBlock } from '../src/editor/ids'
import { flatten, quoteIn, rangeIn } from '../src/editor/flatten'
import { schema } from '../src/editor/schema'
import { openQmd } from '../src/qmd/open'
import { parse } from '../src/qmd/parse'
import { findQuote, labelOf, plain, quoteAt, reattach, similarity } from '../src/sidecar/match'
import { emptySidecar, readSidecar, writeSidecar, type Anchor } from '../src/sidecar/types'
import { sample } from './helpers'

const anchorsOf = (text: string) => {
  const { doc } = parse(text)
  const list: { id: string; a: Anchor }[] = []
  eachBlock(doc, (n) => list.push({ id: `id${list.length}`, a: { type: n.type, text: plain(n), label: labelOf(n), at: 0 } }))
  list.forEach((x, i) => (x.a.at = i / Math.max(1, list.length - 1)))
  return Object.fromEntries(list.map((x) => [x.id, x.a]))
}
const after = (text: string, anchors: Record<string, Anchor>) => {
  const { doc } = parse(text)
  const lost = reattach(doc, anchors)
  const found: Record<string, string> = {}
  eachBlock(doc, (n) => n.attrs!.bid && (found[n.attrs!.bid as string] = plain(n)))
  return { lost, found }
}

describe('段落IDの張り直し', () => {
  const text = sample('chapters/time.qmd')
  const anchors = anchorsOf(text)
  const idOf = (part: string) => Object.entries(anchors).find(([, a]) => a.type === 'paragraph' && a.text.includes(part))![0]

  test('変わっていなければ、全部元どおり', () => {
    const { lost, found } = after(text, anchors)
    expect(lost).toEqual([])
    for (const [id, a] of Object.entries(anchors)) expect(found[id]).toBe(a.text)
  })

  test('段落を書き直しても、前に段落が増えても、見失わない', () => {
    const id = idOf('水晶発振器')
    const changed = text
      .replace('水晶発振器の周波数は，温度や個体差で変わる．', '時計のもとになる水晶発振器の周波数は，温度や個体差によって変わってしまう．')
      .replace('## 時計はずれる', '新しい段落．\n\nもう1つの段落．\n\n## 時計はずれる')
    const { found, lost } = after(changed, { [id]: anchors[id] })
    expect(lost).toEqual([])
    expect(found[id]).toContain('水晶発振器の周波数は，温度や個体差によって')
  })

  test('節ごと動かしても見失わない', () => {
    const id = idOf('NTPは時計を')
    const [head, rest] = text.split('NTPは時計を')
    const [para, ...tail] = rest.split('\n\n')
    const moved = `${head}${tail.join('\n\n')}\nNTPは時計を${para}\n`
    expect(after(moved, { [id]: anchors[id] }).found[id]).toContain('NTPは時計を')
  })

  test('同じ文の見出しがいくつもあっても、入れ替わらない', () => {
    const twins = '# 章\n\n## 証明\n\n甲．\n\n## 証明\n\n乙．\n\n## 証明\n'
    const all = anchorsOf(twins)
    const heads = Object.keys(all).filter((id) => all[id].text === '証明')
    const order = (t: string, kept: string[]) => {
      const { doc } = parse(t)
      expect(reattach(doc, Object.fromEntries(kept.map((id) => [id, all[id]])))).toEqual([])
      return doc.content!.filter((n) => plain(n) === '証明').map((n) => n.attrs!.bid ?? null)
    }
    expect(order(twins, heads.toReversed())).toEqual(heads)
    // 前に段落が増えて位置がずれても、数が合えば並び順で決まる。
    expect(order(twins.replace('甲．', '甲．\n\n丙．\n\n丁．\n\n戊．\n\n己．'), heads.toReversed())).toEqual(heads)
    expect(order(twins, [heads[2], heads[1]])).toEqual([null, heads[1], heads[2]])
  })

  test('段落を2つに割ったら、多く残ったほうに付く', () => {
    const id = idOf('NTPは時計を')
    const split = text.replace('往復の遅延が対称だと', '\n\n往復の遅延が対称だと')
    expect(after(split, { [id]: anchors[id] }).lost).toEqual([])
  })

  test('ラベルのある囲みは、中身が総入れ替えでもラベルで見つかる', () => {
    const [id] = Object.entries(anchors).find(([, a]) => a.label === 'def-hb')!
    const changed = text.replace(/::: \{#def-hb\}[\s\S]*?\n:::\n/, '::: {#def-hb}\nまったく別の内容．\n:::\n')
    expect(after(changed, { [id]: anchors[id] }).found[id]).toBe('まったく別の内容．')
  })

  test('消えた段落は、似ていない段落に付けずに「見つからない」と返す', () => {
    const id = idOf('NTPは時計を')
    const removed = text.replace(/NTPは時計を.*\n/, '')
    expect(after(removed, { [id]: anchors[id] }).lost).toEqual([id])
  })

  test('同じ文の段落が2つあれば、近いほうに付く', () => {
    const twice = '同じ文．\n\n間．\n\n間2．\n\n同じ文．\n'
    const a = anchorsOf(twice)
    const { found, lost } = after(`頭．\n\n${twice}`, { id3: a.id3 })
    expect(lost).toEqual([])
    const { doc } = parse(`頭．\n\n${twice}`)
    reattach(doc, { id3: a.id3 })
    expect(doc.content!.findIndex((n) => n.attrs!.bid === 'id3')).toBe(4)
    expect(found.id3).toBe('同じ文．')
  })
})

describe('引用の場所', () => {
  const text = '時計は進む。時計は遅れる。だから時計は合わせ直す。'
  test('同じ語が何度も出るときは、文脈で選ぶ', () => {
    const q = quoteAt(text, 16, 18)
    expect(q.exact).toBe('時計')
    expect(findQuote(`前置き。${text}`, q)).toEqual({ from: 20, to: 22 })
  })
  test('引用の中が少し変わっても、前後の文脈で見つける', () => {
    const q = quoteAt('この章では時刻のかわりに因果で順序を考えることにする。', 5, 15)
    const now = 'この章では時刻ではなく因果で順序を考えることにする。'
    const hit = findQuote(now, q)
    expect(hit && now.slice(hit.from, hit.to)).toBe('時刻ではなく因果で')
  })
  test('なくなっていれば null', () => {
    expect(findQuote('まったく別の文。', quoteAt(text, 0, 5))).toBeNull()
  })
  test('似かた', () => {
    expect(similarity('同じ', '同じ')).toBe(1)
    expect(similarity('', '何か')).toBe(0)
    expect(similarity('合意とは値を選ぶこと', '時計はずれる')).toBeLessThan(0.2)
  })
})

test('文書の位置と文字の対応（数式は1つのまとまり）', () => {
  const { doc } = openQmd(schema, 'あ$x^2$い[@a]う\n')
  const flat = flatten(doc.child(0), 0)
  expect(flat.text).toBe('あ$x^2$い[@a]う')
  expect(rangeIn(flat, 1, 6)).toEqual({ from: 2, to: 3 })
  expect(quoteIn(flat, 2, 4)).toMatchObject({ exact: '$x^2$い', prefix: 'あ' })
})

test('メタデータの読み書き', () => {
  expect(readSidecar(null)).toEqual(emptySidecar())
  const s = { ...emptySidecar(), anchors: { b: { type: 'paragraph', text: 'x', label: null, at: 0 }, a: { type: 'paragraph', text: 'y', label: null, at: 1 } } }
  expect(readSidecar(writeSidecar(s))).toEqual(s)
  expect(Object.keys(JSON.parse(writeSidecar(s)).anchors)).toEqual(['a', 'b'])
  expect(() => readSidecar('{"version":2}')).toThrow()
})
