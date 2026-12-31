// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  addCard,
  addGroup,
  addLooseEdge,
  cardTargetKey,
  collectCanvasDeps,
  emptyCanvas,
  moveCards,
  placeFigureCard,
  updateCard,
  updateGroup,
  updateLooseEdge,
  type IdeaCard,
} from '../src/canvas/model'
import { Desk } from '../src/desk'
import { validateCanvasLogicCommit } from '../src/history/commitGuard'
import { CANVAS_FILE, canvasRef, LOGIC_FILE, readLogic, writeLogic } from '../src/logic/graph'
import { Project, sidecarPath } from '../src/project'
import { mergeCanvas, reconcileLogicWithCanvas } from '../src/sidecar/merge'
import { readSidecar } from '../src/sidecar/types'
import { emptyCanvas as makeEmpty, writeCanvas } from '../src/canvas/model'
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

  it('Desk.reveal / open / show / rewrite は着想カード参照（CANVAS_FILE）でクラッシュせず、複数の Desk 間で canvasUI が干渉しない', async () => {
    const { desk, project } = await makeDesk()
    const { desk: otherDesk } = await makeDesk()
    try {
      let openedCanvas = 0
      desk.openCanvas = () => {
        openedCanvas++
      }
      project.canvasStore.commit(addCard(emptyCanvas(), idea('card-focus', '前提の着想')))
      expect(desk.reveal(CANVAS_FILE, { block: 'card-focus', quote: null })).toBe(true)
      expect(openedCanvas).toBe(1)
      expect(desk.canvasUI.state.focusCardId).toBe('card-focus')

      // open / show / openTab / rewrite に CANVAS_FILE が渡っても安全に境界処理される
      desk.open(CANVAS_FILE)
      desk.show(CANVAS_FILE)
      desk.openTab(CANVAS_FILE)
      expect(openedCanvas).toBe(4)
      expect(desk.rewrite(canvasRef('card-focus'), '書き換え')).toBe(false)

      // 別の Desk インスタンスの canvasUI は完全に独立している
      desk.canvasUI.startPlacingIdea('card-focus', '前提の着想')
      otherDesk.canvasUI.startPlacingIdea('other-card', '別の本の着想')
      expect(desk.canvasUI.state.placing?.cardId).toBe('card-focus')
      expect(otherDesk.canvasUI.state.placing?.cardId).toBe('other-card')

      desk.destroy()
      expect(desk.canvasUI.state.placing).toBeNull()
      expect(desk.canvasUI.state.focusCardId).toBeNull()
      // 片方の Desk を破棄しても、もう片方の Desk の操作状態は消えない
      expect(otherDesk.canvasUI.state.placing?.cardId).toBe('other-card')
    } finally {
      otherDesk.destroy()
    }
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

  it('Desk の各種カード配置 API と mergeCanvas は単一の cardTargetKey で重複判定を共有し、資料全体と根拠リンクを区別する', async () => {
    const { desk, project } = await makeDesk()
    try {
      const paraBid = project.chapter('ch1.qmd').doc.child(1).attrs.bid as string
      const paraRef = { file: 'ch1.qmd', block: paraBid }
      const note = project.addNote('ch1.qmd', { block: paraBid, quote: null }, '余白メモ')
      const ev = project.addEvidence('ch1.qmd', { block: paraBid, quote: null }, {
        source: 'sources/paper.pdf',
        target: { kind: 'text', page: 3, quote: { exact: '引用文', prefix: '', suffix: '' }, rects: [] },
      })

      const p1 = desk.placeBlockOnCanvas(paraRef)
      expect(p1.added).toBe(true)
      expect(desk.placeBlockOnCanvas(paraRef)).toMatchObject({ cardId: p1.cardId, added: false })

      const n1 = desk.placeNoteOnCanvas('ch1.qmd', note)
      expect(n1.added).toBe(true)
      expect(desk.placeNoteOnCanvas('ch1.qmd', note)).toMatchObject({ cardId: n1.cardId, added: false })

      // 同じ PDF でも「資料ファイル全体」と「特定の根拠リンク」は別対象として共存し、それぞれ同じ対象は重複追加しない
      const sFile = desk.placeSourceOnCanvas('sources/paper.pdf')
      const sEv = desk.placeEvidenceOnCanvas('ch1.qmd', ev)
      expect(sFile.added).toBe(true)
      expect(sEv.added).toBe(true)
      expect(sFile.cardId).not.toBe(sEv.cardId)
      expect(desk.placeSourceOnCanvas('sources/paper.pdf')).toMatchObject({ cardId: sFile.cardId, added: false })
      expect(desk.placeEvidenceOnCanvas('ch1.qmd', ev)).toMatchObject({ cardId: sEv.cardId, added: false })

      // 別端末で同じ対象を指す別 ID カードが作られてマージされても、cardTargetKey により 1 枚ずつに統合される
      const remoteClone = {
        ...emptyCanvas(),
        cards: project.canvas.cards.map((c, idx) => ({ ...c, id: `remote-${idx}`, x: c.x + 100 })),
      }
      const merged = mergeCanvas(project.canvas, remoteClone, emptyCanvas())
      expect(merged.cards).toHaveLength(4)
      const keys = merged.cards.map(cardTargetKey)
      expect(new Set(keys).size).toBe(4)
    } finally {
      desk.destroy()
    }
  })

  it('revertOrphanParagraphCard とゆるい/論理エッジ相互変換は、自己ループ除去・並行エッジ統合・単一ステップ Undo を保証する', async () => {
    const { desk, project } = await makeDesk()
    try {
      const ch = project.chapter('ch1.qmd')
      const paraBid = ch.doc.child(1).attrs.bid as string
      const orphanRef = { file: 'ch1.qmd', block: 'deleted-bid' }
      const liveRef = { file: 'ch1.qmd', block: paraBid }

      // 孤立段落カード c-orphan と着想カード c-dest を置き、並行エッジと自己ループになり得るエッジを用意
      project.canvasStore.commit({
        version: 1,
        cards: [
          { id: 'c-orphan', kind: 'paragraph', x: 0, y: 0, ref: orphanRef, snapshot: '消えた段落の本文' },
          idea('c-dest', '帰結の着想', 200, 0),
        ],
        edges: [{ id: 'le-1', from: 'c-orphan', to: 'c-dest', dir: 'forward', label: 'ゆるいメモ' }],
        groups: [],
      })
      project.canvasStore.commit(project.canvas, {
        version: 1,
        edges: [
          { id: 'e-orphan', from: orphanRef, to: liveRef, note: '元の理由', seen: '消えた段落の本文' },
          { id: 'e-dup', from: canvasRef('c-orphan'), to: liveRef, note: '別経路の理由', seen: '消えた段落の本文' },
          { id: 'e-self', from: orphanRef, to: canvasRef('c-orphan'), note: '自己ループになる矢印' },
        ],
      })

      project.revertOrphanParagraphCard('c-orphan', '消えた段落の本文')
      const reverted = project.canvas.cards.find((c) => c.id === 'c-orphan')
      expect(reverted?.kind).toBe('idea')
      // 自己ループは除去され、並行エッジは説明文を失わず 1 本に統合され、stale 警告も出ない
      expect(project.logic.edges).toHaveLength(1)
      expect(project.logic.edges[0].from).toEqual(canvasRef('c-orphan'))
      expect(project.logic.edges[0].to).toEqual(liveRef)
      expect(project.logic.edges[0].note).toContain('元の理由')
      expect(project.logic.edges[0].note).toContain('別経路の理由')
      expect(project.stale).toEqual([])

      // ゆるい矢印 → 論理の矢印 → ゆるい矢印の変換がそれぞれ 1 コミットで説明文を引き継ぎ、1 回の Undo で戻る
      const toLogic = project.convertLooseEdgeToLogic('le-1')
      expect(toLogic.ok).toBe(true)
      expect(project.canvas.edges).toHaveLength(0)
      if (toLogic.ok) {
        project.setEdge(toLogic.id, '更新した論理メモ')
        const backToLoose = project.convertLogicEdgeToLoose(toLogic.id, 'c-orphan', 'c-dest')
        expect(backToLoose).not.toBeNull()
        expect(project.canvas.edges).toHaveLength(1)
        expect(project.canvas.edges[0].label).toBe('更新した論理メモ')

        project.canvasStore.undo()
        expect(project.canvas.edges).toHaveLength(0)
        expect(project.logic.edges.some((e) => e.id === toLogic.id)).toBe(true)
      }
    } finally {
      desk.destroy()
    }
  })

  it('collectCanvasDeps により Project の未保存参照ガードと commitGuard の依存章集合が一致する', async () => {
    const { desk, project, files } = await makeDesk()
    try {
      await desk.save()
      const paraBid = project.chapter('ch1.qmd').doc.child(1).attrs.bid as string
      const note = project.addNote('ch1.qmd', { block: paraBid, quote: null }, '新しい未保存メモ')
      desk.placeNoteOnCanvas('ch1.qmd', note)

      const deps = collectCanvasDeps(project.canvas, project.logic)
      expect([...deps.files]).toEqual(['ch1.qmd'])
      expect([...(deps.notes.get('ch1.qmd') ?? [])]).toEqual([note.id])

      // ch1.qmd のサイドカーを含めずにキャンバスだけコミットしようとすると commitGuard が同じ依存で拒否する
      const guardErr = await validateCanvasLogicCommit({
        includeCanvas: true,
        includeLogic: true,
        includedMeta: new Set([CANVAS_FILE]),
        excludedChapters: new Set(),
        headCanvas: emptyCanvas(),
        nextCanvas: project.canvas,
        headLogic: { version: 1, edges: [] },
        nextLogic: project.logic,
        sidecarPath,
        readHeadSidecar: async (ch) => readSidecar(files.get(sidecarPath(ch)) ?? null),
        titleOf: (ch) => project.title(ch),
      })
      expect(guardErr).toContain('メモ・論理関係')
    } finally {
      desk.destroy()
    }
  })

  it('reconcileLogicWithCanvas は変換済みカードの付け替えで循環が生まれる矢印を取り除く', () => {
    const pRef = { file: 'ch1.qmd', block: 'b-p' }
    const bRef = { file: 'ch1.qmd', block: 'b-b' }
    const canvas = {
      ...makeEmpty(),
      cards: [{ id: 'idea-a', kind: 'paragraph' as const, x: 0, y: 0, ref: pRef, snapshot: 'P' }],
    }
    const logic = {
      version: 1 as const,
      edges: [
        { id: 'e1', from: pRef, to: bRef, note: 'P→B' },
        { id: 'e2', from: bRef, to: canvasRef('idea-a'), note: 'B→A' },
      ],
    }
    const reconciled = reconcileLogicWithCanvas(logic, canvas)
    expect(reconciled.edges.map((e) => e.id)).toEqual(['e1'])
  })

  it('writeSharedMeta は canvas 競合マージで新たに発生した logic 修復の書き込みが失敗しても logicDirty を保ち、再試行で保存できる', async () => {
    const baseCanvas = addCard(addCard(emptyCanvas(), idea('a', 'A')), idea('c', 'C', 10, 20))
    const baseLogic = {
      version: 1 as const,
      edges: [{ id: 'e-ab', from: canvasRef('a'), to: { file: 'ch1.qmd', block: 'b1' }, note: 'A→B' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  title: テスト本\n  chapters:\n    - index.qmd\n    - ch1.qmd\n',
      'index.qmd': '# まえがき\n\nはじめの段落。\n',
      'ch1.qmd': '# 第1章\n\n本文。\n',
      [CANVAS_FILE]: writeCanvas(baseCanvas),
      [LOGIC_FILE]: writeLogic(baseLogic),
    })
    const origWrite = m.backend.writeText.bind(m.backend)
    let failNextLogicWrite = false
    m.backend.writeText = async (path, text, expected) => {
      if (path === LOGIC_FILE && failNextLogicWrite) {
        failNextLogicWrite = false
        throw new Error('simulated logic write failure')
      }
      return origWrite(path, text, expected)
    }

    const p = await Project.open(m.backend, m.info)
    // ローカルではカード C を移動しただけ（logicDirty = false）、リモートではカード A を削除
    p.canvasStore.commit(moveCards(p.canvas, new Set(['c']), 50, 0))
    m.files.set(CANVAS_FILE, writeCanvas({ ...baseCanvas, cards: [idea('c', 'C', 10, 20)] }))

    failNextLogicWrite = true
    await expect(p.saveAll()).rejects.toThrow('simulated logic write failure')
    // 修復予定だった logic が未保存のまま dirty として残る
    expect(p.dirty).toBe(true)

    // 再試行で修復済みの logic.json がディスクへ書き込まれる
    await p.saveAll()
    expect(p.dirty).toBe(false)
    expect(readLogic(m.files.get(LOGIC_FILE) ?? null).edges).toEqual([])
  })

  it('Desk.moveSection と undoMove は CanvasStore の Undo スナップショット内の章参照も追従させる', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  title: テスト本\n  chapters:\n    - index.qmd\n    - ch1.qmd\n',
      'index.qmd': '# まえがき\n\nはじめの段落。\n',
      'ch1.qmd': '# 第1章\n\n残る段落。\n\n## 移動する節\n\n移動する段落。\n',
    })
    const desk = await Desk.open(m.backend, m.info)
    const { project } = desk
    try {
      const ch1 = project.chapter('ch1.qmd')
      const sectionBid = ch1.doc.child(2).attrs.bid as string
      const paraBid = ch1.doc.child(3).attrs.bid as string
      const placed = desk.placeBlockOnCanvas({ file: 'ch1.qmd', block: paraBid })
      // カードを移動して Undo スナップショットに ch1.qmd 参照を残す
      project.canvasStore.commit(moveCards(project.canvas, new Set([placed.cardId]), 80, 40))

      const undoMove = desk.moveSection(sectionBid, 'ch1.qmd', 'index.qmd')
      expect(undoMove).not.toBeNull()
      expect(project.canvas.cards.find((c) => c.id === placed.cardId)).toMatchObject({
        kind: 'paragraph',
        ref: { file: 'index.qmd', block: paraBid },
      })

      // キャンバス Undo で座標は戻るが、移動先の章参照（index.qmd）は保たれる
      expect(project.canvasStore.undo()).toBe(true)
      const afterUndo = project.canvas.cards.find((c) => c.id === placed.cardId)
      expect(afterUndo).toMatchObject({
        kind: 'paragraph',
        ref: { file: 'index.qmd', block: paraBid },
      })

      // 節移動を取り消すと、ライブ状態と Redo スナップショットの章参照も ch1.qmd へ戻る
      expect(undoMove!()).toBe(0)
      expect(project.canvas.cards.find((c) => c.id === placed.cardId)).toMatchObject({
        kind: 'paragraph',
        ref: { file: 'ch1.qmd', block: paraBid },
      })
      expect(project.canvasStore.redo()).toBe(true)
      expect(project.canvas.cards.find((c) => c.id === placed.cardId)).toMatchObject({
        kind: 'paragraph',
        ref: { file: 'ch1.qmd', block: paraBid },
      })
    } finally {
      desk.destroy()
    }
  })

  it('段落カード編集後のキャンバス Undo/Redo は原稿の段落編集を取り消し・やり直し、先のカード移動を壊さない', async () => {
    const { desk, project } = await makeDesk()
    try {
      const paraBid = project.chapter('ch1.qmd').doc.child(1).attrs.bid as string
      const placed = desk.placeBlockOnCanvas({ file: 'ch1.qmd', block: paraBid })
      project.canvasStore.commit(moveCards(project.canvas, new Set([placed.cardId]), 120, 0))
      const movedX = project.canvas.cards.find((c) => c.id === placed.cardId)!.x

      expect(desk.editParagraphText({ file: 'ch1.qmd', block: paraBid }, 'キャンバスから書き換えた段落。')).toBe(true)
      expect(project.block({ file: 'ch1.qmd', block: paraBid })?.textContent).toBe('キャンバスから書き換えた段落。')

      // 1回目のキャンバス Undo: 段落編集だけが原稿履歴で戻り、カード移動は維持される
      expect(project.canvasStore.undo()).toBe(true)
      expect(project.block({ file: 'ch1.qmd', block: paraBid })?.textContent).toBe('最初の段落です。')
      expect(project.canvas.cards.find((c) => c.id === placed.cardId)?.x).toBe(movedX)

      // キャンバス Redo: 段落編集がやり直される
      expect(project.canvasStore.redo()).toBe(true)
      expect(project.block({ file: 'ch1.qmd', block: paraBid })?.textContent).toBe('キャンバスから書き換えた段落。')

      // 2回連続 Undo: 段落編集 → カード移動の順に戻る
      expect(project.canvasStore.undo()).toBe(true)
      expect(project.canvasStore.undo()).toBe(true)
      expect(project.canvas.cards.find((c) => c.id === placed.cardId)?.x).toBe(movedX - 120)
    } finally {
      desk.destroy()
    }
  })
})
