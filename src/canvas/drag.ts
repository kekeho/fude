import { useSyncExternalStore } from 'react'
import type { Desk } from '../desk'
import { chapterGaps } from './placement'

export interface DraggingIdea {
  cardId: string
  text: string
  clientX: number
  clientY: number
  overManuscript: boolean
  gapIndex: number | null
  insertPos: number | null
  /** `.page` 上端からの挿入ラインの Y 座標（px）。 */
  lineY: number | null
}

export interface PlacingIdea {
  cardId: string
  text: string
}

export interface CanvasInteractionState {
  dragging: DraggingIdea | null
  placing: PlacingIdea | null
  justPlacedId: string | null
  focusCardId: string | null
  /** 最後に操作した領域。⌘Z / ⇧⌘Z の振り分けに使う。 */
  activeSurface: 'manuscript' | 'canvas'
}

const INITIAL_INTERACTION_STATE: CanvasInteractionState = {
  dragging: null,
  placing: null,
  justPlacedId: null,
  focusCardId: null,
  activeSurface: 'manuscript',
}

/**
 * キャンバスのドラッグ・クリック配置・フォーカス要求・Undo 対象領域を保持する Desk 単位のストア。
 * モジュール共有のグローバル状態を持たないため、複数の本やテスト間で状態が漏れない。
 */
export class CanvasInteractionStore {
  state: CanvasInteractionState = INITIAL_INTERACTION_STATE
  private listeners = new Set<() => void>()
  private flashTimer: ReturnType<typeof setTimeout> | undefined

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }

  getSnapshot = () => this.state

  private update(patch: Partial<CanvasInteractionState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((f) => f())
  }

  setActiveSurface = (activeSurface: 'manuscript' | 'canvas') => {
    if (this.state.activeSurface !== activeSurface) this.update({ activeSurface })
  }

  startPlacingIdea = (cardId: string, text: string) => {
    this.update({ placing: { cardId, text }, dragging: null })
  }

  cancelPlacingIdea = () => {
    if (this.state.placing) this.update({ placing: null })
  }

  requestFocusCard = (cardId: string | null) => {
    this.update({ focusCardId: cardId })
  }

  markJustPlaced = (cardId: string) => {
    clearTimeout(this.flashTimer)
    this.update({ justPlacedId: cardId })
    this.flashTimer = setTimeout(() => {
      if (this.state.justPlacedId === cardId) this.update({ justPlacedId: null })
    }, 1100)
  }

  updateIdeaDrag = (dragging: DraggingIdea | null) => {
    this.update({ dragging })
  }

  reset = () => {
    clearTimeout(this.flashTimer)
    this.flashTimer = undefined
    this.state = INITIAL_INTERACTION_STATE
    this.listeners.forEach((f) => f())
  }
}

export function useCanvasInteraction(store: CanvasInteractionStore): CanvasInteractionState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

/**
 * 原稿の `.sheet` 内のポインタ座標から、最寄りのブロック間ギャップと `.page` 内 Y 座標を求める。
 */
export function resolveManuscriptGap(
  desk: Desk,
  clientX: number,
  clientY: number,
): { overManuscript: boolean; gapIndex: number | null; insertPos: number | null; lineY: number | null } {
  const sheet = desk.sheet
  const page = desk.host.closest<HTMLElement>('.page')
  if (!sheet || !page) return { overManuscript: false, gapIndex: null, insertPos: null, lineY: null }
  const sheetRect = sheet.getBoundingClientRect()
  const inside = clientX >= sheetRect.left && clientX <= sheetRect.right && clientY >= sheetRect.top && clientY <= sheetRect.bottom
  if (!inside) return { overManuscript: false, gapIndex: null, insertPos: null, lineY: null }

  // 端 56px に近づいたら穏やかに自動スクロールする。
  const EDGE = 56
  if (clientY < sheetRect.top + EDGE) sheet.scrollTop -= Math.ceil(((sheetRect.top + EDGE - clientY) / EDGE) * 14)
  else if (clientY > sheetRect.bottom - EDGE) sheet.scrollTop += Math.ceil(((clientY - (sheetRect.bottom - EDGE)) / EDGE) * 14)

  const pageRect = page.getBoundingClientRect()
  const gaps = chapterGaps(desk.state.doc)
  if (!gaps.length) return { overManuscript: true, gapIndex: 0, insertPos: 0, lineY: 0 }

  // 各最上位ブロック（frontmatter 除く）の画面上端・下端を測り、ギャップごとの Y 座標を求める。
  const blockRects: { top: number; bottom: number }[] = []
  desk.state.doc.forEach((child, offset) => {
    if (child.type.name === 'frontmatter') return
    const dom = desk.view.nodeDOM(offset)
    if (dom instanceof HTMLElement) {
      const r = dom.getBoundingClientRect()
      blockRects.push({ top: r.top, bottom: r.bottom })
    } else {
      const fallback = blockRects.at(-1)?.bottom ?? desk.host.getBoundingClientRect().top
      blockRects.push({ top: fallback, bottom: fallback + 24 })
    }
  })

  if (!blockRects.length) {
    const hostTop = desk.host.getBoundingClientRect().top
    return { overManuscript: true, gapIndex: 0, insertPos: gaps[0].pos, lineY: hostTop - pageRect.top }
  }

  let bestIdx = 0
  let bestDist = Infinity
  let bestY = blockRects[0].top
  for (let i = 0; i <= blockRects.length; i++) {
    const y =
      i === 0
        ? blockRects[0].top - 4
        : i === blockRects.length
          ? blockRects[blockRects.length - 1].bottom + 4
          : (blockRects[i - 1].bottom + blockRects[i].top) / 2
    const dist = Math.abs(clientY - y)
    if (dist < bestDist) {
      bestDist = dist
      bestIdx = i
      bestY = y
    }
  }

  const gap = gaps[Math.min(bestIdx, gaps.length - 1)]
  return {
    overManuscript: true,
    gapIndex: gap.index,
    insertPos: gap.pos,
    lineY: bestY - pageRect.top,
  }
}
