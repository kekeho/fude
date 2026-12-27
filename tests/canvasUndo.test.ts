import { describe, expect, it } from 'vitest'
import { addCard, addGroup, addLooseEdge, emptyCanvas, moveCards, type CanvasData, type IdeaCard } from '../src/canvas/model'
import { CanvasStore, type CanvasHost } from '../src/canvas/store'
import { canvasRef, type Logic } from '../src/logic/graph'

function makeHost(): CanvasHost & { commits: number } {
  const host = {
    canvas: emptyCanvas() as CanvasData,
    logic: { version: 1 as const, edges: [] } as Logic,
    commits: 0,
    applyCanvasSnapshot(canvas: CanvasData, logic: Logic) {
      host.canvas = canvas
      host.logic = logic
      host.commits++
    },
  }
  return host
}

const idea = (id: string, x = 0, y = 0): IdeaCard => ({
  id,
  kind: 'idea',
  x,
  y,
  text: id,
  created: '2026-12-26T00:00:00Z',
})

describe('CanvasStore の Undo / Redo', () => {
  it('カード・グループ・ゆるい矢印・論理関係の追加と削除を一貫して戻し、やり直せる', () => {
    const host = makeHost()
    const store = new CanvasStore(host)

    expect(store.canUndo).toBe(false)
    expect(store.canRedo).toBe(false)

    store.commit(addCard(store.canvas, idea('a', 10, 20)))
    store.commit(addCard(store.canvas, idea('b', 200, 20)))
    store.commit(addGroup(store.canvas, { id: 'g1', title: '枠', x: 0, y: 0, w: 300, h: 200 }))
    store.commit(addLooseEdge(store.canvas, { id: 'le1', from: 'a', to: 'b', label: '関連' }))
    store.commit(store.canvas, {
      version: 1,
      edges: [{ id: 'e1', from: canvasRef('a'), to: canvasRef('b'), note: '前提' }],
    })

    expect(store.canvas.cards).toHaveLength(2)
    expect(store.canvas.groups).toHaveLength(1)
    expect(store.canvas.edges).toHaveLength(1)
    expect(store.logic.edges).toHaveLength(1)

    // 論理関係追加を取り消す
    expect(store.undo()).toBe(true)
    expect(store.logic.edges).toHaveLength(0)
    expect(store.canRedo).toBe(true)

    // やり直す
    expect(store.redo()).toBe(true)
    expect(store.logic.edges).toHaveLength(1)

    // すべて取り消すと空に戻る
    while (store.canUndo) store.undo()
    expect(store.canvas).toEqual(emptyCanvas())
    expect(store.logic.edges).toEqual([])
  })

  it('drag: や resize: の連続操作は pause() まで1回の履歴にまとまる', () => {
    const host = makeHost()
    const store = new CanvasStore(host)
    store.commit(addCard(store.canvas, idea('a', 0, 0)))

    store.commit(moveCards(store.canvas, new Set(['a']), 10, 0), store.logic, 'drag:a')
    store.commit(moveCards(store.canvas, new Set(['a']), 15, 5), store.logic, 'drag:a')
    store.commit(moveCards(store.canvas, new Set(['a']), 20, 10), store.logic, 'drag:a')
    store.pause()

    expect(store.canvas.cards[0]).toMatchObject({ x: 45, y: 15 })

    // 1回の undo でドラッグ開始前に戻る
    store.undo()
    expect(store.canvas.cards[0]).toMatchObject({ x: 0, y: 0 })

    // もう1回の undo でカード追加前へ
    store.undo()
    expect(store.canvas.cards).toHaveLength(0)
  })

  it('新しい操作を積むと Redo スタックは消える', () => {
    const host = makeHost()
    const store = new CanvasStore(host)
    store.commit(addCard(store.canvas, idea('a')))
    store.undo()
    expect(store.canRedo).toBe(true)

    store.commit(addCard(store.canvas, idea('b')))
    expect(store.canRedo).toBe(false)
    expect(store.canvas.cards.map((c) => c.id)).toEqual(['b'])
  })

  it('キャンバスのみの変更を Undo/Redo しても、外部（原稿側）で追加された論理関係は消さない', () => {
    const host = makeHost()
    const store = new CanvasStore(host)
    store.commit(addCard(store.canvas, idea('a', 0, 0)))
    store.commit(moveCards(store.canvas, new Set(['a']), 30, 10))

    // CanvasStore の外（例: Project.addEdge）で論理関係が追加された状態を模擬
    Object.assign(host, {
      logic: {
        version: 1,
        edges: [{ id: 'ext', from: { file: 'ch1.qmd', block: 'b1' }, to: { file: 'ch1.qmd', block: 'b2' }, note: '外部追加' }],
      },
    })

    // キャンバス移動の Undo/Redo でも外部追加された論理関係はそのまま残る
    store.undo()
    expect(store.canvas.cards[0]).toMatchObject({ x: 0, y: 0 })
    expect(host.logic.edges.map((e) => e.id)).toEqual(['ext'])

    store.redo()
    expect(store.canvas.cards[0]).toMatchObject({ x: 30, y: 10 })
    expect(host.logic.edges.map((e) => e.id)).toEqual(['ext'])
  })
})
