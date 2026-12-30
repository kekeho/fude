// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { getCanvasInteraction, startPlacingIdea } from '../src/canvas/drag'
import { addCard, addGroup, addLooseEdge, emptyCanvas, moveCards, placeFigureCard, updateCard, updateGroup, updateLooseEdge, type IdeaCard } from '../src/canvas/model'
import { Desk } from '../src/desk'
import { CANVAS_FILE, canvasRef } from '../src/logic/graph'
import { memory } from './helpers'

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const idea = (id: string, text: string, x = 0, y = 0): IdeaCard => ({
  id,
  kind: 'idea',
  x,
  y,
  text,
  created: '2026-12-26T00:00:00Z',
})

async function makeDesk() {
  const m = memory({
    '_quarto.yml': 'book:\n  title: テスト本\n  chapters:\n    - index.qmd\n    - ch1.qmd\n',
    'index.qmd': '# まえがき\n\nはじめの段落。\n',
    'ch1.qmd': '# 第1章\n\n最初の段落です。\n\n```ts\nconst x = 1\n```\n',
  })
  const desk = await Desk.open(m.backend, m.info)
  desk.open('ch1.qmd')
  return { desk, project: desk.project, ...m }
}

describe('Desk のキャンバス連携（editParagraphText / convertIdeaToParagraph）', () => {
  it('editParagraphText は見出しレベル・コードブロック・複数ブロックへの置換を bid を保ったまま反映する', async () => {
    const { desk, project } = await makeDesk()
    try {
      const ch = project.chapter('ch1.qmd')
      const headingBid = ch.doc.child(0).attrs.bid as string
      const paraBid = ch.doc.child(1).attrs.bid as string
      const codeBid = ch.doc.child(2).attrs.bid as string

      // 見出しのレベルと本文を変更
      expect(desk.editParagraphText({ file: 'ch1.qmd', block: headingBid }, '## 改題した節')).toBe(true)
      const h = project.block({ file: 'ch1.qmd', block: headingBid })
      expect(h?.type.name).toBe('heading')
      expect(h?.attrs.level).toBe(2)
      expect(h?.textContent).toBe('改題した節')

      // コードブロックの内容を変更
      expect(desk.editParagraphText({ file: 'ch1.qmd', block: codeBid }, '```ts\nconst y = 42\n```')).toBe(true)
      const code = project.block({ file: 'ch1.qmd', block: codeBid })
      expect(code?.type.name).toBe('codeBlock')
      expect(code?.textContent).toBe('const y = 42')

      // 単一段落を複数ブロックに書き換えても先頭ブロックの bid が保たれる
      expect(desk.editParagraphText({ file: 'ch1.qmd', block: paraBid }, '一段目。\n\n二段目。')).toBe(true)
      const p1 = project.block({ file: 'ch1.qmd', block: paraBid })
      expect(p1?.textContent).toBe('一段目。')
      expect(project.chapter('ch1.qmd').doc.textContent).toContain('二段目。')
    } finally {
      desk.destroy()
    }
  })

  it('convertIdeaToParagraph の元に戻すトーストは、変換後に別のキャンバス編集が入っていたらキャンバスを上書きしない', async () => {
    const { desk, project } = await makeDesk()
    try {
      project.canvasStore.commit(addCard(addCard(emptyCanvas(), idea('i1', '挿入する着想', 10, 20)), idea('i2', '残す着想', 200, 20)))
      const insertPos = project.chapter('ch1.qmd').doc.content.size
      const ref = desk.convertIdeaToParagraph('i1', insertPos, 'ch1.qmd')
      expect(ref).not.toBeNull()
      expect(desk.toast?.action?.run).toBeDefined()

      // 変換後に別カードを移動する
      project.canvasStore.commit(moveCards(project.canvas, new Set(['i2']), 150, 0))
      expect(project.canvas.cards.find((c) => c.id === 'i2')?.x).toBe(350)

      // 変換時のトーストから「元に戻す」を実行しても、後のキャンバス編集（i2 の移動）は消えない
      desk.toast?.action?.run()
      expect(project.canvas.cards.find((c) => c.id === 'i2')?.x).toBe(350)
      // 原稿からの挿入自体は取り消される
      expect(project.chapter('ch1.qmd').doc.textContent).not.toContain('挿入する着想')
    } finally {
      desk.destroy()
    }
  })

  it('Markdown 記法・複数段落を含む着想カードを前提にして原稿へ変換しても、誤った前提変更警告（stale）が出ず全ブロックに一意な bid が付く', async () => {
    const { desk, project } = await makeDesk()
    try {
      const ch = project.chapter('ch1.qmd')
      const targetBid = ch.doc.child(1).attrs.bid as string
      // リンクや強調・複数段落を含む着想カードを作り、原稿段落への前提矢印を張る
      project.canvasStore.commit(addCard(emptyCanvas(), idea('i-md', '**重要な前提** [参考](https://example.com)\n\n二段落目の補足。')))
      const fromRef = canvasRef('i-md')
      project.canvasStore.commit(project.canvas, {
        version: 1,
        edges: [{ id: 'e1', from: fromRef, to: { file: 'ch1.qmd', block: targetBid }, note: '根拠', ...project.sightOf(fromRef) }],
      })
      expect(project.stale).toEqual([])

      // 一字も変えずに原稿へ変換しても stale にならない
      const insertPos = project.chapter('ch1.qmd').doc.content.size
      const newRef = desk.convertIdeaToParagraph('i-md', insertPos, 'ch1.qmd')
      expect(newRef).not.toBeNull()
      expect(project.stale).toEqual([])

      // 挿入された複数ブロックを含め、章内の全最上位ブロックが一意な非空 bid を持つ
      const bids: string[] = []
      project.chapter('ch1.qmd').doc.forEach((child) => {
        if (child.type.name !== 'frontmatter') bids.push(String(child.attrs.bid ?? ''))
      })
      expect(bids.every((b) => b.length > 0)).toBe(true)
      expect(new Set(bids).size).toBe(bids.length)
    } finally {
      desk.destroy()
    }
  })

  it('Desk.reveal は着想カード参照（CANVAS_FILE）でクラッシュせずキャンバスを開いてフォーカスし、Desk.destroy で配置状態をリセットする', async () => {
    const { desk, project } = await makeDesk()
    let openedCanvas = 0
    desk.openCanvas = () => {
      openedCanvas++
    }
    project.canvasStore.commit(addCard(emptyCanvas(), idea('card-focus', '前提の着想')))
    expect(desk.reveal(CANVAS_FILE, { block: 'card-focus', quote: null })).toBe(true)
    expect(openedCanvas).toBe(1)
    expect(getCanvasInteraction().focusCardId).toBe('card-focus')

    startPlacingIdea('card-focus', '前提の着想')
    expect(getCanvasInteraction().placing).not.toBeNull()
    desk.destroy()
    expect(getCanvasInteraction().placing).toBeNull()
    expect(getCanvasInteraction().focusCardId).toBeNull()
  })

  it('placeFigureCard と無変更更新の参照同一性により、空の Undo 履歴や Redo 消失を防ぐ', async () => {
    const { desk, project } = await makeDesk()
    try {
      const ref = { file: 'ch1.qmd', block: 'fig-b1' }
      const placed = placeFigureCard(emptyCanvas(), ref, '../figures/a.svg', '図A', 'fc1')
      expect(placed.added).toBe(true)
      expect(placed.canvas.cards[0]).toMatchObject({ id: 'fc1', kind: 'figure', ref, src: '../figures/a.svg', caption: '図A' })
      expect(placeFigureCard(placed.canvas, ref, '../figures/a.svg', '図A', 'fc2').added).toBe(false)

      const c1 = addGroup(addLooseEdge(addCard(placed.canvas, idea('i1', 'A')), { id: 'le1', from: 'fc1', to: 'i1', label: 'L' }), {
        id: 'g1',
        title: 'G',
        x: 0,
        y: 0,
        w: 200,
        h: 200,
      })
      project.canvasStore.commit(c1)
      project.canvasStore.commit(moveCards(project.canvas, new Set(['i1']), 10, 0))
      project.canvasStore.undo()
      expect(project.canvasStore.canRedo).toBe(true)

      // 実質的な変更がない updateCard / updateGroup / updateLooseEdge は同一参照を返し、Redo スタックを潰さない
      expect(updateCard(project.canvas, 'i1', (c) => ({ ...c }))).toBe(project.canvas)
      expect(updateGroup(project.canvas, 'g1', { title: 'G' })).toBe(project.canvas)
      expect(updateLooseEdge(project.canvas, 'le1', { label: 'L' })).toBe(project.canvas)
      project.canvasStore.commit(updateGroup(project.canvas, 'g1', { title: 'G' }))
      expect(project.canvasStore.canRedo).toBe(true)
    } finally {
      desk.destroy()
    }
  })
})
