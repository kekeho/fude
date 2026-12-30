import { t } from '../i18n'
import { CANVAS_FILE, canvasRef, isCanvasRef, refKey, toRef, type Logic, type Ref } from '../logic/graph'

export { CANVAS_FILE, canvasRef, isCanvasRef }

export type GroupTone = 'default' | 'accent' | 'evidence' | 'note' | 'todo'

export interface IdeaRevision {
  text: string
  at: string
}

/** 着想カードから段落に変換したとき、元の表現を引き継ぐための記録。 */
export interface CardOrigin {
  text: string
  history?: IdeaRevision[]
  convertedAt: string
}

export interface IdeaCard {
  id: string
  kind: 'idea'
  x: number
  y: number
  w?: number
  h?: number
  text: string
  /** 着想段階での編集履歴。段落に変換したあと、過去の表現へ引き継ぐ。 */
  history?: IdeaRevision[]
  created: string
  updated?: string
}

export interface ParagraphCard {
  id: string
  kind: 'paragraph'
  x: number
  y: number
  w?: number
  h?: number
  ref: Ref
  /** 段落が見つからなくなったときに表示する最後の本文。 */
  snapshot?: string
  /** 着想カードから段落に変換された場合の、変換前の記録。 */
  origin?: CardOrigin
}

export interface FigureCard {
  id: string
  kind: 'figure'
  x: number
  y: number
  w?: number
  h?: number
  /** 原稿内の図ブロックを指す場合のみ設定。キャンバス上の未配置図なら undefined。 */
  ref?: Ref
  /** `figures/...` または `sources/...` の相対パス。 */
  src: string
  caption?: string
}

export interface NoteCard {
  id: string
  kind: 'note'
  x: number
  y: number
  w?: number
  h?: number
  file: string
  noteId: string
  /** メモが見つからなくなったときに表示する最後の本文。 */
  snapshot?: string
}

export interface SourceCard {
  id: string
  kind: 'source'
  x: number
  y: number
  w?: number
  h?: number
  /** `sources/...` の相対パス。 */
  source: string
  /** 特定の根拠リンクを指す場合のみ設定。 */
  file?: string
  evidenceId?: string
  /** 資料や根拠が見つからなくなったときの表示用。 */
  snapshot?: string
}

export type CanvasCard = IdeaCard | ParagraphCard | FigureCard | NoteCard | SourceCard

/** 論理関係（前提→帰結）ではない、緩やかな関連線。 */
export interface LooseEdge {
  id: string
  /** CanvasCard.id */
  from: string
  /** CanvasCard.id */
  to: string
  dir?: 'none' | 'forward' | 'both'
  label: string
}

/** 名前付きのグループ枠。内包判定は矩形包含で行う。 */
export interface CanvasGroup {
  id: string
  title: string
  x: number
  y: number
  w: number
  h: number
  tone?: GroupTone
}

export interface CanvasViewport {
  x: number
  y: number
  zoom: number
}

export interface CanvasData {
  version: 1
  cards: CanvasCard[]
  edges: LooseEdge[]
  groups: CanvasGroup[]
  /** キャンバスから外された変換済み段落カードの origin 履歴（refKey → CardOrigin）。 */
  archivedOrigins?: Record<string, CardOrigin>
}

export const DEFAULT_CARD_W = 240
export const DEFAULT_CARD_H = 96

export const emptyCanvas = (): CanvasData => ({ version: 1, cards: [], edges: [], groups: [] })

export const isCanvasEmpty = (c: CanvasData) =>
  !c.cards.length && !c.edges.length && !c.groups.length && !Object.keys(c.archivedOrigins ?? {}).length

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isOptPosNum = (v: unknown): boolean => v === undefined || (isFiniteNum(v) && v > 0)
const CARD_KINDS = new Set(['idea', 'paragraph', 'figure', 'note', 'source'])
const EDGE_DIRS = new Set(['forward', 'both', 'none'])
const GROUP_TONES = new Set(['default', 'accent', 'evidence', 'note', 'todo'])

