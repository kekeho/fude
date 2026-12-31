import { describe, expect, it } from 'vitest'
import {
  addCard,
  addGroup,
  addLooseEdge,
  CANVAS_FILE,
  canvasRef,
  cardRef,
  cardsInGroup,
  convertIdeaCard,
  editIdeaCard,
  emptyCanvas,
  isCanvasRef,
  moveCards,
  moveGroup,
  readCanvas,
  removeCards,
  removeGroup,
  revertParagraphCard,
  writeCanvas,
  type CanvasGroup,
  type FigureCard,
  type IdeaCard,
  type NoteCard,
  type ParagraphCard,
  type SourceCard,
} from '../src/canvas/model'
import { mergeCanvas } from '../src/sidecar/merge'
import { validateCanvasLogicCommit } from '../src/history/commitGuard'
import { consequences, LOGIC_FILE, premises, readLogic, refKey, refuse, topological, writeLogic, type Edge, type Logic, type Ref } from '../src/logic/graph'
import { Project, sidecarPath } from '../src/project'
import { emptySidecar, readSidecar, type Sidecar } from '../src/sidecar/types'
import { memory, open } from './helpers'

const idea = (id: string, text: string, x = 0, y = 0): IdeaCard => ({
  id,
  kind: 'idea',
  x,
  y,
  text,
  created: '2026-12-26T00:00:00Z',
})

const para = (id: string, file: string, block: string, x = 0, y = 0): ParagraphCard => ({
  id,
  kind: 'paragraph',
  x,
  y,
  ref: { file, block },
  snapshot: `text-${block}`,
})

describe('思考のキャンバス: データモデル', () => {
  it('読み書きの往復で変わらず、空や不正バージョンを正しく扱う', () => {
    expect(readCanvas(null)).toEqual(emptyCanvas())
    expect(readCanvas('  ')).toEqual(emptyCanvas())
    expect(() => readCanvas('{"version":2}')).toThrow('対応していないバージョン')

    let c = emptyCanvas()
    c = addCard(c, idea('i1', '最初の着想', 10, 20))
    c = addCard(c, para('p1', 'ch1.qmd', 'b1', 300, 40))
    const fig: FigureCard = { id: 'f1', kind: 'figure', x: 100, y: 200, src: 'figures/a.svg', caption: '図1' }
    const note: NoteCard = { id: 'n1', kind: 'note', x: 500, y: 120, file: 'ch1.qmd', noteId: 'note1', snapshot: '覚え書き' }
    const src: SourceCard = { id: 's1', kind: 'source', x: 20, y: 320, source: 'sources/clocks.pdf', file: 'ch1.qmd', evidenceId: 'ev1', snapshot: '引用箇所' }
    c = addCard(c, fig)
    c = addCard(c, note)
    c = addCard(c, src)
    expect(cardRef(src)).toBeNull()
    c = addLooseEdge(c, { id: 'le1', from: 'i1', to: 'n1', dir: 'forward', label: '関連' })
    c = addGroup(c, { id: 'g1', title: '導入部', x: 0, y: 0, w: 400, h: 300, tone: 'evidence' })

    expect(readCanvas(writeCanvas(c))).toEqual(c)
    // mergeCanvas も SourceCard を可換にマージする
    const other = addCard(emptyCanvas(), { id: 's2', kind: 'source', x: 80, y: 80, source: 'sources/memo.jpg' })
    expect(mergeCanvas(c, other).cards.filter((x) => x.kind === 'source').map((x) => x.id).sort()).toEqual(['s1', 's2'])
  })

  it('グループの内包判定と移動・削除（中のカードは消さない）', () => {
    let c = emptyCanvas()
    c = addCard(c, idea('inside', '中', 50, 50))
    c = addCard(c, idea('outside', '外', 600, 600))
    const g: CanvasGroup = { id: 'g1', title: '枠', x: 0, y: 0, w: 350, h: 250, tone: 'accent' }
    c = addGroup(c, g)

    expect(cardsInGroup(g, c.cards).map((x) => x.id)).toEqual(['inside'])

    const movedWith = moveGroup(c, 'g1', 100, 50, true)
    expect(movedWith.groups[0]).toMatchObject({ x: 100, y: 50 })
    expect(movedWith.cards.find((x) => x.id === 'inside')).toMatchObject({ x: 150, y: 100 })
    expect(movedWith.cards.find((x) => x.id === 'outside')).toMatchObject({ x: 600, y: 600 })

    const movedFrameOnly = moveGroup(c, 'g1', 100, 50, false)
    expect(movedFrameOnly.cards.find((x) => x.id === 'inside')).toMatchObject({ x: 50, y: 50 })

    const withoutGroup = removeGroup(c, 'g1')
    expect(withoutGroup.groups).toEqual([])
    expect(withoutGroup.cards.map((x) => x.id)).toEqual(['inside', 'outside'])
  })

  it('カード移動と削除時のゆるい矢印クリーンアップ', () => {
    let c = emptyCanvas()
    c = addCard(c, idea('a', 'A', 10, 20))
    c = addCard(c, idea('b', 'B', 100, 200))
    c = addCard(c, idea('c', 'C', 300, 200))
    c = addLooseEdge(c, { id: 'e1', from: 'a', to: 'b', label: '' })
    c = addLooseEdge(c, { id: 'e2', from: 'b', to: 'c', label: '' })

    const moved = moveCards(c, new Set(['a']), 15, -5)
    expect(moved.cards.find((x) => x.id === 'a')).toMatchObject({ x: 25, y: 15 })

    const removed = removeCards(c, new Set(['a']))
    expect(removed.cards.map((x) => x.id)).toEqual(['b', 'c'])
    expect(removed.edges.map((e) => e.id)).toEqual(['e2'])
  })

  it('段落↔着想の混在グラフで循環検出・前提/帰結・トポロジカル順が機能する', () => {
    const pA: Ref = { file: 'ch1.qmd', block: 'a' }
    const iB: Ref = canvasRef('idea-b')
    const pC: Ref = { file: 'ch1.qmd', block: 'c' }
    expect(isCanvasRef(iB)).toBe(true)
    expect(isCanvasRef(pA)).toBe(false)
    expect(cardRef(idea('idea-b', 'B'))).toEqual(iB)

    const edges: Edge[] = [
      { id: 'e1', from: pA, to: iB, note: '' },
      { id: 'e2', from: iB, to: pC, note: '' },
    ]
    expect(refuse(edges, pC, pA)).toContain('循環')
    expect(refuse(edges, pC, iB)).toContain('循環')
    expect(refuse(edges, iB, pA)).toContain('循環')
    expect(premises(edges, pC)).toEqual(new Set([refKey(pA), refKey(iB)]))
    expect(consequences(edges, pA)).toEqual(new Set([refKey(iB), refKey(pC)]))
    expect(topological(edges, [refKey(pC), refKey(iB), refKey(pA)])).toEqual([refKey(pA), refKey(iB), refKey(pC)])
  })

  it('着想→段落の変換と孤立段落→着想への復帰で、座標・ID・履歴・ゆるい矢印を保つ', () => {
    let i = idea('i1', '最初の案', 120, 240)
    i = editIdeaCard(i, '推敲した案', '2026-12-26T01:00:00Z', true)
    let c = addCard(addCard(emptyCanvas(), i), idea('i2', '隣の案', 420, 240))
    c = addLooseEdge(c, { id: 'le1', from: 'i1', to: 'i2', label: '対比' })

    const converted = convertIdeaCard(c, 'i1', { file: 'ch1.qmd', block: 'new-b' }, '2026-12-26T02:00:00Z')
    const p = converted.cards.find((x) => x.id === 'i1') as ParagraphCard
    expect(p.kind).toBe('paragraph')
    expect(p).toMatchObject({
      id: 'i1',
      x: 120,
      y: 240,
      ref: { file: 'ch1.qmd', block: 'new-b' },
      origin: {
        text: '推敲した案',
        history: [{ text: '最初の案', at: '2026-12-26T00:00:00Z' }],
        convertedAt: '2026-12-26T02:00:00Z',
      },
    })
    expect(converted.edges).toEqual([{ id: 'le1', from: 'i1', to: 'i2', label: '対比' }])

    const reverted = revertParagraphCard(converted, 'i1', '消えた前の本文', '2026-12-26T03:00:00Z')
    const back = reverted.cards.find((x) => x.id === 'i1') as IdeaCard
    expect(back.kind).toBe('idea')
    expect(back.text).toBe('消えた前の本文')
    expect(back.history).toEqual([
      { text: '最初の案', at: '2026-12-26T00:00:00Z' },
      { text: '推敲した案', at: '2026-12-26T02:00:00Z' },
    ])
    expect(() => readCanvas('{"version":1,"cards":[null]}')).toThrow()
  })
})

