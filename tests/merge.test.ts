import { describe, expect, it } from 'vitest'
import { CANVAS_FILE, emptyCanvas, readCanvas, writeCanvas, type CanvasData, type IdeaCard, type ParagraphCard } from '../src/canvas/model'
import type { Logic } from '../src/logic/graph'
import { mergeCanvas, mergeLogic, mergeMeta, mergeSidecar, reconcileLogicWithCanvas } from '../src/sidecar/merge'
import { emptySidecar, type Note, type Sidecar } from '../src/sidecar/types'

const note = (id: string, body: string): Note => ({ id, block: `b-${id}`, quote: null, body, created: '2026-12-24T00:00:00Z' })
const with_ = (...notes: Note[]): Sidecar => ({ ...emptySidecar(), notes })
const bodies = (s: Sidecar) => s.notes.map((n) => n.body)

describe('2つの端末のメタデータを合わせる', () => {
  it('分かれる前が分からなければ、どちらのメモも残す', () => {
    expect(bodies(mergeSidecar(with_(note('a', '共通'), note('b', 'Mac')), with_(note('a', '共通'), note('c', 'iPad'))))).toEqual(['共通', 'Mac', 'iPad'])
  })

  it('片方で消したものは消し、片方で直したものは直す', () => {
    const base = with_(note('a', '削除'), note('b', '編集'), note('c', '両方で直す'))
    const mine = with_(note('b', '編集'), note('c', 'こちら'), note('d', '追加|変更'))
    const theirs = with_(note('a', '削除'), note('b', '直した'), note('c', 'あちら'))
    // 両方で違うように直したものは、2つとも残す。
    expect(bodies(mergeSidecar(mine, theirs, base))).toEqual(['直した', 'あちら', 'こちら', '追加|変更'])
    // 向こうで消したが、こちらでは直していたものは残す。
    expect(bodies(mergeSidecar(with_(note('a', '直した')), with_(), with_(note('a', '前'))))).toEqual(['直した'])
  })

  it('段落の手がかりは、両方の分を持つ', () => {
    const anchor = (text: string) => ({ type: 'paragraph', text, label: null, at: 0 })
    const merged = mergeSidecar({ ...emptySidecar(), anchors: { x: anchor('こちら') } }, { ...emptySidecar(), anchors: { x: anchor('あちら'), y: anchor('あちらだけ') } })
    expect(merged.anchors).toEqual({ x: anchor('こちら'), y: anchor('あちらだけ') })
  })

  it('書き足しただけなら長いほう、片方で解決したなら解決済みにする', () => {
    const got = mergeSidecar(with_(note('a', '出典は'), { ...note('b', '確認'), done: '2026-12-25' }), with_(note('a', '出典は？ 図書館で見る'), note('b', '確認')))
    expect(got.notes.map((n) => [n.body, !!n.done])).toEqual([['出典は？ 図書館で見る', false], ['確認', true]])
  })

  it('つながりの説明が食い違ったら、並べて残す', () => {
    const edge = (text: string): Logic => ({ version: 1, edges: [{ id: 'e', from: { file: 'a', block: '1' }, to: { file: 'a', block: '2' }, note: text }] })
    expect(mergeLogic(edge('理由'), edge('仮定')).edges.map((e) => e.note)).toEqual(['仮定\n理由'])
  })

  it('どんな順で書いても、最後に書いた言葉はどちらの端末のものも残り、どちらで合わせても同じになる', () => {
    let seed = 41
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
    let serial = 0
    const write = (s: Sidecar, who: string): Sidecar => {
      const notes = s.notes.map((n) => ({ ...n }))
      for (let k = rnd(4); k > 0; k--) {
        const at = rnd(notes.length + 1)
        const how = rnd(4)
        if (at === notes.length || how === 0) notes.push(note(`n${++serial}`, `${who}${serial}`))
        else if (how === 1) notes.splice(at, 1)
        else if (how === 2) notes[at].body = `${who}${++serial}`
        else notes[at].body += `＋${++serial}`
      }
      return { ...s, notes }
    }
    const key = (s: Sidecar) => s.notes.map((n) => `${n.id}:${n.body}`).sort()
    for (let round = 0; round < 400; round++) {
      let base = with_(note('x', '初め'), note('y', '次'), note('z', '最後'))
      for (let turn = 0; turn < 4; turn++) {
        const [mac, pad] = [write(base, 'Mac'), write(base, 'iPad')]
        for (const from of [base, null]) {
          const merged = mergeSidecar(mac, pad, from)
          const all = bodies(merged).join('\n')
          for (const [side, other] of [[mac, pad], [pad, mac]])
            for (const n of side.notes) {
              // 手を入れていないものは、もう片方の編集や削除に従ってよい。
              const old = base.notes.find((b) => b.id === n.id)
              if (from && old?.body === n.body) continue
              expect(all, JSON.stringify([key(base), key(side), key(other), key(merged)])).toContain(n.body)
            }
          expect(key(mergeSidecar(pad, mac, from))).toEqual(key(merged))
          expect(new Set(merged.notes.map((n) => n.id)).size).toBe(merged.notes.length)
          // もう一度届いても、増えない
          expect(key(mergeSidecar(merged, pad))).toEqual(key(mergeSidecar(mergeSidecar(merged, pad), pad)))
        }
        base = mergeSidecar(mac, pad, base)
      }
    }
  })

  it('合わせると循環するつながりは足さない', () => {
    const r = (block: string) => ({ file: 'a.qmd', block })
    const logic = (...pairs: [string, string][]): Logic => ({ version: 1, edges: pairs.map(([a, b]) => ({ id: a + b, from: r(a), to: r(b), note: '' })) })
    expect(mergeLogic(logic(['1', '2']), logic(['2', '3'], ['2', '1'])).edges.map((e) => e.id)).toEqual(['12', '23'])
  })
})