function assertRevisions(rev: unknown) {
  if (rev === undefined) return
  if (!Array.isArray(rev)) throw new Error('Invalid history array')
  for (const h of rev) {
    if (!isRecord(h) || typeof h.text !== 'string' || typeof h.at !== 'string') {
      throw new Error('Invalid history entry')
    }
  }
}

function assertOrigin(o: unknown) {
  if (!isRecord(o) || typeof o.text !== 'string' || typeof o.convertedAt !== 'string') {
    throw new Error('Invalid card origin entry')
  }
  assertRevisions(o.history)
}

function assertCanvasData(data: unknown): asserts data is Partial<CanvasData> & { version: 1 } {
  if (!isRecord(data)) throw new Error('Invalid canvas data')
  if (data.version !== 1) throw new Error(t('対応していないバージョンのキャンバスデータです: {version}', { version: String(data.version) }))
  if (data.cards !== undefined) {
    if (!Array.isArray(data.cards)) throw new Error('Invalid canvas cards')
    for (const c of data.cards) {
      if (
        !isRecord(c) ||
        typeof c.id !== 'string' ||
        typeof c.kind !== 'string' ||
        !CARD_KINDS.has(c.kind) ||
        !isFiniteNum(c.x) ||
        !isFiniteNum(c.y) ||
        !isOptPosNum(c.w) ||
        !isOptPosNum(c.h)
      ) {
        throw new Error('Invalid canvas card entry')
      }
      if (c.kind === 'idea') {
        if (typeof c.text !== 'string') throw new Error('Invalid idea card text')
        assertRevisions(c.history)
      }
      if (c.kind === 'paragraph') {
        if (!isRecord(c.ref) || typeof c.ref.file !== 'string' || typeof c.ref.block !== 'string') {
          throw new Error('Invalid paragraph card ref')
        }
        if (c.origin !== undefined) assertOrigin(c.origin)
      }
      if (
        c.kind === 'figure' &&
        (typeof c.src !== 'string' ||
          (c.ref !== undefined && (!isRecord(c.ref) || typeof c.ref.file !== 'string' || typeof c.ref.block !== 'string')))
      ) {
        throw new Error('Invalid figure card entry')
      }
      if (c.kind === 'note' && (typeof c.file !== 'string' || typeof c.noteId !== 'string')) {
        throw new Error('Invalid note card entry')
      }
      if (
        c.kind === 'source' &&
        (typeof c.source !== 'string' ||
          (c.file !== undefined && typeof c.file !== 'string') ||
          (c.evidenceId !== undefined && typeof c.evidenceId !== 'string'))
      ) {
        throw new Error('Invalid source card entry')
      }
    }
  }
  if (data.edges !== undefined) {
    if (!Array.isArray(data.edges)) throw new Error('Invalid canvas edges')
    for (const e of data.edges) {
      if (
        !isRecord(e) ||
        typeof e.id !== 'string' ||
        typeof e.from !== 'string' ||
        typeof e.to !== 'string' ||
        typeof e.label !== 'string' ||
        (e.dir !== undefined && (typeof e.dir !== 'string' || !EDGE_DIRS.has(e.dir)))
      ) {
        throw new Error('Invalid canvas edge entry')
      }
    }
  }
  if (data.groups !== undefined) {
    if (!Array.isArray(data.groups)) throw new Error('Invalid canvas groups')
    for (const g of data.groups) {
      if (
        !isRecord(g) ||
        typeof g.id !== 'string' ||
        typeof g.title !== 'string' ||
        !isFiniteNum(g.x) ||
        !isFiniteNum(g.y) ||
        !isFiniteNum(g.w) ||
        g.w <= 0 ||
        !isFiniteNum(g.h) ||
        g.h <= 0 ||
        (g.tone !== undefined && (typeof g.tone !== 'string' || !GROUP_TONES.has(g.tone)))
      ) {
        throw new Error('Invalid canvas group entry')
      }
    }
  }
  if (data.archivedOrigins !== undefined) {
    if (!isRecord(data.archivedOrigins)) throw new Error('Invalid archivedOrigins')
    for (const o of Object.values(data.archivedOrigins)) assertOrigin(o)
  }
}