describe('思考のキャンバス: プロジェクト連携（アンカー・非破壊削除・元の着想履歴）', () => {
  const makeProject = async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n最初の段落です。\n\n二番目の段落です。\n',
    })
    const p = await Project.open(m.backend, m.info)
    return { ...m, p }
  }

  it('メモも論理関係もない段落でも、キャンバスに置けばサイドカーにアンカーが保存され再読込後もIDを保つ', async () => {
    const { p, files, backend, info } = await makeProject()
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    p.canvasStore.commit(addCard(p.canvas, para('c1', 'ch1.qmd', b1, 100, 100)))
    await p.saveAll()

    expect(files.has(CANVAS_FILE)).toBe(true)
    const sidecar = readSidecar(files.get('.fude/ch1.qmd.json') ?? null)
    expect(sidecar.anchors[b1]).toBeDefined()
    expect(sidecar.anchors[b1].text).toBe('最初の段落です。')

    // 外部編集を挟んで開き直しても同じ bid に再結合される
    files.set('ch1.qmd', '# 第1章\n\n冒頭に足した段落。\n\n最初の段落です。\n\n二番目の段落です。\n')
    const reopened = await Project.open(backend, info)
    expect(reopened.block({ file: 'ch1.qmd', block: b1 })?.textContent).toBe('最初の段落です。')
  })

  it('原稿リンク付きカードをキャンバスから外しても原稿と原稿間の論理関係は消えない／着想削除は着想の論理関係だけ消す', async () => {
    const { p } = await makeProject()
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    const b2 = p.chapter('ch1.qmd').doc.child(2).attrs.bid as string
    const r1: Ref = { file: 'ch1.qmd', block: b1 }
    const r2: Ref = { file: 'ch1.qmd', block: b2 }

    let c = emptyCanvas()
    c = addCard(c, para('cp1', 'ch1.qmd', b1))
    c = addCard(c, para('cp2', 'ch1.qmd', b2))
    c = addCard(c, idea('ci1', '途中の着想'))
    c = addLooseEdge(c, { id: 'le1', from: 'cp1', to: 'cp2', label: '関連' })
    const logic = {
      version: 1 as const,
      edges: [
        { id: 'e-manuscript', from: r1, to: r2, note: '原稿どうし' },
        { id: 'e-idea', from: r1, to: canvasRef('ci1'), note: '着想へ' },
      ],
    }
    p.canvasStore.commit(c, logic)

    // 段落カードを外す → .qmd も原稿間の論理関係も残る。ゆるい矢印だけ外れる。
    p.canvasStore.removeCardIds(new Set(['cp1']))
    expect(p.block(r1)?.textContent).toBe('最初の段落です。')
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-manuscript', 'e-idea'])
    expect(p.canvas.edges).toEqual([])

    // 着想カードを削除 → 着想に紐づく論理関係だけ消える。
    p.canvasStore.removeCardIds(new Set(['ci1']))
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-manuscript'])
  })

  it('変換済み段落カードの origin が Project.originWordings に「段落にする前」「キャンバスでの編集履歴」として現れる', async () => {
    const { p } = await makeProject()
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    let i = idea('i1', '初稿のメモ', 0, 0)
    i = editIdeaCard(i, '推敲した着想', '2026-12-26T01:00:00Z', true)
    const c = convertIdeaCard(addCard(emptyCanvas(), i), 'i1', { file: 'ch1.qmd', block: b1 }, '2026-12-26T02:00:00Z')
    p.canvasStore.commit(c)

    const wordings = p.originWordings({ file: 'ch1.qmd', block: b1 })
    expect(wordings).toHaveLength(2)
    expect(wordings[0]).toMatchObject({ src: '推敲した着想', origin: true })
    expect(wordings[0].from.message).toBe('段落にする前')
    expect(wordings[1]).toMatchObject({ src: '初稿のメモ', origin: true })
    expect(wordings[1].from.message).toBe('キャンバスでの編集履歴')
  })

  it('着想カードの移動やグループ編集では原稿の章を dirty にせず、段落カードの追加・削除だけが該当章を dirty にする', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd, ch2.qmd]\n',
      'ch1.qmd': '# 第1章\n\n最初の段落です。\n',
      'ch2.qmd': '# 第2章\n\n二章の段落です。\n',
    })
    const p = await Project.open(m.backend, m.info)
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    p.canvasStore.commit(addCard(addCard(p.canvas, para('cp1', 'ch1.qmd', b1, 0, 0)), idea('ci1', 'メモ', 200, 0)))
    await p.saveAll()
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(p.chapter('ch2.qmd').dirty).toBe(false)

    // 着想カードを移動しても ch1 / ch2 は dirty にならない
    p.canvasStore.commit(moveCards(p.canvas, new Set(['ci1']), 40, 20))
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(p.chapter('ch2.qmd').dirty).toBe(false)

    // グループ追加でも dirty にならない
    p.canvasStore.commit(addGroup(p.canvas, { id: 'g1', title: '枠', x: 0, y: 0, w: 300, h: 200 }))
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(p.chapter('ch2.qmd').dirty).toBe(false)

    // ch2.qmd の段落カードを追加すると ch2.qmd だけが dirty になる
    const b2 = p.chapter('ch2.qmd').doc.child(1).attrs.bid as string
    p.canvasStore.commit(addCard(p.canvas, para('cp2', 'ch2.qmd', b2, 300, 0)))
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(p.chapter('ch2.qmd').dirty).toBe(true)
  })

  it('変換済み段落カードをキャンバスから外しても archivedOrigins に履歴が残り originWordings で引ける', async () => {
    const { p } = await makeProject()
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    const ref: Ref = { file: 'ch1.qmd', block: b1 }
    let i = idea('i1', '最初の案', 0, 0)
    i = editIdeaCard(i, '段落にする直前の案', '2026-12-26T01:00:00Z', true)
    const converted = convertIdeaCard(addCard(emptyCanvas(), i), 'i1', ref, '2026-12-26T02:00:00Z')
    p.canvasStore.commit(converted)

    // カードを外しても originWordings は失われない
    p.canvasStore.removeCardIds(new Set(['i1']))
    expect(p.canvas.cards).toHaveLength(0)
    const wordings = p.originWordings(ref)
    expect(wordings).toHaveLength(2)
    expect(wordings[0].src).toBe('段落にする直前の案')
    expect(wordings[1].src).toBe('最初の案')
  })

  it('壊れた .fude/canvas.json があっても Project.open は原稿を開け、黙って上書きしない', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: '{ broken json',
    })
    const p = await Project.open(m.backend, m.info)
    expect(p.chapter('ch1.qmd').doc.textContent).toContain('本文です。')
    expect(p.canvas).toEqual(emptyCanvas())
    expect(p.canvasLoadError).toBeTruthy()
    await p.saveAll()
    // ユーザーがキャンバスを編集しない限り壊れたファイルは上書きされない
    expect(m.files.get(CANVAS_FILE)).toBe('{ broken json')
  })

  it('canvas.json の readText が I/O エラーで reject しても Project.open は原稿を開け、編集後の保存でも上書きを拒否する', async () => {
    const m = memory(
      {
        '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
        'ch1.qmd': '# 第1章\n\n本文です。\n',
        [CANVAS_FILE]: writeCanvas(addCard(emptyCanvas(), idea('existing', '元のカード'))),
      },
      {
        readText: async (path) => {
          if (path === CANVAS_FILE) throw new Error('EACCES: permission denied')
          return m.files.get(path) ?? null
        },
      },
    )
    const before = m.files.get(CANVAS_FILE)
    const p = await Project.open(m.backend, m.info)
    expect(p.chapter('ch1.qmd').doc.textContent).toContain('本文です。')
    expect(p.canvas).toEqual(emptyCanvas())
    expect(p.canvasLoadError).toContain('EACCES')

    // 原稿を実際に書き換え、キャンバスも編集して saveAll しても、原稿は永続化され canvas.json は上書き拒否される
    p.chapter('ch1.qmd').doc = open('# 第1章\n\n書き換えた本文です。\n').doc
    p.chapter('ch1.qmd').dirty = true
    p.canvasStore.commit(addCard(p.canvas, idea('new1', '新しいカード')))
    await expect(p.saveAll()).rejects.toThrow(CANVAS_FILE)
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(m.files.get('ch1.qmd')).toContain('書き換えた本文です。')
    expect(m.files.get(CANVAS_FILE)).toBe(before)
  })

  it('別章の未保存アンカーを参照している間は project.save(ch1) が共有メタを書き出さず、参照先の章を保存してから書き出す', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd, ch2.qmd]\n',
      'ch1.qmd': '# 第1章\n\n一章の段落です。\n',
      'ch2.qmd': '# 第2章\n\n二章の段落です。\n',
    })
    const p = await Project.open(m.backend, m.info)
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    const b2 = p.chapter('ch2.qmd').doc.child(1).attrs.bid as string

    p.canvasStore.commit(
      addCard(addCard(p.canvas, para('cp1', 'ch1.qmd', b1, 0, 0)), para('cp2', 'ch2.qmd', b2, 240, 0)),
      { version: 1, edges: [{ id: 'e1', from: { file: 'ch1.qmd', block: b1 }, to: { file: 'ch2.qmd', block: b2 }, note: '' }] },
    )
    expect(p.chapter('ch1.qmd').dirty).toBe(true)
    expect(p.chapter('ch2.qmd').dirty).toBe(true)

    // ch1 だけ保存しても ch2 が未保存なので canvas.json / logic.json は書き出されない
    await p.save('ch1.qmd')
    expect(p.chapter('ch1.qmd').dirty).toBe(false)
    expect(m.files.has(CANVAS_FILE)).toBe(false)
    expect(m.files.has('.fude/logic.json')).toBe(false)

    // ch2 を保存すると両方が書き出される
    await p.save('ch2.qmd')
    expect(p.chapter('ch2.qmd').dirty).toBe(false)
    expect(m.files.has(CANVAS_FILE)).toBe(true)
    expect(m.files.has('.fude/logic.json')).toBe(true)
  })

  it('章の上書き保存（force=true）でも外部編集された .fude/canvas.json を潰さず 3-way マージする', async () => {
    const initial = addCard(emptyCanvas(), idea('base', '共通カード', 0, 0))
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initial),
    })
    const p = await Project.open(m.backend, m.info)

    // 外部で ch1.qmd と canvas.json の両方が更新された状態を作る
    m.files.set('ch1.qmd', '# 第1章\n\n外部で変わった本文です。\n')
    const remoteCanvas = addCard(initial, idea('remote', '別端末のカード', 300, 0))
    m.files.set(CANVAS_FILE, writeCanvas(remoteCanvas))

    // ローカルでも章とキャンバスを編集し、章を force=true で上書き保存する
    p.chapter('ch1.qmd').dirty = true
    p.canvasStore.commit(addCard(p.canvas, idea('local', 'ローカルのカード', 100, 100)))
    const saved = await p.save('ch1.qmd', true)
    expect(saved).toBe('saved')

    const merged = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    expect(merged.cards.map((c) => c.id).sort()).toEqual(['base', 'local', 'remote'])
  })

  it('canvas.json の競合リトライは検証済みスナップショットを使い、競合中に追加された未保存章への参照を書き込まない', async () => {
    const initial = addCard(emptyCanvas(), idea('base', '元のカード', 0, 0))
    let firstCanvasWrite = true
    const m = memory(
      {
        '_quarto.yml': 'book:\n  chapters: [ch1.qmd, ch2.qmd]\n',
        'ch1.qmd': '# 第1章\n\n一章です。\n',
        'ch2.qmd': '# 第2章\n\n二章です。\n',
        [CANVAS_FILE]: writeCanvas(initial),
      },
      {
        writeText: async (path, text, expected) => {
          if (path === CANVAS_FILE && firstCanvasWrite) {
            firstCanvasWrite = false
            // 条件付き書き込みが失敗する瞬間に、外部編集とローカルの新しい未保存章参照が同時に起きる
            const remoteCanvas = addCard(initial, idea('remote', '外部カード', 400, 0))
            m.files.set(CANVAS_FILE, writeCanvas(remoteCanvas))
            const b2 = p.chapter('ch2.qmd').doc.child(1).attrs.bid as string
            p.canvasStore.commit(addCard(p.canvas, para('late-p2', 'ch2.qmd', b2, 200, 200)))
            return false
          }
          if ((m.files.get(path) ?? null) !== expected) return false
          m.files.set(path, text)
          return true
        },
      },
    )
    const p = await Project.open(m.backend, m.info)
    p.canvasStore.commit(addCard(p.canvas, idea('local', 'ローカルカード', 100, 0)))

    await p.saveAll()
    // 書き込まれた canvas.json には検証済みスナップショット + remote のみが含まれ、未保存の ch2 参照 (late-p2) は含まれない
    const written = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    expect(written.cards.map((c) => c.id).sort()).toEqual(['base', 'local', 'remote'])
    // 後から追加された ch2 の参照は dirty のまま残る
    expect(p.chapter('ch2.qmd').dirty).toBe(true)
    expect(p.dirty).toBe(true)
  })

  it('canvas.json のリトライ書き込み待機中に追加されたカードも失われず、次の保存で永続化される', async () => {
    const initial = addCard(emptyCanvas(), idea('base', '元のカード', 0, 0))
    let canvasWriteCount = 0
    const m = memory(
      {
        '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
        'ch1.qmd': '# 第1章\n\n本文です。\n',
        [CANVAS_FILE]: writeCanvas(initial),
      },
      {
        writeText: async (path, text, expected) => {
          if (path === CANVAS_FILE) {
            canvasWriteCount += 1
            if (canvasWriteCount === 1) {
              // 1回目の書き込みは外部更新で競合させる
              const remoteCanvas = addCard(initial, idea('remote', '外部カード', 400, 0))
              m.files.set(CANVAS_FILE, writeCanvas(remoteCanvas))
              return false
            }
            if (canvasWriteCount === 2) {
              // 2回目（リトライ）の書き込み待機中にユーザーが別カードを追加する
              p.canvasStore.commit(addCard(p.canvas, idea('during-retry', 'リトライ中のカード', 200, 200)))
            }
          }
          if ((m.files.get(path) ?? null) !== expected) return false
          m.files.set(path, text)
          return true
        },
      },
    )
    const p = await Project.open(m.backend, m.info)
    p.canvasStore.commit(addCard(p.canvas, idea('local', 'ローカルカード', 100, 0)))

    await p.saveAll()
    // リトライ中のカードはメモリ上に残り、dirty かつ Undo 可能のまま
    expect(p.canvas.cards.map((c) => c.id).sort()).toEqual(['base', 'during-retry', 'local', 'remote'])
    expect(p.dirty).toBe(true)
    expect(p.canvasStore.canUndo).toBe(true)

    // 次の保存で during-retry もディスクへ書き込まれる
    await p.saveAll()
    const finalCanvas = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    expect(finalCanvas.cards.map((c) => c.id).sort()).toEqual(['base', 'during-retry', 'local', 'remote'])
    expect(p.dirty).toBe(false)

    // Undo してもリモートで追加された remote カードは消えず、during-retry だけが取り消される
    expect(p.canvasStore.undo()).toBe(true)
    expect(p.canvas.cards.map((c) => c.id).sort()).toEqual(['base', 'local', 'remote'])
    await p.saveAll()
    expect(readCanvas(m.files.get(CANVAS_FILE) ?? null).cards.map((c) => c.id).sort()).toEqual(['base', 'local', 'remote'])

    // さらに Undo しても remote は残ったまま local だけが取り消される
    expect(p.canvasStore.undo()).toBe(true)
    expect(p.canvas.cards.map((c) => c.id).sort()).toEqual(['base', 'remote'])
    await p.saveAll()
    expect(readCanvas(m.files.get(CANVAS_FILE) ?? null).cards.map((c) => c.id).sort()).toEqual(['base', 'remote'])
  })

  it('章の上書き保存（force=true）でも外部編集された .fude/logic.json を潰さず 3-way マージして保存できる', async () => {
    const initialCanvas = addCard(addCard(emptyCanvas(), idea('i1', 'A', 0, 0)), idea('i2', 'B', 200, 0))
    const initialLogic: Logic = { version: 1, edges: [] }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
      [LOGIC_FILE]: writeLogic(initialLogic),
    })
    const p = await Project.open(m.backend, m.info)
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string

    // 外部で ch1.qmd と logic.json（別端末の矢印）が更新される
    m.files.set('ch1.qmd', '# 第1章\n\n外部で変わった本文です。\n')
    const remoteLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-remote', from: canvasRef('i1'), to: canvasRef('i2'), note: '外部の矢印' }],
    }
    m.files.set(LOGIC_FILE, writeLogic(remoteLogic))

    // ローカルでも章と logic を編集し、force=true で章を上書き保存する
    p.chapter('ch1.qmd').doc = open('# 第1章\n\nローカルで書き換えた本文です。\n').doc
    p.chapter('ch1.qmd').dirty = true
    p.canvasStore.commit(p.canvas, {
      version: 1,
      edges: [{ id: 'e-local', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: b1 }, note: 'ローカルの矢印' }],
    })
    const saved = await p.save('ch1.qmd', true)
    expect(saved).toBe('saved')

    const mergedLogic = readLogic(m.files.get(LOGIC_FILE) ?? null)
    expect(mergedLogic.edges.map((e) => e.id).sort()).toEqual(['e-local', 'e-remote'])
  })

  it('ローカルで削除した着想カードへ別端末が矢印を追加しても、保存後の logic.json に孤立した canvasRef 矢印を残さない', async () => {
    const initialCanvas = addCard(addCard(addCard(emptyCanvas(), idea('A', 'A')), idea('B', 'B')), idea('C', 'C'))
    const initialLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-ac', from: canvasRef('A'), to: canvasRef('C'), note: '' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
      [LOGIC_FILE]: writeLogic(initialLogic),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルで A を削除（A→C も消える）
    p.canvasStore.removeCardIds(new Set(['A']))
    // 同時に外部で A→B が追加される
    m.files.set(
      LOGIC_FILE,
      writeLogic({
        version: 1,
        edges: [
          ...initialLogic.edges,
          { id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '外部追加' },
        ],
      }),
    )

    await p.saveAll()
    const savedCanvas = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    const savedLogic = readLogic(m.files.get(LOGIC_FILE) ?? null)
    expect(savedCanvas.cards.map((c) => c.id).sort()).toEqual(['B', 'C'])
    expect(savedLogic.edges).toEqual([])
  })

  it('別端末が新規カード D と矢印 D→B を追加している最中にローカルが別カード A を削除して保存しても、D と D→B は失われない', async () => {
    const initialCanvas = addCard(addCard(addCard(emptyCanvas(), idea('A', 'A')), idea('B', 'B')), idea('C', 'C'))
    const initialLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-ac', from: canvasRef('A'), to: canvasRef('C'), note: '' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
      [LOGIC_FILE]: writeLogic(initialLogic),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルで A を削除（A→C も消える）
    p.canvasStore.removeCardIds(new Set(['A']))
    // 外部端末が新規カード D と矢印 D→B（さらに A→B）を保存済み
    m.files.set(CANVAS_FILE, writeCanvas(addCard(initialCanvas, idea('D', 'D'))))
    m.files.set(
      LOGIC_FILE,
      writeLogic({
        version: 1,
        edges: [
          ...initialLogic.edges,
          { id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '' },
          { id: 'e-db', from: canvasRef('D'), to: canvasRef('B'), note: '新規' },
        ],
      }),
    )

    await p.saveAll()
    const savedCanvas = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    const savedLogic = readLogic(m.files.get(LOGIC_FILE) ?? null)
    expect(savedCanvas.cards.map((c) => c.id).sort()).toEqual(['B', 'C', 'D'])
    // ローカル削除が確定した A→B は除去され、新規カード D→B は保持される
    expect(savedLogic.edges.map((e) => e.id)).toEqual(['e-db'])
  })

  it('refreshSharedMeta で新規カード D より先に logic.json（D→B）が読まれても矢印を消さず、後続の canvas.json 到着後に両方揃う', async () => {
    const initialCanvas = addCard(emptyCanvas(), idea('B', 'B'))
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
      [LOGIC_FILE]: writeLogic({ version: 1, edges: [] }),
    })
    const p = await Project.open(m.backend, m.info)

    // 先に logic.json だけ更新される（まだ canvas.json に D は無い）
    m.files.set(
      LOGIC_FILE,
      writeLogic({ version: 1, edges: [{ id: 'e-db', from: canvasRef('D'), to: canvasRef('B'), note: '' }] }),
    )
    await p.refreshSharedMeta()
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-db'])
    expect(p.dirty).toBe(false)

    // 続けて canvas.json に D が届く
    m.files.set(CANVAS_FILE, writeCanvas(addCard(initialCanvas, idea('D', 'D'))))
    await p.refreshSharedMeta()
    expect(p.canvas.cards.map((c) => c.id).sort()).toEqual(['B', 'D'])
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-db'])
    expect(p.dirty).toBe(false)
  })

  it('ローカルで矢印の注釈を編集中に別端末がカード A と矢印 A→B を削除し refreshSharedMeta 後に保存しても、孤立矢印が残らない', async () => {
    const initialCanvas = addCard(addCard(emptyCanvas(), idea('A', 'A')), idea('B', 'B'))
    const initialLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '元の注釈' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
      [LOGIC_FILE]: writeLogic(initialLogic),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルで矢印 A→B の注釈だけ編集（logicDirty = true, canvasDirty = false）
    p.setEdge('e-ab', '手元の注釈')
    // 別端末がカード A と矢印 A→B を削除
    m.files.set(CANVAS_FILE, writeCanvas(addCard(emptyCanvas(), idea('B', 'B'))))
    m.files.set(LOGIC_FILE, writeLogic({ version: 1, edges: [] }))

    // refreshSharedMeta で canvasDisk が更新されたあとに saveAll しても、A→B は除去される
    await p.refreshSharedMeta()
    await p.saveAll()
    const savedCanvas = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    const savedLogic = readLogic(m.files.get(LOGIC_FILE) ?? null)
    expect(savedCanvas.cards.map((c) => c.id)).toEqual(['B'])
    expect(savedLogic.edges).toEqual([])
    expect(p.logic.edges).toEqual([])
    expect(p.dirty).toBe(false)
  })

  it('ローカルがカード A を削除し、別端末が A を編集しつつ矢印 A→B を追加した場合、saveAll で A と矢印 A→B の両方が残る', async () => {
    // ベースには A, B と無関係な別カード C（A→C）を置き、ローカル削除で canvas・logic 両方を dirty にする
    const baseCanvas = addCard(addCard(addCard(emptyCanvas(), idea('A', '元のA')), idea('B', 'B')), idea('C', 'C'))
    const baseLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-ac', from: canvasRef('A'), to: canvasRef('C'), note: '' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(baseCanvas),
      [LOGIC_FILE]: writeLogic(baseLogic),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルで A を削除（canvasDirty = true, logicDirty = true）
    p.canvasStore.removeCardIds(new Set(['A']))
    // 別端末が A の本文を編集し、さらに矢印 A→B を追加
    const remoteCanvas = {
      ...baseCanvas,
      cards: baseCanvas.cards.map((c) => (c.id === 'A' && c.kind === 'idea' ? { ...c, text: '別端末で更新したA' } : c)),
    }
    m.files.set(CANVAS_FILE, writeCanvas(remoteCanvas))
    m.files.set(
      LOGIC_FILE,
      writeLogic({
        version: 1,
        edges: [
          ...baseLogic.edges,
          { id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '別端末の矢印' },
        ],
      }),
    )

    await p.saveAll()
    const savedCanvas = readCanvas(m.files.get(CANVAS_FILE) ?? null)
    const savedLogic = readLogic(m.files.get(LOGIC_FILE) ?? null)
    expect(savedCanvas.cards.find((c) => c.id === 'A')).toMatchObject({ kind: 'idea', text: '別端末で更新したA' })
    expect(savedLogic.edges.map((e) => e.id)).toEqual(['e-ab'])
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-ab'])
    expect(p.dirty).toBe(false)
  })

  it('ローカルがカード C を移動し別端末がカード A を削除した状態で putCanvas が競合マージしても、A に繋がる孤立矢印を除去する', async () => {
    const baseCanvas = addCard(addCard(addCard(emptyCanvas(), idea('A', 'A')), idea('B', 'B')), idea('C', 'C'))
    const baseLogic: Logic = {
      version: 1,
      edges: [{ id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '' }],
    }
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(baseCanvas),
      [LOGIC_FILE]: writeLogic(baseLogic),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルは C を移動するだけ（canvasDirty = true, logicDirty = false）
    p.canvasStore.commit(moveCards(p.canvas, new Set(['C']), 40, 20))
    // 別端末が A を削除した canvas.json を先に書き込んでいる
    m.files.set(CANVAS_FILE, writeCanvas(removeCards(baseCanvas, new Set(['A']))))

    await p.saveAll()
    expect(p.canvas.cards.map((c) => c.id).sort()).toEqual(['B', 'C'])
    // writeSharedMeta が canvas → logic 順で整合し、同じ saveAll 呼び出し内で logic.json の孤立矢印 A→B まで除去する
    expect(p.logic.edges).toEqual([])
    expect(readLogic(m.files.get(LOGIC_FILE) ?? null).edges).toEqual([])
    expect(p.dirty).toBe(false)
  })

  it('別章の未保存メモカードを参照している間は project.save(ch1) が canvas.json を書き出さず、参照先の章を保存してから書き出す', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd, ch2.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文1。\n',
      'ch2.qmd': '# 第2章\n\n本文2。\n',
    })
    const p = await Project.open(m.backend, m.info)
    const ch2 = p.chapter('ch2.qmd')
    const b2 = ch2.doc.firstChild!.attrs.bid as string
    // ch2 に未保存のメモを追加してキャンバスに置く（ch2 は未保存）
    const noteId = 'note-unsaved'
    ch2.sidecar.notes.push({ id: noteId, block: b2, quote: null, body: '未保存メモ', created: '2026-12-30T00:00:00Z' })
    p.touch('ch2.qmd')
    p.canvasStore.commit(addCard(p.canvas, { id: 'n1', kind: 'note', x: 0, y: 0, file: 'ch2.qmd', noteId }))

    // ch1 を変更して ch1 だけ保存しても、ch2 の未保存メモを参照する canvas.json はまだ書き出さない
    p.touch('ch1.qmd')
    await p.save('ch1.qmd')
    expect(m.files.has(CANVAS_FILE)).toBe(false)

    // ch2 を保存すれば canvas.json も書き出される
    await p.save('ch2.qmd')
    expect(readCanvas(m.files.get(CANVAS_FILE) ?? null).cards.map((c) => c.id)).toEqual(['n1'])
    expect(p.dirty).toBe(false)
  })

  it('readCanvas は不正なカード・グループ・辺の必須フィールド欠損を拒否する', () => {
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [{ id: 'i1', kind: 'idea', x: 0, y: 0 }], edges: [], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [{ id: 'n1', kind: 'note', x: 0, y: 0, file: 'ch1.qmd' }], edges: [], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [{ id: 'f1', kind: 'figure', x: 0, y: 0, src: 'a.png', ref: { file: 'ch1.qmd' } }], edges: [], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [], edges: [{ id: 'e1', from: 'a', to: 'b' }], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [], edges: [], groups: [{ id: 'g1', x: 0, y: 0, w: 100, h: 100 }] }))).toThrow()
    // 0以下の幅・高さや不正な dir / tone / history も拒否する
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [{ id: 'i1', kind: 'idea', x: 0, y: 0, w: -10, text: 'x' }], edges: [], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [{ id: 'i1', kind: 'idea', x: 0, y: 0, text: 'x', history: 'bad' }], edges: [], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [], edges: [{ id: 'e1', from: 'a', to: 'b', label: '', dir: 'invalid' }], groups: [] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [], edges: [], groups: [{ id: 'g1', title: 'G', x: 0, y: 0, w: 0, h: 100 }] }))).toThrow()
    expect(() => readCanvas(JSON.stringify({ version: 1, cards: [], edges: [], groups: [{ id: 'g1', title: 'G', x: 0, y: 0, w: 100, h: 100, tone: 'neon' }] }))).toThrow()
  })

  it('Project.title はキャンバスファイルに対して内部パスではなく「キャンバス」を返す', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
    })
    const p = await Project.open(m.backend, m.info)
    expect(p.title(CANVAS_FILE)).toBe('キャンバス')
  })

  it('ローカルでカード A を削除して canvas.json を保存した後に別端末の logic.json（A→B と未到着 D→B）を refreshLogic しても、A→B だけ除去され D→B は残る', async () => {
    const baseCanvas = addCard(addCard(emptyCanvas(), idea('A', 'A')), idea('B', 'B'))
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n本文です。\n',
      [CANVAS_FILE]: writeCanvas(baseCanvas),
      [LOGIC_FILE]: writeLogic({ version: 1, edges: [] }),
    })
    const p = await Project.open(m.backend, m.info)

    // ローカルで A を削除（矢印が無いので canvasDirty のみ）してそのまま保存
    p.canvasStore.removeCardIds(new Set(['A']))
    await p.saveAll()
    expect(p.dirty).toBe(false)

    // 遅れて別端末の logic.json に A→B（削除済み）と D→B（未到着の新規カード）が届く
    m.files.set(
      LOGIC_FILE,
      writeLogic({
        version: 1,
        edges: [
          { id: 'e-ab', from: canvasRef('A'), to: canvasRef('B'), note: '' },
          { id: 'e-db', from: canvasRef('D'), to: canvasRef('B'), note: '新規' },
        ],
      }),
    )
    await p.refreshLogic()
    expect(p.logic.edges.map((e) => e.id)).toEqual(['e-db'])
    expect(p.dirty).toBe(true)
  })

  it('putLogic のリベースは各 Undo スナップショット自身のキャンバスで整合し、変換前の着想エンドポイントを保ったままリモート注釈を反映する', async () => {
    const initialCanvas = addCard(emptyCanvas(), idea('i1', '元の着想'))
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n一段落目。\n\n二段落目。\n',
      [CANVAS_FILE]: writeCanvas(initialCanvas),
    })
    const p = await Project.open(m.backend, m.info)
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    const b2 = p.chapter('ch1.qmd').doc.child(2).attrs.bid as string

    // 初期状態として i1 → b2 の論理矢印を保存しておく
    const initialLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: b2 }, note: '元の注釈' }],
    }
    p.canvasStore.commit(p.canvas, initialLogic)
    await p.saveAll()
    p.canvasStore.reset()

    // ローカルで i1 を b1 へ変換し、論理矢印も b1 → b2 に付け替える
    const convertedCanvas = convertIdeaCard(p.canvas, 'i1', { file: 'ch1.qmd', block: b1 }, '2026-12-28T00:00:00Z')
    const convertedLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: { file: 'ch1.qmd', block: b1 }, to: { file: 'ch1.qmd', block: b2 }, note: '元の注釈' }],
    }
    p.canvasStore.commit(convertedCanvas, convertedLogic)

    // 同時に外部で e1 の注釈が更新される
    m.files.set(
      LOGIC_FILE,
      writeLogic({
        version: 1,
        edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: b2 }, note: '外部の注釈' }],
      }),
    )

    await p.saveAll()
    // Undo すると変換前の着想カード i1 とともに、矢印の始点も canvasRef('i1') に戻りつつ外部注釈を保持する
    expect(p.canvasStore.undo()).toBe(true)
    expect(p.canvas.cards.find((c) => c.id === 'i1')?.kind).toBe('idea')
    expect(p.logic.edges).toHaveLength(1)
    expect(p.logic.edges[0].from).toEqual(canvasRef('i1'))
    expect(p.logic.edges[0].note).toContain('外部の注釈')
  })

  it('refreshSharedMeta は canvas.json と logic.json を同時世代で読み込み、変換取り消し後の矢印を古いキャンバスで誤書き換えしない', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [ch1.qmd]\n',
      'ch1.qmd': '# 第1章\n\n一段落目。\n\n二段落目。\n',
    })
    const p = await Project.open(m.backend, m.info)
    const b1 = p.chapter('ch1.qmd').doc.child(1).attrs.bid as string
    const b2 = p.chapter('ch1.qmd').doc.child(2).attrs.bid as string

    // 受信側は変換済み段落カード i1 → b1 と矢印 b1 → b2 を持っている
    const convertedCanvas = convertIdeaCard(addCard(emptyCanvas(), idea('i1', '着想')), 'i1', { file: 'ch1.qmd', block: b1 }, '2026-12-28T00:00:00Z')
    const convertedLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: { file: 'ch1.qmd', block: b1 }, to: { file: 'ch1.qmd', block: b2 }, note: '' }],
    }
    p.canvasStore.commit(convertedCanvas, convertedLogic)
    await p.saveAll()

    // ディスク側で変換が取り消され、着想カード i1 と矢印 canvasRef('i1') → b2 に戻った
    m.files.set(CANVAS_FILE, writeCanvas(addCard(emptyCanvas(), idea('i1', '着想'))))
    m.files.set(
      LOGIC_FILE,
      writeLogic({ version: 1, edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: b2 }, note: '' }] }),
    )

    await p.refreshSharedMeta()
    expect(p.canvas.cards.find((c) => c.id === 'i1')?.kind).toBe('idea')
    expect(p.logic.edges[0].from).toEqual(canvasRef('i1'))
    expect(p.dirty).toBe(false)
  })
})