describe('思考のキャンバスのマージ', () => {
  const idea = (id: string, text: string, x = 0, y = 0): IdeaCard => ({
    id,
    kind: 'idea',
    x,
    y,
    text,
    created: '2026-12-26T00:00:00Z',
  })
  const para = (id: string, block: string, x = 0, y = 0): ParagraphCard => ({
    id,
    kind: 'paragraph',
    x,
    y,
    ref: { file: 'ch1.qmd', block },
  })
  const canvas = (patch: Partial<CanvasData>): CanvasData => ({ ...emptyCanvas(), ...patch })

  it('両端末で異なる着想に書き換えたときは両方残し、どちらで合わせても同じ結果になる（可換・冪等）', () => {
    const base = canvas({ cards: [idea('a', '元の文', 10, 20)] })
    const mac = canvas({ cards: [idea('a', 'Mac の案', 10, 20), idea('m', 'Mac 追加', 100, 20)] })
    const pad = canvas({ cards: [idea('a', 'iPad の案', 10, 20), idea('p', 'iPad 追加', 200, 20)] })

    const m1 = mergeCanvas(mac, pad, base)
    const m2 = mergeCanvas(pad, mac, base)
    expect(m1).toEqual(m2)
    const texts = m1.cards.map((c) => (c.kind === 'idea' ? c.text : '')).sort()
    expect(texts).toEqual(['Mac の案', 'Mac 追加', 'iPad の案', 'iPad 追加'])
    // 冪等
    expect(mergeCanvas(m1, pad)).toEqual(mergeCanvas(mergeCanvas(m1, pad), pad))
  })

  it('片方で着想→段落に変換し、もう片方で着想を編集していた場合は段落カードを採用し相手の文を origin.history に残す', () => {
    const base = canvas({ cards: [idea('a', '初稿')] })
    const converted: ParagraphCard = {
      id: 'a',
      kind: 'paragraph',
      x: 0,
      y: 0,
      ref: { file: 'ch1.qmd', block: 'b1' },
      origin: { text: '初稿', convertedAt: '2026-12-26T01:00:00Z' },
    }
    const mac = canvas({ cards: [converted] })
    const pad = canvas({ cards: [idea('a', 'iPad での推敲案')] })

    const merged = mergeCanvas(mac, pad, base)
    expect(merged.cards).toHaveLength(1)
    const p = merged.cards[0] as ParagraphCard
    expect(p.kind).toBe('paragraph')
    expect(p.origin?.history?.map((h) => h.text)).toContain('iPad での推敲案')
    expect(mergeCanvas(pad, mac, base)).toEqual(merged)
  })

  it('同じ段落を指すカードが両端末で別IDで追加されたら1つに統合し、ゆるい矢印の端点も付け替える', () => {
    const mac = canvas({
      cards: [para('p-a', 'b1', 0, 0), idea('i1', '着想')],
      edges: [{ id: 'le1', from: 'p-a', to: 'i1', label: 'Mac' }],
    })
    const pad = canvas({
      cards: [para('p-b', 'b1', 50, 50), idea('i2', '別着想')],
      edges: [{ id: 'le2', from: 'p-b', to: 'i2', label: 'iPad' }],
    })

    const merged = mergeCanvas(mac, pad)
    const paraCards = merged.cards.filter((c) => c.kind === 'paragraph')
    expect(paraCards).toHaveLength(1)
    expect(paraCards[0].id).toBe('p-a')
    expect(merged.edges.find((e) => e.id === 'le2')?.from).toBe('p-a')
  })

  it('グループとゆるい矢印のマージ、および mergeMeta による .fude/canvas.json の自動マージ', () => {
    const base = canvas({
      cards: [idea('a', 'A'), idea('b', 'B')],
      edges: [{ id: 'le', from: 'a', to: 'b', label: '' }],
      groups: [{ id: 'g1', title: '導入', x: 0, y: 0, w: 300, h: 200 }],
    })
    const ours = canvas({
      cards: [idea('a', 'A'), idea('b', 'B')],
      edges: [{ id: 'le', from: 'a', to: 'b', label: '理由1' }],
      groups: [{ id: 'g1', title: '導入（改）', x: 0, y: 0, w: 320, h: 200 }],
    })
    const theirs = canvas({
      cards: [idea('a', 'A'), idea('b', 'B'), idea('c', 'C')],
      edges: [{ id: 'le', from: 'a', to: 'b', label: '理由2' }],
      groups: [{ id: 'g1', title: '導入', x: 0, y: 0, w: 300, h: 200 }],
    })

    const out = mergeMeta({ path: CANVAS_FILE, ours: writeCanvas(ours), theirs: writeCanvas(theirs), base: writeCanvas(base) })
    expect(out).toBeDefined()
    const parsed = readCanvas(out!)
    expect(parsed.cards.map((c) => c.id).sort()).toEqual(['a', 'b', 'c'])
    expect(parsed.edges[0].label).toBe('理由1\n理由2')
    expect(parsed.groups[0].title).toBe('導入（改）')
  })

  it('資料・メモ・図カードも同一対象なら1つに統合し、ゆるい矢印の端点を付け替える', () => {
    const mac = canvas({
      cards: [
        { id: 's-a', kind: 'source', x: 0, y: 0, source: 'sources/paper.pdf', evidenceId: 'ev1' },
        { id: 'n-a', kind: 'note', x: 100, y: 0, file: 'ch1.qmd', noteId: 'note1' },
        { id: 'f-a', kind: 'figure', x: 200, y: 0, ref: { file: 'ch1.qmd', block: 'fig1' }, src: 'figures/a.png', caption: '図A' },
        idea('i1', 'A'),
      ],
      edges: [{ id: 'le1', from: 's-a', to: 'i1', label: 'Mac' }],
    })
    const pad = canvas({
      cards: [
        { id: 's-b', kind: 'source', x: 20, y: 20, h: 180, source: 'sources/paper.pdf', evidenceId: 'ev1' },
        { id: 'n-b', kind: 'note', x: 120, y: 20, file: 'ch1.qmd', noteId: 'note1' },
        { id: 'f-b', kind: 'figure', x: 220, y: 20, ref: { file: 'ch1.qmd', block: 'fig1' }, src: 'figures/a.png', caption: '図A' },
        idea('i2', 'B'),
      ],
      edges: [
        { id: 'le2', from: 's-b', to: 'i2', label: 'PadS' },
        { id: 'le3', from: 'n-b', to: 'i2', label: 'PadN' },
        { id: 'le4', from: 'f-b', to: 'i2', label: 'PadF' },
      ],
    })

    const merged = mergeCanvas(mac, pad)
    expect(merged.cards.filter((c) => c.kind === 'source')).toHaveLength(1)
    expect(merged.cards.filter((c) => c.kind === 'note')).toHaveLength(1)
    expect(merged.cards.filter((c) => c.kind === 'figure')).toHaveLength(1)
    expect(merged.cards.find((c) => c.id === 's-a')?.h).toBe(180)
    expect(merged.edges.find((e) => e.id === 'le2')?.from).toBe('s-a')
    expect(merged.edges.find((e) => e.id === 'le3')?.from).toBe('n-a')
    expect(merged.edges.find((e) => e.id === 'le4')?.from).toBe('f-a')
  })

  it('idea の履歴と h は、包含関係マージや origin なしの段落変換マージでも失われない', () => {
    const base = canvas({ cards: [idea('a', '初稿')] })
    const mac = canvas({
      cards: [{ ...idea('a', '初稿をさらに詳しく書き足した'), h: 240, history: [{ text: '初稿', at: '2026-12-26T00:01:00Z' }] }],
    })
    const pad = canvas({
      cards: [{ ...idea('a', '初稿'), history: [{ text: '別の前稿', at: '2026-12-26T00:02:00Z' }] }],
    })
    const mergedIdeas = mergeCanvas(mac, pad, base)
    const card = mergedIdeas.cards[0] as IdeaCard
    expect(card.h).toBe(240)
    expect(card.history?.map((h) => h.text)).toEqual(['初稿', '別の前稿'])

    const noOriginPara: ParagraphCard = { id: 'a', kind: 'paragraph', x: 0, y: 0, ref: { file: 'ch1.qmd', block: 'b1' } }
    const mergedConv = mergeCanvas(canvas({ cards: [noOriginPara] }), mac, base)
    const p = mergedConv.cards[0] as ParagraphCard
    expect(p.h).toBe(240)
    expect(p.origin?.text).toBe('初稿をさらに詳しく書き足した')
    expect(p.origin?.history?.map((h) => h.text)).toEqual(['初稿'])
  })

  it('両方 ParagraphCard の origin 統合・重複 LooseEdge のラベル結合・archivedOrigins マージ・reconcileLogicWithCanvas', () => {
    const p1: ParagraphCard = {
      id: 'p1',
      kind: 'paragraph',
      x: 0,
      y: 0,
      ref: { file: 'ch1.qmd', block: 'b1' },
      origin: { text: '元の案A', convertedAt: '2026-12-26T01:00:00Z', history: [{ text: '古案1', at: '2026-12-26T00:10:00Z' }] },
    }
    const p2: ParagraphCard = {
      id: 'p1',
      kind: 'paragraph',
      x: 10,
      y: 10,
      ref: { file: 'ch1.qmd', block: 'b1' },
      origin: { text: '元の案B', convertedAt: '2026-12-26T02:00:00Z', history: [{ text: '古案2', at: '2026-12-26T00:20:00Z' }] },
    }
    const mac = canvas({
      cards: [p1, idea('i1', 'カード')],
      edges: [{ id: 'le1', from: 'p1', to: 'i1', label: '視点A' }],
      archivedOrigins: { 'ch1.qmd#old': { text: '退避A', convertedAt: '2026-12-26T01:00:00Z' } },
    })
    const pad = canvas({
      cards: [p2, idea('i1', 'カード')],
      edges: [{ id: 'le2', from: 'p1', to: 'i1', label: '視点B' }],
      archivedOrigins: { 'ch1.qmd#old': { text: '退避B', convertedAt: '2026-12-26T02:00:00Z' } },
    })
    const merged = mergeCanvas(mac, pad)
    const mp = merged.cards.find((c) => c.id === 'p1') as ParagraphCard
    expect(mp.origin?.text).toBe('元の案A')
    expect(mp.origin?.history?.map((h) => h.text)).toEqual(['古案1', '古案2', '元の案B'])
    expect(merged.edges).toHaveLength(1)
    expect(merged.edges[0].label).toBe('視点A\n視点B')
    expect(merged.archivedOrigins?.['ch1.qmd#old']?.text).toBe('退避A')
    expect(merged.archivedOrigins?.['ch1.qmd#old']?.history?.map((h) => h.text)).toEqual(['退避B'])

    // 片方で着想→段落変換、もう片方でその着想カードに論理の矢印を追加したケースを reconcileLogicWithCanvas で再接続
    const logic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: { file: CANVAS_FILE, block: 'p1' }, to: { file: 'ch1.qmd', block: 'b2' }, note: '前提' }],
    }
    const reconciled = reconcileLogicWithCanvas(logic, merged)
    expect(reconciled.edges[0].from).toEqual({ file: 'ch1.qmd', block: 'b1' })
    expect(reconciled.edges[0].to).toEqual({ file: 'ch1.qmd', block: 'b2' })
  })
})