export function readCanvas(text: string | null): CanvasData {
  if (!text?.trim()) return emptyCanvas()
  const data: unknown = JSON.parse(text)
  assertCanvasData(data)
  const archived = data.archivedOrigins as Record<string, CardOrigin> | undefined
  return {
    version: 1,
    cards: Array.isArray(data.cards) ? data.cards : [],
    edges: Array.isArray(data.edges) ? data.edges : [],
    groups: Array.isArray(data.groups) ? data.groups : [],
    ...(archived && Object.keys(archived).length ? { archivedOrigins: archived } : {}),
  }
}

/** 2つの CardOrigin を履歴を失わず統合する。 */
export function mergeOrigin(a?: CardOrigin, b?: CardOrigin): CardOrigin | undefined {
  if (!a) return b
  if (!b) return a
  const primary = a.convertedAt <= b.convertedAt ? a : b
  const other = primary === a ? b : a
  const all: IdeaRevision[] = [
    ...(a.history ?? []),
    ...(b.history ?? []),
    ...(other.text.trim() && other.text !== primary.text ? [{ text: other.text, at: other.convertedAt }] : []),
  ]
  all.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.text < y.text ? -1 : x.text > y.text ? 1 : 0))
  const history: IdeaRevision[] = []
  for (const h of all) {
    if (h.text.trim() && h.text !== primary.text && !history.some((x) => x.text === h.text)) history.push(h)
  }
  return { ...primary, ...(history.length ? { history } : {}) }
}

export const writeCanvas = (c: CanvasData) => `${JSON.stringify(c, null, 2)}\n`

/** `archivedOrigins` のキー（`file#block`）を安全に `Ref` へ戻す。不正な形式なら null。 */
export function archivedKeyToRef(key: string): Ref | null {
  const sep = key.lastIndexOf('#')
  if (sep <= 0 || sep + 1 >= key.length) return null
  return toRef(key)
}

/** 論理グラフ（logic.json）上でこのカードが対応する Ref。メモや未配置の図は null。 */
export function cardRef(card: CanvasCard): Ref | null {
  if (card.kind === 'idea') return canvasRef(card.id)
  if (card.kind === 'paragraph') return card.ref
  if (card.kind === 'figure') return card.ref ?? null
  return null
}

export const blockTargetKey = (kind: 'paragraph' | 'figure', ref: Ref) => `${kind === 'figure' ? 'f' : 'p'}:${refKey(ref)}`
export const noteTargetKey = (file: string, noteId: string) => `n:${file}#${noteId}`
export const evidenceTargetKey = (evidenceId: string) => `s:ev:${evidenceId}`
export const sourceFileTargetKey = (source: string) => `s:file:${source}`

/**
 * リンク付きカードが指す対象の一意キー（配置時の重複防止および 3-way マージ時の重複統合で共有する単一の定義）。
 * 着想カード（idea）や原稿未配置の図（ref のない figure）は固有対象を持たないため null を返す。
 */
export function cardTargetKey(card: CanvasCard): string | null {
  if (card.kind === 'paragraph') return blockTargetKey('paragraph', card.ref)
  if (card.kind === 'figure' && card.ref) return blockTargetKey('figure', card.ref)
  if (card.kind === 'note') return noteTargetKey(card.file, card.noteId)
  if (card.kind === 'source') return card.evidenceId ? evidenceTargetKey(card.evidenceId) : sourceFileTargetKey(card.source)
  return null
}

/** 指定した対象キー（`cardTargetKey`）を持つカードを探す。 */
export function findCardByTarget(canvas: CanvasData, targetKey: string): CanvasCard | undefined {
  return canvas.cards.find((c) => cardTargetKey(c) === targetKey)
}

