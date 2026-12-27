import { canvasRef, refKey, type Edge, type Logic } from '../logic/graph'
import { removeCards, removeGroup, type CanvasData } from './model'

const MAX_HISTORY = 300
const JOIN_MS = 900

export interface CanvasSnapshot {
  canvas: CanvasData
  logic: Logic
}

export interface CanvasHost {
  readonly canvas: CanvasData
  readonly logic: Logic
  applyCanvasSnapshot(canvas: CanvasData, logic: Logic): void
}

/**
 * 思考のキャンバスと論理関係の Undo/Redo スタック。
 * FigureStore と同じ不変スナップショット方式で、ドラッグや連続編集を `key` で1回にまとめる。
 */
export class CanvasStore {
  private past: CanvasSnapshot[] = []
  private future: CanvasSnapshot[] = []
  private last = { key: '', at: 0 }

  constructor(private readonly host: CanvasHost) {}

  get canvas(): CanvasData {
    return this.host.canvas
  }
  get logic(): Logic {
    return this.host.logic
  }
  get canUndo(): boolean {
    return this.past.length > 0
  }
  get canRedo(): boolean {
    return this.future.length > 0
  }

  /**
   * キャンバス（および必要に応じて論理関係）を更新し、履歴に積む。
   * `key` が同じ連続操作は1回の操作にまとめる。`drag:` / `resize:` は `pause()` までずっと1回。
   */
  commit(nextCanvas: CanvasData, nextLogic: Logic = this.host.logic, key = '') {
    if (nextCanvas === this.host.canvas && nextLogic === this.host.logic) return
    const now = performance.now()
    const continuous = key.startsWith('drag') || key.startsWith('resize')
    const joined = !!key && key === this.last.key && (continuous || now - this.last.at < JOIN_MS)
    if (!joined) {
      this.past.push({ canvas: this.host.canvas, logic: this.host.logic })
      if (this.past.length > MAX_HISTORY) this.past.shift()
    }
    this.last = { key, at: now }
    this.future = []
    this.host.applyCanvasSnapshot(nextCanvas, nextLogic)
  }

  /** ドラッグ終了や入力確定時に呼び、次の操作を別履歴として積む。 */
  pause() {
    this.last = { key: '', at: 0 }
  }

  undo(): boolean {
    const prev = this.past.pop()
    if (!prev) return false
    this.future.push({ canvas: this.host.canvas, logic: this.host.logic })
    this.pause()
    this.host.applyCanvasSnapshot(prev.canvas, prev.logic)
    return true
  }

  redo(): boolean {
    const next = this.future.pop()
    if (!next) return false
    this.past.push({ canvas: this.host.canvas, logic: this.host.logic })
    this.pause()
    this.host.applyCanvasSnapshot(next.canvas, next.logic)
    return true
  }

  /**
   * カードをキャンバスから外す。
   * - 原稿リンク付きカード（paragraph / 原稿の figure / note）は .qmd も原稿間の論理関係も消さない。
   * - 着想カード（idea）を削除するときだけ、その着想カードに紐づく論理関係も取り除く。
   */
  removeCardIds(ids: ReadonlySet<string>) {
    if (!ids.size) return
    const ideaKeys = new Set(
      this.host.canvas.cards
        .filter((c) => ids.has(c.id) && c.kind === 'idea')
        .map((c) => refKey(canvasRef(c.id))),
    )
    const nextCanvas = removeCards(this.host.canvas, ids)
    let nextLogic = this.host.logic
    if (ideaKeys.size) {
      const edges: Edge[] = this.host.logic.edges.filter((e) => !ideaKeys.has(refKey(e.from)) && !ideaKeys.has(refKey(e.to)))
      if (edges.length !== this.host.logic.edges.length) nextLogic = { ...this.host.logic, edges }
    }
    this.commit(nextCanvas, nextLogic)
  }

  /** グループ枠だけを削除する（中のカードは残す）。 */
  removeGroupById(id: string) {
    this.commit(removeGroup(this.host.canvas, id))
  }

  /** 外部からの再読み込みなどで履歴を破棄するときに呼ぶ。 */
  clear() {
    this.past = []
    this.future = []
    this.pause()
  }
}
