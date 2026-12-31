import type { Node } from '@tiptap/pm/model'
import { consequences, premises, refKey, type Edge, type Ref } from '../logic/graph'

/** 本全体の中での、1つのブロックの位置。 */
export interface BlockSlot {
  ref: Ref
  chapterIdx: number
  /** frontmatter を除いた、章内の最上位ブロック番号（0 始まり）。 */
  blockIdx: number
}

/** 開いている章の中での、有効な挿入ギャップの範囲（両端含む、0..blockCount）。 */
export interface LocalRange {
  minGap: number
  maxGap: number
}

export type PlacementRange =
  | { kind: 'unconstrained' }
  | {
      kind: 'valid'
      after: BlockSlot | null
      before: BlockSlot | null
      validChapters: string[]
      localRange: LocalRange | null
    }
  | {
      kind: 'inverted'
      after: BlockSlot
      before: BlockSlot
    }

/** 章内の、frontmatter を除いた挿入ギャップ位置一覧（0..blockCount の n+1 個）。 */
export interface ChapterGap {
  index: number
  /** ProseMirror の挿入位置（pos）。 */
  pos: number
  /** このギャップの直前のブロック ID（先頭なら null）。 */
  beforeBid: string | null
  /** このギャップの直後のブロック ID（末尾なら null）。 */
  afterBid: string | null
}

/** 章の文書から、frontmatter を除いた最上位ブロックと挿入ギャップ一覧を作る。 */
export function chapterGaps(doc: Node): ChapterGap[] {
  const top: { pos: number; end: number; bid: string | null }[] = []
  let start = 0
  doc.forEach((child, offset) => {
    if (child.type.name === 'frontmatter') {
      start = offset + child.nodeSize
      return
    }
    top.push({ pos: offset, end: offset + child.nodeSize, bid: (child.attrs.bid as string | null) ?? null })
  })
  if (!top.length) return [{ index: 0, pos: start, beforeBid: null, afterBid: null }]
  const gaps: ChapterGap[] = []
  for (let i = 0; i <= top.length; i++) {
    gaps.push({
      index: i,
      pos: i < top.length ? top[i].pos : doc.content.size,
      beforeBid: i > 0 ? top[i - 1].bid : null,
      afterBid: i < top.length ? top[i].bid : null,
    })
  }
  return gaps
}

const compareSlot = (a: BlockSlot, b: BlockSlot) => a.chapterIdx - b.chapterIdx || a.blockIdx - b.blockIdx

/**
 * 論理関係（前提 → 帰結）から、指定した Ref を原稿のどこに置けるか計算する。
 * `book` は章の並び順、`docOf` は各章の ProseMirror 文書、`currentFile` はいま開いている章。
 */
export function computePlacementRange(
  ref: Ref,
  edges: Edge[],
  book: readonly string[],
  docOf: (path: string) => Node | undefined,
  currentFile?: string,
): PlacementRange {
  const pKeys = premises(edges, ref)
  const cKeys = consequences(edges, ref)
  if (!pKeys.size && !cKeys.size) return { kind: 'unconstrained' }

  const slots = new Map<string, BlockSlot>()
  const counts: number[] = []
  book.forEach((file, chapterIdx) => {
    const doc = docOf(file)
    if (!doc) {
      counts.push(0)
      return
    }
    let blockIdx = 0
    doc.forEach((child) => {
      if (child.type.name === 'frontmatter') return
      const curIdx = blockIdx++
      const register = (bid: unknown) => {
        if (typeof bid === 'string' && bid) {
          const r: Ref = { file, block: bid }
          slots.set(refKey(r), { ref: r, chapterIdx, blockIdx: curIdx })
        }
      }
      register(child.attrs.bid)
      // 囲み（div）の中の段落に紐づいている場合も、その囲みの位置に写像する。
      if (child.type.name === 'div') child.descendants((n) => void register(n.attrs.bid))
    })
    counts.push(blockIdx)
  })

  let after: BlockSlot | null = null
  for (const k of pKeys) {
    const s = slots.get(k)
    if (s && (!after || compareSlot(s, after) > 0)) after = s
  }
  let before: BlockSlot | null = null
  for (const k of cKeys) {
    const s = slots.get(k)
    if (s && (!before || compareSlot(s, before) < 0)) before = s
  }

  if (!after && !before) return { kind: 'unconstrained' }
  if (after && before && compareSlot(after, before) >= 0) return { kind: 'inverted', after, before }

  const minC = after ? after.chapterIdx : 0
  const maxC = before ? before.chapterIdx : Math.max(0, book.length - 1)
  const validChapters = book.slice(minC, maxC + 1)

  let localRange: LocalRange | null = null
  if (currentFile !== undefined) {
    const curIdx = book.indexOf(currentFile)
    if (curIdx >= minC && curIdx <= maxC) {
      const minGap = after && after.chapterIdx === curIdx ? after.blockIdx + 1 : 0
      const maxGap = before && before.chapterIdx === curIdx ? before.blockIdx : counts[curIdx] ?? 0
      if (minGap <= maxGap) localRange = { minGap, maxGap }
    }
  }

  return { kind: 'valid', after, before, validChapters, localRange }
}

/** 指定したギャップ番号が、現在の章の有効範囲内にあるか。制約なし・逆転時は true（どこにでも置ける）。 */
export function isGapInRange(range: PlacementRange, gapIndex: number): boolean {
  if (range.kind !== 'valid') return true
  if (!range.localRange) return false
  return gapIndex >= range.localRange.minGap && gapIndex <= range.localRange.maxGap
}