/** 指定した Ref を持つカードを探す（paragraph / ref 付き figure / idea 共通）。 */
export function findCardByRef(canvas: CanvasData, ref: Ref): CanvasCard | undefined {
  const key = refKey(ref)
  return canvas.cards.find((c) => {
    const r = cardRef(c)
    return r !== null && refKey(r) === key
  })
}

export interface CanvasSidecarDeps {
  /** 章パス → 参照されているブロック ID 集合（paragraph / figure.ref / archivedOrigins / logic.edges） */
  blocks: Map<string, Set<string>>
  /** 章パス → 参照されているメモ ID 集合（note カード） */
  notes: Map<string, Set<string>>
  /** 章パス → 参照されている根拠 ID 集合（evidenceId 付き source カード） */
  evidence: Map<string, Set<string>>
  /** 上記いずれかで参照されている章ファイルパス全体（CANVAS_FILE は含まない） */
  files: Set<string>
}

/**
 * キャンバスと論理関係が参照している章サイドカー要素（ブロック・メモ・根拠）を一括収集する。
 * 保存順序ガード（Project.hasPendingRefs / anchorsFor）と部分コミット検証（commitGuard）の単一の根拠とする。
 */
export function collectCanvasDeps(canvas: CanvasData | null, logic: Logic | null): CanvasSidecarDeps {
  const blocks = new Map<string, Set<string>>()
  const notes = new Map<string, Set<string>>()
  const evidence = new Map<string, Set<string>>()
  const files = new Set<string>()
  const add = (map: Map<string, Set<string>>, file: string, id: string) => {
    if (!file || file === CANVAS_FILE) return
    let s = map.get(file)
    if (!s) map.set(file, (s = new Set()))
    s.add(id)
    files.add(file)
  }
  if (canvas) {
    for (const card of canvas.cards) {
      if (card.kind === 'paragraph') add(blocks, card.ref.file, card.ref.block)
      else if (card.kind === 'figure' && card.ref) add(blocks, card.ref.file, card.ref.block)
      else if (card.kind === 'note') add(notes, card.file, card.noteId)
      else if (card.kind === 'source' && card.file && card.evidenceId) add(evidence, card.file, card.evidenceId)
    }
    for (const key of Object.keys(canvas.archivedOrigins ?? {})) {
      const ref = archivedKeyToRef(key)
      if (ref) add(blocks, ref.file, ref.block)
    }
  }
  if (logic) {
    for (const e of logic.edges) {
      if (!isCanvasRef(e.from)) add(blocks, e.from.file, e.from.block)
      if (!isCanvasRef(e.to)) add(blocks, e.to.file, e.to.block)
    }
  }
  return { blocks, notes, evidence, files }
}

function resolvePlacementPos(canvas: CanvasData, at?: { x: number; y: number }): { x: number; y: number } {
  if (at) return { x: Math.round(at.x), y: Math.round(at.y) }
  const offset = (canvas.cards.length % 5) * 24
  return { x: 80 + offset, y: 80 + offset }
}

export interface PlaceCardResult {
  cardId: string
  canvas: CanvasData
  added: boolean
}

/** 段落カードをキャンバスに置く（すでにあればその ID を返す）。 */
export function placeParagraphCard(
  canvas: CanvasData,
  ref: Ref,
  snapshot: string,
  newCardId: string,
  at?: { x: number; y: number },
): PlaceCardResult {
  const existing = findCardByRef(canvas, ref)
  if (existing) return { cardId: existing.id, canvas, added: false }
  const pos = resolvePlacementPos(canvas, at)
  const card: ParagraphCard = {
    id: newCardId,
    kind: 'paragraph',
    ...pos,
    w: DEFAULT_CARD_W,
    ref,
    snapshot,
  }
  return { cardId: newCardId, canvas: addCard(canvas, card), added: true }
}

