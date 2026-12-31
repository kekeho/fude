import { canvasRef, refKey, type Edge, type Logic } from '../logic/graph'
import { removeCards, removeGroup, type CanvasData } from './model'

const MAX_HISTORY = 300
const JOIN_MS = 900

export type CanvasSnapshot =
  | {
      kind?: 'snapshot'
      canvas: CanvasData
      /** この操作で論理関係も変更した場合のみ保持。null なら Undo/Redo 時に現在の logic を温存する。 */
      logic: Logic | null
    }
  | {
      kind: 'external'
      /** 原稿側履歴（段落カードのライブミラー編集など）への委譲 Undo。 */
      undo: () => boolean
      /** 原稿側履歴への委譲 Redo。 */
      redo: () => boolean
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
    const logicChanged = nextLogic !== this.host.logic
    const now = performance.now()
    const continuous = key.startsWith('drag') || key.startsWith('resize')
    const joined = !!key && key === this.last.key && (continuous || now - this.last.at < JOIN_MS)
    if (!joined) {
      this.past.push({ kind: 'snapshot', canvas: this.host.canvas, logic: logicChanged ? this.host.logic : null })
      if (this.past.length > MAX_HISTORY) this.past.shift()
    } else if (logicChanged && this.past.length) {
      const top = this.past[this.past.length - 1]
      if (top.kind !== 'external' && top.logic === null) top.logic = this.host.logic
    }
    this.last = { key, at: now }
    this.future = []
    this.host.applyCanvasSnapshot(nextCanvas, nextLogic)
  }

  /** 段落カードのライブミラー編集など、原稿側履歴が実体を持つ確定操作をキャンバス履歴の時系列に記録する。 */
  recordExternal(undo: () => boolean, redo: () => boolean) {
    this.pause()
    this.past.push({ kind: 'external', undo, redo })
    if (this.past.length > MAX_HISTORY) this.past.shift()
    this.future = []
  }

  /** ドラッグ終了や入力確定時に呼び、次の操作を別履歴として積む。 */
  pause() {
    this.last = { key: '', at: 0 }
  }

  undo(): boolean {
    const prev = this.past.pop()
    if (!prev) return false
    this.pause()
    if (prev.kind === 'external') {
      if (prev.undo()) this.future.push(prev)
      return true
    }
    this.future.push({ kind: 'snapshot', canvas: this.host.canvas, logic: prev.logic !== null ? this.host.logic : null })
    this.host.applyCanvasSnapshot(prev.canvas, prev.logic ?? this.host.logic)
    return true
  }

  redo(): boolean {
    const next = this.future.pop()
    if (!next) return false
    this.pause()
    if (next.kind === 'external') {
      if (next.redo()) this.past.push(next)
      return true
    }
    this.past.push({ kind: 'snapshot', canvas: this.host.canvas, logic: next.logic !== null ? this.host.logic : null })
    this.host.applyCanvasSnapshot(next.canvas, next.logic ?? this.host.logic)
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

  /**
   * 外部編集のマージや節移動を取り込んだとき、Undo/Redo 履歴の各スナップショットにも同じ変換を適用する。
   * リトライ中などのローカル編集を Undo しても外部の変更や章参照の付け替えが消えないようにする。
   */
  rebase(transform: (canvas: CanvasData) => CanvasData, reconcile?: (logic: Logic, canvas: CanvasData) => Logic) {
    const mapSnap = (s: CanvasSnapshot): CanvasSnapshot => {
      if (s.kind === 'external') return s
      const canvas = transform(s.canvas)
      const logic = s.logic !== null && reconcile ? reconcile(s.logic, canvas) : s.logic
      return { kind: 'snapshot', canvas, logic }
    }
    this.past = this.past.map(mapSnap)
    this.future = this.future.map(mapSnap)
    this.pause()
  }

  /** 外部編集の論理関係マージを取り込んだとき、Undo/Redo 履歴内の論理スナップショットも対になるキャンバス基準でリベースする。 */
  rebaseLogic(transform: (logic: Logic, canvas: CanvasData) => Logic) {
    const mapSnap = (s: CanvasSnapshot): CanvasSnapshot =>
      s.kind === 'external' || s.logic === null ? s : { kind: 'snapshot', canvas: s.canvas, logic: transform(s.logic, s.canvas) }
    this.past = this.past.map(mapSnap)
    this.future = this.future.map(mapSnap)
    this.pause()
  }

  /** 外部からの再読み込み・マージなどで履歴を破棄するときに呼ぶ。 */
  clear() {
    this.past = []
    this.future = []
    this.pause()
  }

  reset() {
    this.clear()
  }
}
