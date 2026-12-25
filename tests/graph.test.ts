import { describe, expect, it } from 'vitest'
import { consequences, premises, readLogic, refuse, topological, writeLogic, type Edge, type Ref } from '../src/logic/graph'

const r = (block: string, file = 'a.qmd'): Ref => ({ file, block })
const e = (from: string, to: string): Edge => ({ id: `${from}${to}`, from: r(from), to: r(to), note: '' })
const key = (b: string) => `a.qmd#${b}`

describe('論理のつながり', () => {
  const edges = [e('a', 'b'), e('b', 'c'), e('a', 'd'), e('d', 'c')]

  it('前提と帰結を末端まで表示', () => {
    expect([...consequences(edges, r('a'))].sort()).toEqual(['b', 'c', 'd'].map(key))
    expect([...premises(edges, r('c'))].sort()).toEqual(['a', 'b', 'd'].map(key))
    expect(premises(edges, r('a')).size).toBe(0)
  })
  it('循環、重複、自分自身は断る', () => {
    expect(refuse(edges, r('c'), r('a'))).toContain('循環')
    expect(refuse(edges, r('b'), r('a'))).toContain('循環')
    expect(refuse(edges, r('a'), r('b'))).toContain('すでに関連付けられて')
    expect(refuse(edges, r('a'), r('a'))).toContain('同じ段落')
    expect(refuse(edges, r('a'), r('c'))).toBeNull()
  })
  it('章が違えば、同じIDでも別の段落', () => {
    expect(refuse([e('a', 'b')], r('b', 'b.qmd'), r('a'))).toBeNull()
  })
  it('前提が必ず先に来るように並べ、残りは渡した順を保つ', () => {
    expect(topological(edges, ['c', 'd', 'b', 'a'].map(key))).toEqual(['a', 'd', 'b', 'c'].map(key))
    expect(topological([], ['z', 'x', 'y'].map(key))).toEqual(['z', 'x', 'y'].map(key))
  })
  it('読み書きで変わらず、知らない版は断る', () => {
    const logic = { version: 1 as const, edges }
    expect(readLogic(writeLogic(logic))).toEqual(logic)
    expect(readLogic(null).edges).toEqual([])
    expect(() => readLogic('{"version":9}')).toThrow('対応していないバージョン')
  })
  it('でたらめな順に足しても、循環はできない', () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const list: Edge[] = []
    for (let i = 0; i < 400; i++) {
      const [from, to] = [String(random(14)), String(random(14))]
      if (!refuse(list, r(from), r(to))) list.push(e(from, to))
    }
    const order = topological(list, Array.from({ length: 14 }, (_, i) => key(String(i))))
    for (const x of list) expect(order.indexOf(key(x.from.block))).toBeLessThan(order.indexOf(key(x.to.block)))
  })
})