/** 原稿の図カードをキャンバスに置く（すでにあればその ID を返す）。 */
export function placeFigureCard(
  canvas: CanvasData,
  ref: Ref,
  src: string,
  caption: string,
  newCardId: string,
  at?: { x: number; y: number },
): PlaceCardResult {
  const existing = findCardByRef(canvas, ref)
  if (existing) return { cardId: existing.id, canvas, added: false }
  const pos = resolvePlacementPos(canvas, at)
  const card: FigureCard = {
    id: newCardId,
    kind: 'figure',
    ...pos,
    w: DEFAULT_CARD_W,
    ref,
    src,
    ...(caption ? { caption } : {}),
  }
  return { cardId: newCardId, canvas: addCard(canvas, card), added: true }
}

/** メモカードをキャンバスに置く（すでにあればその ID を返す）。 */
export function placeNoteCard(
  canvas: CanvasData,
  file: string,
  noteId: string,
  snapshot: string,
  newCardId: string,
  at?: { x: number; y: number },
): PlaceCardResult {
  const existing = findCardByTarget(canvas, noteTargetKey(file, noteId))
  if (existing) return { cardId: existing.id, canvas, added: false }
  const pos = resolvePlacementPos(canvas, at)
  const card: NoteCard = {
    id: newCardId,
    kind: 'note',
    ...pos,
    w: DEFAULT_CARD_W,
    file,
    noteId,
    snapshot,
  }
  return { cardId: newCardId, canvas: addCard(canvas, card), added: true }
}

/** 資料ファイル全体のカードをキャンバスに置く（すでにあればその ID を返す）。 */
export function placeSourceFileCard(
  canvas: CanvasData,
  source: string,
  newCardId: string,
  at?: { x: number; y: number },
): PlaceCardResult {
  const existing = findCardByTarget(canvas, sourceFileTargetKey(source))
  if (existing) return { cardId: existing.id, canvas, added: false }
  const pos = resolvePlacementPos(canvas, at)
  const card: SourceCard = {
    id: newCardId,
    kind: 'source',
    ...pos,
    w: DEFAULT_CARD_W,
    source,
  }
  return { cardId: newCardId, canvas: addCard(canvas, card), added: true }
}

/** 特定の根拠リンク（evidence）を指す資料カードをキャンバスに置く（すでにあればその ID を返す）。 */
export function placeEvidenceCard(
  canvas: CanvasData,
  file: string,
  evidenceId: string,
  source: string,
  snapshot: string,
  newCardId: string,
  at?: { x: number; y: number },
): PlaceCardResult {
  const existing = findCardByTarget(canvas, evidenceTargetKey(evidenceId))
  if (existing) return { cardId: existing.id, canvas, added: false }
  const pos = resolvePlacementPos(canvas, at)
  const card: SourceCard = {
    id: newCardId,
    kind: 'source',
    ...pos,
    w: DEFAULT_CARD_W,
    source,
    file,
    evidenceId,
    snapshot,
  }
  return { cardId: newCardId, canvas: addCard(canvas, card), added: true }
}

/** グループ枠の中心包含で内包カードを返す。 */
export function cardsInGroup(group: CanvasGroup, cards: readonly CanvasCard[]): CanvasCard[] {
  return cards.filter((c) => {
    const cx = c.x + (c.w ?? DEFAULT_CARD_W) / 2
    const cy = c.y + (c.h ?? DEFAULT_CARD_H) / 2
    return cx >= group.x && cx <= group.x + group.w && cy >= group.y && cy <= group.y + group.h
  })
}

export function addCard(canvas: CanvasData, card: CanvasCard): CanvasData {
  return { ...canvas, cards: [...canvas.cards, card] }
}

export function updateCard<T extends CanvasCard>(canvas: CanvasData, id: string, change: (card: CanvasCard) => T): CanvasData {
  let changed = false
  const cards = canvas.cards.map((c) => {
    if (c.id !== id) return c
    const next = change(c)
    if (next === c || JSON.stringify(next) === JSON.stringify(c)) return c
    changed = true
    return next
  })
  return changed ? { ...canvas, cards } : canvas
}