describe('思考のキャンバス: コミット整合性ガード', () => {
  const emptyLogic: Logic = { version: 1, edges: [] }
  const runGuard = (
    overrides: Partial<Parameters<typeof validateCanvasLogicCommit>[0]> & {
      headSidecars?: Record<string, Sidecar>
    },
  ) => {
    const { headSidecars = {}, ...rest } = overrides
    return validateCanvasLogicCommit({
      includeCanvas: true,
      includeLogic: false,
      includedMeta: new Set(),
      excludedChapters: new Set(),
      headCanvas: emptyCanvas(),
      nextCanvas: emptyCanvas(),
      headLogic: emptyLogic,
      nextLogic: emptyLogic,
      sidecarPath,
      readHeadSidecar: async (ch) => headSidecars[ch] ?? emptySidecar(),
      titleOf: (ch) => ch,
      ...rest,
    })
  }

  it('HEAD の時点ですでに孤立していたメモ・根拠カードがあっても、他のカード移動のコミットを許す', async () => {
    const orphanNote: NoteCard = { id: 'n1', kind: 'note', x: 0, y: 0, file: 'ch1.qmd', noteId: 'deleted-note', snapshot: '消えたメモ' }
    const orphanSrc: SourceCard = { id: 's1', kind: 'source', x: 100, y: 0, source: 'sources/a.pdf', file: 'ch1.qmd', evidenceId: 'deleted-ev', snapshot: '消えた根拠' }
    const headCanvas = addCard(addCard(emptyCanvas(), orphanNote), orphanSrc)
    const nextCanvas = moveCards(headCanvas, new Set(['n1']), 50, 50)
    const err = await runGuard({ headCanvas, nextCanvas })
    expect(err).toBeNull()
  })

  it('新しく追加したメモ・根拠カードや段落カードでサイドカーが外れている場合は拒否する', async () => {
    const newNote: NoteCard = { id: 'n1', kind: 'note', x: 0, y: 0, file: 'ch1.qmd', noteId: 'note-new', snapshot: '新規メモ' }
    const errUncheckedMeta = await runGuard({ nextCanvas: addCard(emptyCanvas(), newNote) })
    expect(errUncheckedMeta).toContain('メモ・論理関係')

    const errExcludedCh = await runGuard({
      nextCanvas: addCard(emptyCanvas(), newNote),
      excludedChapters: new Set(['ch1.qmd']),
    })
    expect(errExcludedCh).toContain('ch1.qmd')

    const linkedFig: FigureCard = {
      id: 'fig1',
      kind: 'figure',
      x: 0,
      y: 0,
      src: 'figures/a.svg',
      ref: { file: 'ch1.qmd', block: 'b-fig' },
    }
    const errFig = await runGuard({ nextCanvas: addCard(emptyCanvas(), linkedFig) })
    expect(errFig).toContain('メモ・論理関係')
  })

  it('変換後にカードを外して archivedOrigins だけ残っている場合も、参照先サイドカーが無ければ拒否する', async () => {
    const nextCanvas = {
      ...emptyCanvas(),
      archivedOrigins: {
        'ch1.qmd#b-new': { text: '元の着想', history: [], convertedAt: '2026-12-28T00:00:00Z' },
      },
    }
    const err = await runGuard({ nextCanvas, excludedChapters: new Set(['ch1.qmd']) })
    expect(err).toContain('ch1.qmd')
  })

  it('削除した着想カードを結ぶ論理関係が HEAD に残るのにメモ・論理関係を外した場合は拒否する', async () => {
    const headCanvas = addCard(emptyCanvas(), idea('i1', '着想'))
    const headLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: 'b1' }, note: '' }],
    }
    const err = await runGuard({
      includeCanvas: true,
      includeLogic: false,
      headCanvas,
      nextCanvas: emptyCanvas(),
      headLogic,
      nextLogic: headLogic,
    })
    expect(err).toContain('メモ・論理関係')
  })

  it('HEAD に既存の着想カードを結ぶ論理関係だけを編集してキャンバスを外した場合は許可する', async () => {
    const headCanvas = addCard(emptyCanvas(), idea('i1', '着想'))
    const headLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: 'b1' }, note: '前' }],
    }
    const nextLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: canvasRef('i1'), to: { file: 'ch1.qmd', block: 'b1' }, note: '後' }],
    }
    const err = await runGuard({
      includeCanvas: false,
      includeLogic: true,
      includedMeta: new Set([LOGIC_FILE]),
      headCanvas,
      nextCanvas: headCanvas,
      headLogic,
      nextLogic,
    })
    expect(err).toBeNull()
  })

  it('キャンバス未選択の論理関係コミットは、未選択のキャンバス変更に引きずられず許可される', async () => {
    const headSidecar = emptySidecar()
    headSidecar.anchors['b1'] = { type: 'paragraph', text: '段落1', label: '', at: 0 }
    headSidecar.anchors['b2'] = { type: 'paragraph', text: '段落2', label: '', at: 1 }
    const nextLogic: Logic = {
      version: 1,
      edges: [{ id: 'e1', from: { file: 'ch1.qmd', block: 'b1' }, to: { file: 'ch1.qmd', block: 'b2' }, note: '' }],
    }
    const err = await runGuard({
      includeCanvas: false,
      includeLogic: true,
      includedMeta: new Set([LOGIC_FILE]),
      excludedChapters: new Set(['ch2.qmd']),
      headCanvas: emptyCanvas(),
      nextCanvas: emptyCanvas(),
      headLogic: emptyLogic,
      nextLogic,
      headSidecars: { 'ch1.qmd': headSidecar },
    })
    expect(err).toBeNull()
  })
})
