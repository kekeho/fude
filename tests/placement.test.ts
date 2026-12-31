import { describe, expect, it } from 'vitest'
import { chapterGaps, computePlacementRange, isGapInRange } from '../src/canvas/placement'
import { canvasRef, type Edge, type Ref } from '../src/logic/graph'
import { open } from './helpers'

describe('論理上の配置範囲の計算', () => {
  const ch1 = open('---\ntitle: 第1章\n---\n\n# 第1章\n\n段落A。\n\n段落B。\n\n段落C。\n').doc
  const ch2 = open('# 第2章\n\n段落D。\n\n段落E。\n').doc
  const docs = new Map([
    ['ch1.qmd', ch1],
    ['ch2.qmd', ch2],
  ])
  const book = ['ch1.qmd', 'ch2.qmd']
  const docOf = (p: string) => docs.get(p)

  // ch1 の frontmatter を除いた最上位ブロック: 0=見出し, 1=段落A, 2=段落B, 3=段落C
  const r = (file: string, childIdx: number): Ref => ({ file, block: docs.get(file)!.child(childIdx).attrs.bid as string })
  const A = r('ch1.qmd', 2) // blockIdx 1
  const B = r('ch1.qmd', 3) // blockIdx 2
  const C = r('ch1.qmd', 4) // blockIdx 3
  const D = r('ch2.qmd', 1) // blockIdx 1
  const E = r('ch2.qmd', 2) // blockIdx 2
  const idea1 = canvasRef('idea-1')
  const idea2 = canvasRef('idea-2')

  const edge = (from: Ref, to: Ref): Edge => ({ id: `${from.block}-${to.block}`, from, to, note: '' })

  it('chapterGaps は frontmatter を除いた n+1 個のギャップを返す', () => {
    const gaps = chapterGaps(ch1)
    // frontmatter(0) を除くと 4 ブロック → 5 ギャップ
    expect(gaps).toHaveLength(5)
    expect(gaps[0].pos).toBe(ch1.child(0).nodeSize)
    expect(gaps[4].pos).toBe(ch1.content.size)
  })

  it('制約がない（論理関係なし、または未配置の着想とだけ繋がっている）場合は unconstrained', () => {
    expect(computePlacementRange(idea1, [], book, docOf, 'ch1.qmd')).toEqual({ kind: 'unconstrained' })
    const onlyUnplaced = computePlacementRange(idea1, [edge(idea1, idea2)], book, docOf, 'ch1.qmd')
    expect(onlyUnplaced).toEqual({ kind: 'unconstrained' })
    expect(isGapInRange(onlyUnplaced, 0)).toBe(true)
  })

  it('前提のみある場合、前提の後ろから本の末尾までが有効', () => {
    const range = computePlacementRange(idea1, [edge(A, idea1)], book, docOf, 'ch1.qmd')
    expect(range.kind).toBe('valid')
    if (range.kind !== 'valid') return
    expect(range.after?.ref).toEqual(A)
    expect(range.before).toBeNull()
    expect(range.validChapters).toEqual(['ch1.qmd', 'ch2.qmd'])
    // A は blockIdx=1 なので minGap=2, maxGap=4
    expect(range.localRange).toEqual({ minGap: 2, maxGap: 4 })
    expect(isGapInRange(range, 1)).toBe(false)
    expect(isGapInRange(range, 2)).toBe(true)
  })

  it('帰結のみある場合、本の先頭から帰結の前までが有効', () => {
    const range = computePlacementRange(idea1, [edge(idea1, B)], book, docOf, 'ch1.qmd')
    expect(range.kind).toBe('valid')
    if (range.kind !== 'valid') return
    expect(range.after).toBeNull()
    expect(range.before?.ref).toEqual(B)
    expect(range.validChapters).toEqual(['ch1.qmd'])
    // B は blockIdx=2 なので minGap=0, maxGap=2
    expect(range.localRange).toEqual({ minGap: 0, maxGap: 2 })
    expect(isGapInRange(range, 2)).toBe(true)
    expect(isGapInRange(range, 3)).toBe(false)
  })

  it('同じ章内で A → 着想 → C と挟まれた場合、A の後ろ〜C の前が有効', () => {
    const range = computePlacementRange(idea1, [edge(A, idea1), edge(idea1, C)], book, docOf, 'ch1.qmd')
    expect(range.kind).toBe('valid')
    if (range.kind !== 'valid') return
    // A(1) の後ろ=2、C(3) の前=3
    expect(range.localRange).toEqual({ minGap: 2, maxGap: 3 })
    expect(isGapInRange(range, 1)).toBe(false)
    expect(isGapInRange(range, 2)).toBe(true)
    expect(isGapInRange(range, 3)).toBe(true)
    expect(isGapInRange(range, 4)).toBe(false)
  })

  it('未配置の着想を経由する推移的な制約（A → idea1 → idea2 → C）も計算する', () => {
    const edges = [edge(A, idea1), edge(idea1, idea2), edge(idea2, C)]
    const range = computePlacementRange(idea1, edges, book, docOf, 'ch1.qmd')
    expect(range.kind).toBe('valid')
    if (range.kind !== 'valid') return
    expect(range.after?.ref).toEqual(A)
    expect(range.before?.ref).toEqual(C)
    expect(range.localRange).toEqual({ minGap: 2, maxGap: 3 })
  })

  it('章をまたぐ制約（ch1 の B → 着想 → ch2 の E）と、範囲外の章での localRange = null', () => {
    const edges = [edge(B, idea1), edge(idea1, E)]
    const inCh1 = computePlacementRange(idea1, edges, book, docOf, 'ch1.qmd')
    expect(inCh1.kind).toBe('valid')
    if (inCh1.kind !== 'valid') return
    expect(inCh1.validChapters).toEqual(['ch1.qmd', 'ch2.qmd'])
    expect(inCh1.localRange).toEqual({ minGap: 3, maxGap: 4 })

    const inCh2 = computePlacementRange(idea1, edges, book, docOf, 'ch2.qmd')
    expect(inCh2.kind).toBe('valid')
    if (inCh2.kind !== 'valid') return
    expect(inCh2.localRange).toEqual({ minGap: 0, maxGap: 2 })

    // ch2 の D → 着想 → ch2 の E を ch1 から見ると localRange は null
    const onlyCh2 = computePlacementRange(idea1, [edge(D, idea1), edge(idea1, E)], book, docOf, 'ch1.qmd')
    expect(onlyCh2.kind).toBe('valid')
    if (onlyCh2.kind !== 'valid') return
    expect(onlyCh2.validChapters).toEqual(['ch2.qmd'])
    expect(onlyCh2.localRange).toBeNull()
    expect(isGapInRange(onlyCh2, 0)).toBe(false)
  })

  it('前提と帰結の順序が原稿上で逆転している（C → 着想 → A）場合は inverted を返す', () => {
    const range = computePlacementRange(idea1, [edge(C, idea1), edge(idea1, A)], book, docOf, 'ch1.qmd')
    expect(range.kind).toBe('inverted')
    if (range.kind !== 'inverted') return
    expect(range.after.ref).toEqual(C)
    expect(range.before.ref).toEqual(A)
    // 逆転時でもどこにでも置ける
    expect(isGapInRange(range, 0)).toBe(true)
  })
})