export function moveCards(canvas: CanvasData, ids: ReadonlySet<string>, dx: number, dy: number): CanvasData {
  if (!ids.size || (!dx && !dy)) return canvas
  return {
    ...canvas,
    cards: canvas.cards.map((c) => (ids.has(c.id) ? { ...c, x: Math.round(c.x + dx), y: Math.round(c.y + dy) } : c)),
  }
}

/** ドラッグ開始位置からの絶対座標で複数カードの座標を更新する（高ズーム時の丸め誤差の蓄積を防ぐ）。 */
export function setCardPositions(canvas: CanvasData, positions: ReadonlyMap<string, { x: number; y: number }>): CanvasData {
  if (!positions.size) return canvas
  let changed = false
  const cards = canvas.cards.map((c) => {
    const pos = positions.get(c.id)
    if (!pos) return c
    const nx = Math.round(pos.x)
    const ny = Math.round(pos.y)
    if (c.x === nx && c.y === ny) return c
    changed = true
    return { ...c, x: nx, y: ny }
  })
  return changed ? { ...canvas, cards } : canvas
}

/** カードをキャンバスから取り除く。紐づく緩やかな関連線も除く。変換済み段落カードの origin は archivedOrigins に退避する。 */
export function removeCards(canvas: CanvasData, ids: ReadonlySet<string>): CanvasData {
  if (!ids.size) return canvas
  let archived = canvas.archivedOrigins
  for (const c of canvas.cards) {
    if (!ids.has(c.id) || c.kind !== 'paragraph' || !c.origin) continue
    const key = refKey(c.ref)
    const merged = mergeOrigin(archived?.[key], c.origin)
    if (merged) archived = { ...(archived ?? {}), [key]: merged }
  }
  return {
    ...canvas,
    cards: canvas.cards.filter((c) => !ids.has(c.id)),
    edges: canvas.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)),
    ...(archived && Object.keys(archived).length ? { archivedOrigins: archived } : {}),
  }
}

export function addLooseEdge(canvas: CanvasData, edge: LooseEdge): CanvasData {
  if (edge.from === edge.to) return canvas
  if (canvas.edges.some((e) => (e.from === edge.from && e.to === edge.to) || (e.from === edge.to && e.to === edge.from))) return canvas
  return { ...canvas, edges: [...canvas.edges, edge] }
}

export function updateLooseEdge(canvas: CanvasData, id: string, patch: Partial<Pick<LooseEdge, 'label' | 'dir'>>): CanvasData {
  let changed = false
  const edges = canvas.edges.map((e) => {
    if (e.id !== id) return e
    const next = { ...e, ...patch }
    if (next.label === e.label && next.dir === e.dir) return e
    changed = true
    return next
  })
  return changed ? { ...canvas, edges } : canvas
}

export function removeLooseEdge(canvas: CanvasData, id: string): CanvasData {
  const edges = canvas.edges.filter((e) => e.id !== id)
  return edges.length === canvas.edges.length ? canvas : { ...canvas, edges }
}

export function addGroup(canvas: CanvasData, group: CanvasGroup): CanvasData {
  return { ...canvas, groups: [...canvas.groups, group] }
}

export function updateGroup(canvas: CanvasData, id: string, patch: Partial<Omit<CanvasGroup, 'id'>>): CanvasData {
  let changed = false
  const groups = canvas.groups.map((g) => {
    if (g.id !== id) return g
    const next = { ...g, ...patch }
    if (JSON.stringify(next) === JSON.stringify(g)) return g
    changed = true
    return next
  })
  return changed ? { ...canvas, groups } : canvas
}

export function moveGroup(canvas: CanvasData, id: string, dx: number, dy: number, withCards = true): CanvasData {
  const group = canvas.groups.find((g) => g.id === id)
  if (!group || (!dx && !dy)) return canvas
  const inside = withCards ? new Set(cardsInGroup(group, canvas.cards).map((c) => c.id)) : new Set<string>()
  return {
    ...canvas,
    groups: canvas.groups.map((g) => (g.id === id ? { ...g, x: Math.round(g.x + dx), y: Math.round(g.y + dy) } : g)),
    cards: inside.size ? canvas.cards.map((c) => (inside.has(c.id) ? { ...c, x: Math.round(c.x + dx), y: Math.round(c.y + dy) } : c)) : canvas.cards,
  }
}

/** ドラッグ開始位置からの絶対座標でグループ（と内包カード）の座標を更新する。 */
export function setGroupPosition(
  canvas: CanvasData,
  id: string,
  x: number,
  y: number,
  cardPositions?: ReadonlyMap<string, { x: number; y: number }>,
): CanvasData {
  const nx = Math.round(x)
  const ny = Math.round(y)
  let changed = false
  const groups = canvas.groups.map((g) => {
    if (g.id !== id) return g
    if (g.x === nx && g.y === ny) return g
    changed = true
    return { ...g, x: nx, y: ny }
  })
  const cards = cardPositions?.size
    ? canvas.cards.map((c) => {
        const pos = cardPositions.get(c.id)
        if (!pos) return c
        const cx = Math.round(pos.x)
        const cy = Math.round(pos.y)
        if (c.x === cx && c.y === cy) return c
        changed = true
        return { ...c, x: cx, y: cy }
      })
    : canvas.cards
  return changed ? { ...canvas, groups, cards } : canvas
}

/** グループ枠だけを削除する。中のカードは消さない。 */
export function removeGroup(canvas: CanvasData, id: string): CanvasData {
  const groups = canvas.groups.filter((g) => g.id !== id)
  return groups.length === canvas.groups.length ? canvas : { ...canvas, groups }
}

/** 着想カードの本文を更新する。変更前の本文があれば履歴に積む（空文字や直前と同一は積まない）。 */
export function editIdeaCard(card: IdeaCard, text: string, now = new Date().toISOString(), snapshotPrev = false): IdeaCard {
  if (card.text === text) return card
  const history = card.history ? [...card.history] : []
  if (snapshotPrev && card.text.trim() && history.at(-1)?.text !== card.text) {
    history.push({ text: card.text, at: card.updated ?? card.created })
  }
  return { ...card, text, updated: now, ...(history.length ? { history } : {}) }
}

/** 着想カードを原稿の段落カードへ変換する。位置とカードIDはそのまま保ち、緩やかな関連線を維持する。 */
export function convertIdeaCard(canvas: CanvasData, cardId: string, ref: Ref, convertedAt = new Date().toISOString()): CanvasData {
  return updateCard(canvas, cardId, (card): CanvasCard => {
    if (card.kind !== 'idea') return card
    const next: ParagraphCard = {
      id: card.id,
      kind: 'paragraph',
      x: card.x,
      y: card.y,
      ...(card.w !== undefined && { w: card.w }),
      ...(card.h !== undefined && { h: card.h }),
      ref,
      snapshot: card.text,
      origin: {
        text: card.text,
        ...(card.history?.length && { history: card.history }),
        convertedAt,
      },
    }
    return next
  })
}

/** 見つからなくなった段落カードを着想カードに戻す。 */
export function revertParagraphCard(canvas: CanvasData, cardId: string, fallbackText: string, now = new Date().toISOString()): CanvasData {
  return updateCard(canvas, cardId, (card): CanvasCard => {
    if (card.kind !== 'paragraph') return card
    const text = fallbackText || card.snapshot || card.origin?.text || ''
    const history: IdeaRevision[] = [...(card.origin?.history ?? [])]
    if (card.origin?.text?.trim() && card.origin.text !== text && !history.some((h) => h.text === card.origin!.text)) {
      history.push({ text: card.origin.text, at: card.origin.convertedAt })
    }
    const next: IdeaCard = {
      id: card.id,
      kind: 'idea',
      x: card.x,
      y: card.y,
      ...(card.w !== undefined && { w: card.w }),
      ...(card.h !== undefined && { h: card.h }),
      text,
      ...(history.length && { history }),
      created: now,
      updated: now,
    }
    return next
  })
}
