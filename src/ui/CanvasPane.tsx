import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { DRAFT_NAMES } from '../book'
import {
  markJustPlaced,
  requestFocusCard,
  resolveManuscriptGap,
  setActiveSurface,
  startPlacingIdea,
  updateIdeaDrag,
  useCanvasInteraction,
} from '../canvas/drag'
import {
  addCard,
  addGroup,
  addLooseEdge,
  cardRef,
  cardsInGroup,
  DEFAULT_CARD_H,
  DEFAULT_CARD_W,
  editIdeaCard,
  findCardByRef,
  moveCards,
  moveGroup,
  removeLooseEdge,
  revertParagraphCard,
  updateCard,
  updateGroup,
  updateLooseEdge,
  type CanvasCard,
  type CanvasGroup,
  type CanvasViewport,
  type FigureCard,
  type GroupTone,
  type IdeaCard,
  type NoteCard,
  type ParagraphCard,
  type SourceCard,
} from '../canvas/model'
import { fileName } from '../evidence/name'
import { newId } from '../editor/ids'
import { topicSentence } from '../editor/outline'
import { nodeHtml, qmdHtml, qmdInlineHtml } from '../editor/render'
import { schema } from '../editor/schema'
import { parse, type Json } from '../qmd/parse'
import { toQmd } from '../qmd/serialize'
import { t } from '../i18n'
import { canvasRef, refKey, refuse, type Edge, type Ref } from '../logic/graph'
import { choose } from '../platform/files'
import { cmdKey } from '../platform/keys'
import { divLabel, parseAttrs } from '../qmd/attrs'
import { remember } from '../settings'
import { labelOf, plain } from '../sidecar/match'
import { CanvasCardEditor } from './CanvasCardEditor'
import { composing, useDesk, useOutside } from './hooks'
import { Icon } from './icons'

type ArrowKind = 'logic' | 'loose'
type PortSide = 'n' | 'e' | 's' | 'w'
type ResizeDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

const TONES: GroupTone[] = ['default', 'accent', 'evidence', 'note', 'todo']
const MIN_ZOOM = 0.25
const MAX_ZOOM = 2.5
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

type SelectedEdge = { kind: 'logic'; id: string } | { kind: 'loose'; id: string }

interface WireDraft {
  fromCardId: string
  fromSide: PortSide
  x: number
  y: number
  kind: ArrowKind
  hoverCardId: string | null
}

/** 2つの矩形間の最適な接続点と3次ベジェ曲線を計算する。 */
function edgeCurve(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): { d: string; mid: { x: number; y: number } } {
  const acx = a.x + a.w / 2
  const acy = a.y + a.h / 2
  const bcx = b.x + b.w / 2
  const bcy = b.y + b.h / 2
  const dx = bcx - acx
  const dy = bcy - acy
  let p1: { x: number; y: number }
  let p2: { x: number; y: number }
  let c1: { x: number; y: number }
  let c2: { x: number; y: number }
  if (Math.abs(dx) > Math.abs(dy)) {
    const dir = dx >= 0 ? 1 : -1
    p1 = { x: acx + (dir * a.w) / 2, y: acy }
    p2 = { x: bcx - (dir * b.w) / 2 - dir * 4, y: bcy }
    const bend = clamp(Math.abs(p2.x - p1.x) * 0.45, 28, 120)
    c1 = { x: p1.x + dir * bend, y: p1.y }
    c2 = { x: p2.x - dir * bend, y: p2.y }
  } else {
    const dir = dy >= 0 ? 1 : -1
    p1 = { x: acx, y: acy + (dir * a.h) / 2 }
    p2 = { x: bcx, y: bcy - (dir * b.h) / 2 - dir * 4 }
    const bend = clamp(Math.abs(p2.y - p1.y) * 0.45, 28, 120)
    c1 = { x: p1.x, y: p1.y + dir * bend }
    c2 = { x: p2.x, y: p2.y - dir * bend }
  }
  const mid = {
    x: 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x,
    y: 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y,
  }
  return { d: `M${p1.x} ${p1.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`, mid }
}

function portPoint(box: { x: number; y: number; w: number; h: number }, side: PortSide) {
  if (side === 'n') return { x: box.x + box.w / 2, y: box.y }
  if (side === 's') return { x: box.x + box.w / 2, y: box.y + box.h }
  if (side === 'e') return { x: box.x + box.w, y: box.y + box.h / 2 }
  return { x: box.x, y: box.y + box.h / 2 }
}

export function CanvasPane({ openSource }: { openSource?: (source: string, evidenceId?: string | null) => void } = {}) {
  const desk = useDesk()
  const { project } = desk
  const { canvas, logic, canvasStore } = project
  const { dragging, justPlacedId, focusCardId } = useCanvasInteraction()
  const stageRef = useRef<HTMLDivElement>(null)
  const cardEls = useRef(new Map<string, HTMLDivElement>())
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [knownSources, setKnownSources] = useState<Set<string> | null>(null)
  useEffect(() => {
    let live = true
    void project.backend.listSources().then((list) => live && setKnownSources(new Set(list)), () => {})
    return () => void (live = false)
  }, [project])

  const vpStore = useMemo(() => remember<CanvasViewport>(`canvas-view:${project.info.path}`, { x: 40, y: 40, zoom: 1 }), [project.info.path])
  const [vp, setVp] = useState<CanvasViewport>(() => vpStore.get())
  const vpRef = useRef(vp)
  vpRef.current = vp
  const updateVp = (next: CanvasViewport) => {
    const clamped = { x: Math.round(next.x), y: Math.round(next.y), zoom: Math.round(clamp(next.zoom, MIN_ZOOM, MAX_ZOOM) * 1000) / 1000 }
    vpRef.current = clamped
    setVp(clamped)
    vpStore.set(clamped)
  }

  const [selectedCards, setSelectedCards] = useState<Set<string>>(() => new Set())
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null)
  const [selectedEdge, setSelectedEdge] = useState<SelectedEdge | null>(null)
  const [editingCard, setEditingCard] = useState<string | null>(null)
  const [editingGroup, setEditingGroup] = useState<string | null>(null)
  const [arrowMode, setArrowMode] = useState<ArrowKind>('logic')
  const [wire, setWire] = useState<WireDraft | null>(null)
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [groupMenuOpen, setGroupMenuOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [spacePan, setSpacePan] = useState(false)

  // カードの実測高さを測って矢印の接続点を合わせる。
  useLayoutEffect(() => {
    const next: Record<string, number> = {}
    let changed = false
    for (const c of canvas.cards) {
      const h = cardEls.current.get(c.id)?.offsetHeight ?? DEFAULT_CARD_H
      next[c.id] = h
      if (heights[c.id] !== h) changed = true
    }
    if (changed) setHeights(next)
  })

  // ほかの欄から「キャンバスで表示」が呼ばれたら、そのカードへ視点を移動する。
  useEffect(() => {
    if (!focusCardId) return
    const card = canvas.cards.find((c) => c.id === focusCardId)
    const stage = stageRef.current
    if (card && stage) {
      const rect = stage.getBoundingClientRect()
      const z = vpRef.current.zoom
      const cx = card.x + (card.w ?? DEFAULT_CARD_W) / 2
      const cy = card.y + (heights[card.id] ?? DEFAULT_CARD_H) / 2
      updateVp({ x: rect.width / 2 - cx * z, y: rect.height / 2 - cy * z, zoom: z })
      setSelectedCards(new Set([card.id]))
      setSelectedGroup(null)
      setSelectedEdge(null)
    }
    requestFocusCard(null)
  }, [focusCardId])

  // Space キーで一時パンモード
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !document.activeElement?.matches('input, textarea, [contenteditable="true"]')) setSpacePan(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePan(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // ホイールによるパン・ズーム（non-passive でピンチズームを抑止）
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const cur = vpRef.current
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect()
        const mx = e.clientX - rect.left
        const my = e.clientY - rect.top
        const factor = Math.exp(-e.deltaY * 0.008)
        const nextZoom = clamp(cur.zoom * factor, MIN_ZOOM, MAX_ZOOM)
        const wx = (mx - cur.x) / cur.zoom
        const wy = (my - cur.y) / cur.zoom
        updateVp({ x: mx - wx * nextZoom, y: my - wy * nextZoom, zoom: nextZoom })
      } else {
        updateVp({ x: cur.x - e.deltaX, y: cur.y - e.deltaY, zoom: cur.zoom })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = stageRef.current!.getBoundingClientRect()
    const cur = vpRef.current
    return { x: (clientX - rect.left - cur.x) / cur.zoom, y: (clientY - rect.top - cur.y) / cur.zoom }
  }

  const stageCenterWorld = () => {
    const rect = stageRef.current?.getBoundingClientRect()
    const cur = vpRef.current
    if (!rect) return { x: 120, y: 120 }
    return { x: Math.round((rect.width / 2 - cur.x) / cur.zoom), y: Math.round((rect.height / 2 - cur.y) / cur.zoom) }
  }

  // メモカード ↔ 段落カードの自動メモリンク（sidecar.notes から自動描画）
  const visibleNoteEdges = useMemo(() => {
    const notes = canvas.cards.filter((c): c is NoteCard => c.kind === 'note')
    if (!notes.length) return []
    const out: { key: string; from: NoteCard; to: ParagraphCard; file: string; block: string; noteId: string; isTodo: boolean; quote: { exact: string; prefix: string; suffix: string } | null }[] = []
    const seen = new Set<string>()
    for (const c of canvas.cards) {
      if (c.kind !== 'paragraph') continue
      const list = project.chapters.get(c.ref.file)?.sidecar.notes.filter((n) => n.block === c.ref.block) ?? []
      for (const n of list) {
        for (const nc of notes) {
          if (nc.file !== c.ref.file || nc.noteId !== n.id) continue
          const pair = `${nc.id}->${c.id}`
          if (seen.has(pair)) continue
          seen.add(pair)
          out.push({ key: `${pair}:${n.id}`, from: nc, to: c, file: c.ref.file, block: c.ref.block, noteId: n.id, isTodo: n.kind === 'todo', quote: n.quote })
        }
      }
    }
    return out
  }, [canvas.cards, project.chapters, project.version])

  const cardBox = (c: CanvasCard) => ({ x: c.x, y: c.y, w: c.w ?? DEFAULT_CARD_W, h: c.h ?? heights[c.id] ?? DEFAULT_CARD_H })

  const fitAll = () => {
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const items = [
      ...canvas.cards.map(cardBox),
      ...canvas.groups.map((g) => ({ x: g.x, y: g.y, w: g.w, h: g.h })),
    ]
    if (!items.length) return updateVp({ x: 40, y: 40, zoom: 1 })
    const minX = Math.min(...items.map((i) => i.x))
    const minY = Math.min(...items.map((i) => i.y))
    const maxX = Math.max(...items.map((i) => i.x + i.w))
    const maxY = Math.max(...items.map((i) => i.y + i.h))
    const pad = 64
    const bw = Math.max(1, maxX - minX)
    const bh = Math.max(1, maxY - minY)
    const zoom = clamp(Math.min((rect.width - pad * 2) / bw, (rect.height - pad * 2) / bh, 1), MIN_ZOOM, MAX_ZOOM)
    updateVp({
      x: rect.width / 2 - ((minX + maxX) / 2) * zoom,
      y: rect.height / 2 - ((minY + maxY) / 2) * zoom,
      zoom,
    })
  }

  const jumpToGroup = (g: CanvasGroup) => {
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    const pad = 48
    const zoom = clamp(Math.min((rect.width - pad * 2) / Math.max(1, g.w), (rect.height - pad * 2) / Math.max(1, g.h), 1), MIN_ZOOM, MAX_ZOOM)
    updateVp({
      x: rect.width / 2 - (g.x + g.w / 2) * zoom,
      y: rect.height / 2 - (g.y + g.h / 2) * zoom,
      zoom,
    })
    setSelectedGroup(g.id)
    setSelectedCards(new Set())
    setSelectedEdge(null)
    setGroupMenuOpen(false)
  }

  const createIdea = (at?: { x: number; y: number }) => {
    const pos = at ?? stageCenterWorld()
    const id = newId()
    const card: IdeaCard = {
      id,
      kind: 'idea',
      x: Math.round(pos.x - DEFAULT_CARD_W / 2),
      y: Math.round(pos.y - DEFAULT_CARD_H / 2),
      text: '',
      created: new Date().toISOString(),
    }
    canvasStore.commit(addCard(canvas, card))
    setSelectedCards(new Set([id]))
    setSelectedGroup(null)
    setSelectedEdge(null)
    setEditingCard(id)
    setMessage('')
  }

  const createGroup = () => {
    const pos = stageCenterWorld()
    const id = newId()
    const g: CanvasGroup = {
      id,
      title: t('新しいグループ'),
      x: Math.round(pos.x - 200),
      y: Math.round(pos.y - 140),
      w: 400,
      h: 280,
      tone: 'default',
    }
    canvasStore.commit(addGroup(canvas, g))
    setSelectedGroup(id)
    setSelectedCards(new Set())
    setSelectedEdge(null)
    setEditingGroup(id)
    setMessage('')
  }

  const placeCurrentParagraph = () => {
    const ref = desk.unitHere()
    if (!ref) return setMessage(t('原稿の段落にカーソルを置いてください。'))
    const existing = findCardByRef(canvas, ref)
    if (existing) {
      requestFocusCard(existing.id)
      return
    }
    const node = project.block(ref)
    const pos = stageCenterWorld()
    const id = newId()
    const card: ParagraphCard = {
      id,
      kind: 'paragraph',
      x: Math.round(pos.x - DEFAULT_CARD_W / 2),
      y: Math.round(pos.y - DEFAULT_CARD_H / 2),
      ref,
      snapshot: node ? plain(node.toJSON() as Json) : project.lastText(ref),
    }
    canvasStore.commit(addCard(canvas, card))
    setSelectedCards(new Set([id]))
    setSelectedGroup(null)
    setMessage('')
  }

  // キャンバス上の両端が存在する論理関係
  const refToCard = useMemo(() => {
    const m = new Map<string, CanvasCard>()
    for (const c of canvas.cards) {
      const r = cardRef(c)
      if (r) m.set(refKey(r), c)
    }
    return m
  }, [canvas.cards])

  const cardById = useMemo(() => new Map(canvas.cards.map((c) => [c.id, c])), [canvas.cards])

  const visibleLogicEdges = useMemo(
    () =>
      logic.edges.flatMap((edge) => {
        const from = refToCard.get(refKey(edge.from))
        const to = refToCard.get(refKey(edge.to))
        return from && to ? [{ edge, from, to }] : []
      }),
    [logic.edges, refToCard],
  )

  const visibleLooseEdges = useMemo(
    () =>
      canvas.edges.flatMap((edge) => {
        const from = cardById.get(edge.from)
        const to = cardById.get(edge.to)
        return from && to ? [{ edge, from, to }] : []
      }),
    [canvas.edges, cardById],
  )

  // 資料カード ↔ 段落カードの自動根拠リンク（sidecar.evidence から自動描画）
  const visibleEvidenceEdges = useMemo(() => {
    const sources = canvas.cards.filter((c): c is SourceCard => c.kind === 'source')
    if (!sources.length) return []
    const out: { key: string; from: SourceCard; to: ParagraphCard; source: string; evidenceId: string; label: string }[] = []
    const seen = new Set<string>()
    for (const c of canvas.cards) {
      if (c.kind !== 'paragraph') continue
      const evs = project.chapters.get(c.ref.file)?.sidecar.evidence.filter((e) => e.block === c.ref.block) ?? []
      for (const ev of evs) {
        for (const s of sources) {
          const match = s.evidenceId ? s.evidenceId === ev.id : s.source === ev.source
          if (!match) continue
          const pair = `${s.id}->${c.id}`
          if (seen.has(pair)) continue
          seen.add(pair)
          out.push({ key: `ev:${pair}:${ev.id}`, from: s, to: c, source: ev.source, evidenceId: ev.id, label: ev.comment })
        }
      }
    }
    return out
  }, [canvas.cards, project.version])

  // ───── ステージ操作（パン / 範囲選択） ─────
  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setActiveSurface('canvas')
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('canvas-world')) return
    setPickerOpen(false)
    setGroupMenuOpen(false)
    setSelectedEdge(null)
    setMessage('')
    stageRef.current?.focus({ preventScroll: true })

    if (e.shiftKey && e.button === 0 && !spacePan) {
      e.preventDefault()
      const start = screenToWorld(e.clientX, e.clientY)
      setMarquee({ x1: start.x, y1: start.y, x2: start.x, y2: start.y })
      const move = (ev: PointerEvent) => {
        const pt = screenToWorld(ev.clientX, ev.clientY)
        setMarquee({ x1: start.x, y1: start.y, x2: pt.x, y2: pt.y })
      }
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        const pt = screenToWorld(ev.clientX, ev.clientY)
        const minX = Math.min(start.x, pt.x)
        const maxX = Math.max(start.x, pt.x)
        const minY = Math.min(start.y, pt.y)
        const maxY = Math.max(start.y, pt.y)
        const hit = new Set<string>()
        for (const c of project.canvas.cards) {
          const b = cardBox(c)
          if (b.x + b.w >= minX && b.x <= maxX && b.y + b.h >= minY && b.y <= maxY) hit.add(c.id)
        }
        setSelectedCards(hit)
        setSelectedGroup(null)
        setMarquee(null)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      return
    }

    if (e.button === 0 || e.button === 1) {
      e.preventDefault()
      setSelectedCards(new Set())
      setSelectedGroup(null)
      const startX = e.clientX
      const startY = e.clientY
      const orig = vpRef.current
      const move = (ev: PointerEvent) => {
        updateVp({ x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY), zoom: orig.zoom })
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    }
  }

  // ───── カード移動 & 原稿へのドロップ ─────
  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, card: CanvasCard) => {
    setActiveSurface('canvas')
    if (e.button !== 0 || editingCard === card.id) return
    if ((e.target as HTMLElement).closest('button, input, textarea, .canvas-card-prosemirror, .canvas-port, .canvas-card-resize')) return
    e.stopPropagation()
    stageRef.current?.focus({ preventScroll: true })
    setSelectedGroup(null)
    setSelectedEdge(null)
    setMessage('')

    let nextSelected: Set<string>
    if (e.shiftKey) {
      nextSelected = new Set(selectedCards)
      if (nextSelected.has(card.id)) nextSelected.delete(card.id)
      else nextSelected.add(card.id)
      setSelectedCards(nextSelected)
      return
    } else if (selectedCards.has(card.id)) {
      nextSelected = selectedCards
    } else {
      nextSelected = new Set([card.id])
      setSelectedCards(nextSelected)
    }

    const startX = e.clientX
    const startY = e.clientY
    const dragKey = `drag:${[...nextSelected].sort().join(',')}`
    let lastClientX = startX
    let lastClientY = startY
    let moved = false
    const canDropToManuscript = card.kind === 'idea' && nextSelected.size === 1

    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return
      moved = true
      const dx = (ev.clientX - lastClientX) / vpRef.current.zoom
      const dy = (ev.clientY - lastClientY) / vpRef.current.zoom
      lastClientX = ev.clientX
      lastClientY = ev.clientY

      if (canDropToManuscript) {
        const hit = resolveManuscriptGap(desk, ev.clientX, ev.clientY)
        if (hit.overManuscript) {
          updateIdeaDrag({
            cardId: card.id,
            text: card.text,
            clientX: ev.clientX,
            clientY: ev.clientY,
            ...hit,
          })
          return
        }
        updateIdeaDrag(null)
      }
      canvasStore.commit(moveCards(project.canvas, nextSelected, dx, dy), project.logic, dragKey)
    }

    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      canvasStore.pause()
      if (canDropToManuscript) {
        const hit = resolveManuscriptGap(desk, ev.clientX, ev.clientY)
        updateIdeaDrag(null)
        if (moved && hit.overManuscript && hit.insertPos !== null) {
          const placed = desk.convertIdeaToParagraph(card.id, hit.insertPos, desk.path)
          if (placed) markJustPlaced(card.id)
        }
      }
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  // ───── カードリサイズ（4辺・4隅） ─────
  const onCardResizeDown = (e: ReactPointerEvent<HTMLDivElement>, card: CanvasCard, dir: ResizeDir) => {
    e.stopPropagation()
    e.preventDefault()
    setActiveSurface('canvas')
    setSelectedCards(new Set([card.id]))
    setSelectedGroup(null)
    setSelectedEdge(null)
    const startX = e.clientX
    const startY = e.clientY
    const origX = card.x
    const origY = card.y
    const origW = card.w ?? DEFAULT_CARD_W
    const origH = card.h ?? cardEls.current.get(card.id)?.offsetHeight ?? heights[card.id] ?? DEFAULT_CARD_H
    const resizesX = dir.includes('e') || dir.includes('w')
    const resizesY = dir.includes('n') || dir.includes('s')
    const key = `resize:card:${card.id}`
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / vpRef.current.zoom
      const dy = (ev.clientY - startY) / vpRef.current.zoom
      let x = origX
      let y = origY
      let w = origW
      let h = origH
      if (dir.includes('e')) w = Math.round(clamp(origW + dx, 160, 720))
      if (dir.includes('w')) {
        w = Math.round(clamp(origW - dx, 160, 720))
        x = Math.round(origX + (origW - w))
      }
      if (dir.includes('s')) h = Math.round(clamp(origH + dy, 56, 900))
      if (dir.includes('n')) {
        h = Math.round(clamp(origH - dy, 56, 900))
        y = Math.round(origY + (origH - h))
      }
      canvasStore.commit(
        updateCard(project.canvas, card.id, (c) => ({
          ...c,
          x,
          y,
          ...(resizesX ? { w } : {}),
          ...(resizesY ? { h } : {}),
        })),
        project.logic,
        key,
      )
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      canvasStore.pause()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const onCardResizeReset = (card: CanvasCard) => {
    if (card.h === undefined) return
    canvasStore.commit(
      updateCard(project.canvas, card.id, (c) => {
        const next = { ...c }
        delete next.h
        return next
      }),
      project.logic,
    )
  }

  // ───── グループ移動 & リサイズ ─────
  const onGroupPointerDown = (e: ReactPointerEvent<HTMLDivElement>, group: CanvasGroup) => {
    setActiveSurface('canvas')
    if (e.button !== 0 || editingGroup === group.id) return
    if ((e.target as HTMLElement).closest('button, input, .knob')) return
    e.stopPropagation()
    stageRef.current?.focus({ preventScroll: true })
    setSelectedGroup(group.id)
    setSelectedCards(new Set())
    setSelectedEdge(null)
    setMessage('')

    const withCards = !e.altKey
    let lastX = e.clientX
    let lastY = e.clientY
    const key = `drag:group:${group.id}`
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - lastX) / vpRef.current.zoom
      const dy = (ev.clientY - lastY) / vpRef.current.zoom
      lastX = ev.clientX
      lastY = ev.clientY
      canvasStore.commit(moveGroup(project.canvas, group.id, dx, dy, withCards), project.logic, key)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      canvasStore.pause()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const onGroupResizeDown = (e: ReactPointerEvent<HTMLDivElement>, group: CanvasGroup, dir: ResizeDir) => {
    e.stopPropagation()
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const orig = { x: group.x, y: group.y, w: group.w, h: group.h }
    const key = `resize:group:${group.id}`
    const MIN_W = 180
    const MIN_H = 120
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / vpRef.current.zoom
      const dy = (ev.clientY - startY) / vpRef.current.zoom
      let { x, y, w, h } = orig
      if (dir.includes('e')) w = Math.max(MIN_W, orig.w + dx)
      if (dir.includes('s')) h = Math.max(MIN_H, orig.h + dy)
      if (dir.includes('w')) {
        const nw = Math.max(MIN_W, orig.w - dx)
        x = orig.x + (orig.w - nw)
        w = nw
      }
      if (dir.includes('n')) {
        const nh = Math.max(MIN_H, orig.h - dy)
        y = orig.y + (orig.h - nh)
        h = nh
      }
      canvasStore.commit(
        updateGroup(project.canvas, group.id, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }),
        project.logic,
        key,
      )
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      canvasStore.pause()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ───── 矢印ドラッグ描画（ポートから他カードへ） ─────
  const onPortPointerDown = (e: ReactPointerEvent<HTMLSpanElement>, fromCard: CanvasCard, side: PortSide) => {
    e.stopPropagation()
    e.preventDefault()
    setActiveSurface('canvas')
    setMessage('')
    const startKind: ArrowKind = e.altKey ? (arrowMode === 'logic' ? 'loose' : 'logic') : arrowMode
    const pt = screenToWorld(e.clientX, e.clientY)
    setWire({ fromCardId: fromCard.id, fromSide: side, x: pt.x, y: pt.y, kind: startKind, hoverCardId: null })

    const move = (ev: PointerEvent) => {
      const w = screenToWorld(ev.clientX, ev.clientY)
      const hover = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .map((el) => (el as HTMLElement).closest<HTMLElement>('[data-canvas-card]')?.dataset.canvasCard)
        .find((id) => id && id !== fromCard.id) ?? null
      const kind: ArrowKind = ev.altKey ? (arrowMode === 'logic' ? 'loose' : 'logic') : arrowMode
      setWire({ fromCardId: fromCard.id, fromSide: side, x: w.x, y: w.y, kind, hoverCardId: hover })
    }

    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      const targetId = document
        .elementsFromPoint(ev.clientX, ev.clientY)
        .map((el) => (el as HTMLElement).closest<HTMLElement>('[data-canvas-card]')?.dataset.canvasCard)
        .find((id) => id && id !== fromCard.id)
      const kind: ArrowKind = ev.altKey ? (arrowMode === 'logic' ? 'loose' : 'logic') : arrowMode
      setWire(null)
      if (!targetId) return
      const toCard = project.canvas.cards.find((c) => c.id === targetId)
      if (!toCard) return
      if (kind === 'logic') {
        const fromRef = cardRef(fromCard)
        const toRef = cardRef(toCard)
        if (!fromRef || !toRef) {
          setMessage(t('論理の矢印は、段落とカードの間だけで結べます'))
          return
        }
        const reason = refuse(project.logic.edges, fromRef, toRef)
        if (reason) {
          setMessage(reason)
          return
        }
        const id = newId()
        const seenText = fromCard.kind === 'idea' ? fromCard.text : project.block(fromRef) ? plain(project.block(fromRef)!.toJSON() as Json) : undefined
        const edge: Edge = { id, from: fromRef, to: toRef, note: '', ...(seenText !== undefined && { seen: seenText }) }
        canvasStore.commit(project.canvas, { ...project.logic, edges: [...project.logic.edges, edge] })
        setSelectedEdge({ kind: 'logic', id })
      } else {
        const id = newId()
        const next = addLooseEdge(project.canvas, { id, from: fromCard.id, to: toCard.id, dir: 'forward', label: '' })
        if (next !== project.canvas) {
          canvasStore.commit(next)
          setSelectedEdge({ kind: 'loose', id })
        }
      }
    }

    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ───── キーボードショートカット ─────
  const onStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (composing(e)) return
    if ((e.target as HTMLElement).matches('input, textarea') || (e.target as HTMLElement).closest('.canvas-card-prosemirror')) return
    const key = e.key.toLowerCase()
    if (cmdKey(e) && key === 'a') {
      e.preventDefault()
      setSelectedCards(new Set(canvas.cards.map((c) => c.id)))
      setSelectedGroup(null)
      return
    }
    if (cmdKey(e) && (e.key === '=' || e.key === '+')) {
      e.preventDefault()
      updateVp({ ...vpRef.current, zoom: vpRef.current.zoom * 1.15 })
      return
    }
    if (cmdKey(e) && e.key === '-') {
      e.preventDefault()
      updateVp({ ...vpRef.current, zoom: vpRef.current.zoom / 1.15 })
      return
    }
    if (cmdKey(e) && e.key === '0') {
      e.preventDefault()
      fitAll()
      return
    }
    if (!cmdKey(e) && !e.altKey && !e.ctrlKey) {
      if (key === 'n') {
        e.preventDefault()
        createIdea()
        return
      }
      if (key === 'g') {
        e.preventDefault()
        createGroup()
        return
      }
      if (e.key === 'Enter' && selectedCards.size === 1) {
        const [only] = [...selectedCards]
        const c = cardById.get(only)
        if (c && (c.kind === 'idea' || c.kind === 'paragraph')) {
          e.preventDefault()
          setEditingCard(c.id)
        }
        return
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (selectedCards.size) {
          e.preventDefault()
          canvasStore.removeCardIds(selectedCards)
          setSelectedCards(new Set())
        } else if (selectedGroup) {
          e.preventDefault()
          canvasStore.removeGroupById(selectedGroup)
          setSelectedGroup(null)
        }
        return
      }
      if (e.key === 'Escape') {
        if (selectedCards.size || selectedGroup || selectedEdge || pickerOpen || groupMenuOpen) {
          e.preventDefault()
          e.stopPropagation()
          e.nativeEvent.stopPropagation()
          setSelectedCards(new Set())
          setSelectedGroup(null)
          setSelectedEdge(null)
          setPickerOpen(false)
          setGroupMenuOpen(false)
        }
        return
      }
      if (selectedCards.size && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        const step = e.shiftKey ? 20 : 4
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        canvasStore.commit(moveCards(canvas, selectedCards, dx, dy), logic, `nudge:${[...selectedCards].join(',')}`)
      }
    }
  }

  // 選択中の矢印のポップオーバーデータ
  const edgePopover = useMemo(() => {
    if (!selectedEdge) return null
    if (selectedEdge.kind === 'logic') {
      const hit = visibleLogicEdges.find((x) => x.edge.id === selectedEdge.id)
      if (!hit) return null
      const { mid } = edgeCurve(cardBox(hit.from), cardBox(hit.to))
      return { kind: 'logic' as const, edge: hit.edge, from: hit.from, to: hit.to, mid }
    }
    const hit = visibleLooseEdges.find((x) => x.edge.id === selectedEdge.id)
    if (!hit) return null
    const { mid } = edgeCurve(cardBox(hit.from), cardBox(hit.to))
    return { kind: 'loose' as const, edge: hit.edge, from: hit.from, to: hit.to, mid }
  }, [selectedEdge, visibleLogicEdges, visibleLooseEdges, heights])

  // 論理 ⇔ ゆるい矢印の変換
  const switchEdgeKind = (toKind: ArrowKind) => {
    if (!edgePopover || edgePopover.kind === toKind) return
    if (edgePopover.kind === 'loose' && toKind === 'logic') {
      const fromRef = cardRef(edgePopover.from)
      const toRef = cardRef(edgePopover.to)
      if (!fromRef || !toRef) return setMessage(t('論理の矢印は、段落とカードの間だけで結べます'))
      const reason = refuse(logic.edges, fromRef, toRef)
      if (reason) return setMessage(reason)
      const id = newId()
      const nextCanvas = removeLooseEdge(canvas, edgePopover.edge.id)
      const nextLogic = { ...logic, edges: [...logic.edges, { id, from: fromRef, to: toRef, note: edgePopover.edge.label }] }
      canvasStore.commit(nextCanvas, nextLogic)
      setSelectedEdge({ kind: 'logic', id })
    } else if (edgePopover.kind === 'logic' && toKind === 'loose') {
      const id = newId()
      const nextLogic = { ...logic, edges: logic.edges.filter((e) => e.id !== edgePopover.edge.id) }
      const nextCanvas = addLooseEdge(canvas, { id, from: edgePopover.from.id, to: edgePopover.to.id, dir: 'forward', label: edgePopover.edge.note })
      canvasStore.commit(nextCanvas, nextLogic)
      setSelectedEdge({ kind: 'loose', id })
    }
    setMessage('')
  }

  const gridSpacing = 24 * vp.zoom
  const gridOffsetX = ((vp.x % gridSpacing) + gridSpacing) % gridSpacing
  const gridOffsetY = ((vp.y % gridSpacing) + gridSpacing) % gridSpacing
  const activeBid = desk.unitHere()?.block ?? null

  return (
    <div
      ref={stageRef}
      className={`canvas-stage${spacePan ? ' is-panning' : ''}`}
      tabIndex={0}
      role="region"
      aria-label={t('思考のキャンバス')}
      onPointerDown={onStagePointerDown}
      onDoubleClick={(e) => {
        if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('canvas-world')) return
        createIdea(screenToWorld(e.clientX, e.clientY))
      }}
      onFocus={() => setActiveSurface('canvas')}
      onKeyDown={onStageKeyDown}
    >
      {/* ドット方眼（ズーム 0.55 未満では非表示） */}
      {vp.zoom >= 0.55 && (
        <svg className="canvas-grid" aria-hidden="true">
          <defs>
            <pattern id="canvas-dots" width={gridSpacing} height={gridSpacing} patternUnits="userSpaceOnUse" x={gridOffsetX} y={gridOffsetY}>
              <circle cx="1" cy="1" r="1" fill="var(--line-strong)" fillOpacity="0.42" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#canvas-dots)" />
        </svg>
      )}

      {/* 上部アラート */}
      {message && (
        <div className="canvas-alert float" role="alert">
          <span>{message}</span>
          <button type="button" className="icon is-small" aria-label={t('閉じる')} onClick={() => setMessage('')}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {/* ワールド座標レイヤー */}
      <div className="canvas-world" style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}>
        {/* 1. グループ層（最背面） */}
        {canvas.groups.map((g) => {
          const isSel = selectedGroup === g.id
          return (
            <div
              key={g.id}
              data-canvas-group={g.id}
              className={`canvas-group tone-${g.tone ?? 'default'}${isSel ? ' is-selected' : ''}`}
              style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
              onPointerDown={(e) => onGroupPointerDown(e, g)}
            >
              <div
                className="canvas-group-head"
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  setEditingGroup(g.id)
                }}
              >
                {editingGroup === g.id ? (
                  <input
                    type="text"
                    className="canvas-group-input"
                    aria-label={t('グループ名')}
                    autoFocus
                    value={g.title}
                    onChange={(e) => canvasStore.commit(updateGroup(canvas, g.id, { title: e.target.value }), logic, `edit:group:${g.id}`)}
                    onBlur={() => (canvasStore.pause(), setEditingGroup(null))}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === 'Escape') && !composing(e)) {
                        e.preventDefault()
                        e.stopPropagation()
                        e.nativeEvent.stopPropagation()
                        canvasStore.pause()
                        setEditingGroup(null)
                      }
                    }}
                  />
                ) : (
                  <>
                    <span className="canvas-group-title">{g.title || t('無題のグループ')}</span>
                    <span className="canvas-group-count num">{t('{n}枚', { n: cardsInGroup(g, canvas.cards).length })}</span>
                  </>
                )}
              </div>
              {isSel && (
                <>
                  <div className="canvas-group-bar float" onPointerDown={(e) => e.stopPropagation()}>
                    {TONES.map((tone) => (
                      <button
                        key={tone}
                        type="button"
                        className={`canvas-tone-dot tone-${tone}${g.tone === tone || (!g.tone && tone === 'default') ? ' is-on' : ''}`}
                        aria-label={tone}
                        onClick={() => canvasStore.commit(updateGroup(canvas, g.id, { tone }))}
                      />
                    ))}
                    <button
                      type="button"
                      className="icon is-small is-danger"
                      aria-label={t('グループを削除')}
                      title={t('グループを削除')}
                      onClick={() => {
                        canvasStore.removeGroupById(g.id)
                        setSelectedGroup(null)
                      }}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                  {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as ResizeDir[]).map((dir) => (
                    <div key={dir} className={`knob is-${dir}`} onPointerDown={(e) => onGroupResizeDown(e, g, dir)} />
                  ))}
                </>
              )}
            </div>
          )
        })}

        {/* 2. 矢印層（SVG） */}
        <svg className="canvas-edges" aria-hidden="true">
          <defs>
            <marker id="canvas-tip-logic" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M1 1.5 9 5 1 8.5z" fill="var(--ink-2)" />
            </marker>
            <marker id="canvas-tip-logic-on" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M1 1.5 9 5 1 8.5z" fill="var(--accent)" />
            </marker>
            <marker id="canvas-tip-loose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M2 1.8 8.5 5 2 8.2" fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
            <marker id="canvas-tip-loose-on" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M2 1.8 8.5 5 2 8.2" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
            <marker id="canvas-tip-evidence" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--evidence)" />
            </marker>
            <marker id="canvas-tip-note" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--note)" />
            </marker>
            <marker id="canvas-tip-todo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--todo)" />
            </marker>
          </defs>

          {visibleLogicEdges.map(({ edge, from, to }) => {
            const { d, mid } = edgeCurve(cardBox(from), cardBox(to))
            const isOn = selectedEdge?.kind === 'logic' && selectedEdge.id === edge.id
            return (
              <g
                key={edge.id}
                data-canvas-edge={`logic:${edge.id}`}
                className={`canvas-edge is-logic${isOn ? ' is-on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedEdge({ kind: 'logic', id: edge.id })
                }}
              >
                <path className="edge-line" d={d} markerEnd={isOn ? 'url(#canvas-tip-logic-on)' : 'url(#canvas-tip-logic)'} />
                <path className="edge-hit" d={d} />
                {!isOn && edge.note && (
                  <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                    {edge.note.length > 18 ? `${edge.note.slice(0, 18)}…` : edge.note}
                  </text>
                )}
              </g>
            )
          })}

          {visibleLooseEdges.map(({ edge, from, to }) => {
            const { d, mid } = edgeCurve(cardBox(from), cardBox(to))
            const isOn = selectedEdge?.kind === 'loose' && selectedEdge.id === edge.id
            return (
              <g
                key={edge.id}
                data-canvas-edge={`loose:${edge.id}`}
                className={`canvas-edge is-loose${isOn ? ' is-on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedEdge({ kind: 'loose', id: edge.id })
                }}
              >
                <path className="edge-line" d={d} markerEnd={edge.dir === 'none' ? undefined : isOn ? 'url(#canvas-tip-loose-on)' : 'url(#canvas-tip-loose)'} />
                <path className="edge-hit" d={d} />
                {!isOn && edge.label && (
                  <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                    {edge.label.length > 18 ? `${edge.label.slice(0, 18)}…` : edge.label}
                  </text>
                )}
              </g>
            )
          })}

          {visibleEvidenceEdges.map((ev) => {
            const { d, mid } = edgeCurve(cardBox(ev.from), cardBox(ev.to))
            return (
              <g
                key={ev.key}
                data-canvas-edge={`evidence:${ev.evidenceId}`}
                className="canvas-edge is-evidence"
                onClick={(e) => {
                  e.stopPropagation()
                  openSource?.(ev.source, ev.evidenceId)
                }}
              >
                <path className="edge-line" d={d} markerEnd="url(#canvas-tip-evidence)" />
                <path className="edge-hit" d={d} />
                {ev.label && (
                  <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                    {ev.label.length > 18 ? `${ev.label.slice(0, 18)}…` : ev.label}
                  </text>
                )}
              </g>
            )
          })}

          {visibleNoteEdges.map((ne) => {
            const { d } = edgeCurve(cardBox(ne.from), cardBox(ne.to))
            return (
              <g
                key={ne.key}
                data-canvas-edge={`note:${ne.noteId}`}
                className={`canvas-edge is-note-link${ne.isTodo ? ' is-todo' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  desk.reveal(ne.file, { block: ne.block, quote: ne.quote })
                }}
              >
                <path className="edge-line" d={d} markerEnd={ne.isTodo ? 'url(#canvas-tip-todo)' : 'url(#canvas-tip-note)'} />
                <path className="edge-hit" d={d} />
              </g>
            )
          })}

          {wire &&
            (() => {
              const src = cardById.get(wire.fromCardId)
              if (!src) return null
              const p1 = portPoint(cardBox(src), wire.fromSide)
              const target = wire.hoverCardId ? cardById.get(wire.hoverCardId) : null
              const d = target
                ? edgeCurve(cardBox(src), cardBox(target)).d
                : `M${p1.x} ${p1.y}L${wire.x} ${wire.y}`
              return <path className={`canvas-wire is-${wire.kind}`} d={d} />
            })()}
        </svg>

        {/* 3. カード層 */}
        {canvas.cards.map((card) => (
          <CardView
            key={card.id}
            card={card}
            setRef={(el) => (el ? cardEls.current.set(card.id, el) : cardEls.current.delete(card.id))}
            selected={selectedCards.has(card.id)}
            editing={editingCard === card.id}
            parked={dragging?.cardId === card.id && dragging.overManuscript}
            wireTarget={wire?.hoverCardId === card.id}
            justPlaced={justPlacedId === card.id}
            isHere={card.kind === 'paragraph' && card.ref.file === desk.path && card.ref.block === activeBid}
            knownSources={knownSources}
            openSource={openSource}
            onPointerDown={(e) => onCardPointerDown(e, card)}
            onResizeDown={(e, dir) => onCardResizeDown(e, card, dir)}
            onResizeReset={() => onCardResizeReset(card)}
            onPortDown={(e, side) => onPortPointerDown(e, card, side)}
            onStartEdit={() => setEditingCard(card.id)}
            onStopEdit={() => (canvasStore.pause(), setEditingCard(null))}
            onRemove={() => {
              canvasStore.removeCardIds(new Set([card.id]))
              setSelectedCards((prev) => {
                const n = new Set(prev)
                n.delete(card.id)
                return n
              })
            }}
            onRevertOrphan={(fallback) => {
              if (card.kind !== 'paragraph') return
              const oldKey = refKey(card.ref)
              const nextRef = canvasRef(card.id)
              const swap = (r: Ref): Ref => (refKey(r) === oldKey ? nextRef : r)
              const nextLogic = { ...logic, edges: logic.edges.map((e) => ({ ...e, from: swap(e.from), to: swap(e.to) })) }
              canvasStore.commit(revertParagraphCard(canvas, card.id, fallback), nextLogic)
            }}
          />
        ))}

        {/* 4. 矢印編集ポップオーバー */}
        {edgePopover && (
          <div
            className="canvas-edge-pop float"
            style={{ left: edgePopover.mid.x, top: edgePopover.mid.y }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              aria-label={t('関係の説明（任意）')}
              placeholder={t('関係の説明（任意）')}
              autoFocus
              value={edgePopover.kind === 'logic' ? edgePopover.edge.note : edgePopover.edge.label}
              onChange={(e) => {
                if (edgePopover.kind === 'logic') {
                  canvasStore.commit(
                    canvas,
                    { ...logic, edges: logic.edges.map((x) => (x.id === edgePopover.edge.id ? { ...x, note: e.target.value } : x)) },
                    `edit:edge:${edgePopover.edge.id}`,
                  )
                } else {
                  canvasStore.commit(updateLooseEdge(canvas, edgePopover.edge.id, { label: e.target.value }), logic, `edit:edge:${edgePopover.edge.id}`)
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !composing(e)) {
                  e.preventDefault()
                  e.stopPropagation()
                  e.nativeEvent.stopPropagation()
                  setSelectedEdge(null)
                }
              }}
            />
            <div className="canvas-edge-pop-row">
              <div className="seg" role="group" aria-label={t('矢印の種類')}>
                <button type="button" className={edgePopover.kind === 'logic' ? 'is-on' : ''} aria-pressed={edgePopover.kind === 'logic'} onClick={() => switchEdgeKind('logic')}>
                  {t('論理')}
                </button>
                <button type="button" className={edgePopover.kind === 'loose' ? 'is-on' : ''} aria-pressed={edgePopover.kind === 'loose'} onClick={() => switchEdgeKind('loose')}>
                  {t('ゆるい')}
                </button>
              </div>
              <button
                type="button"
                className="btn is-small is-danger"
                onClick={() => {
                  if (edgePopover.kind === 'logic') {
                    canvasStore.commit(canvas, { ...logic, edges: logic.edges.filter((x) => x.id !== edgePopover.edge.id) })
                  } else {
                    canvasStore.commit(removeLooseEdge(canvas, edgePopover.edge.id))
                  }
                  setSelectedEdge(null)
                }}
              >
                {t('解除')}
              </button>
              <button type="button" className="btn is-small" onClick={() => setSelectedEdge(null)}>
                {t('閉じる')}
              </button>
            </div>
          </div>
        )}

        {/* 範囲選択（⇧+ドラッグ） */}
        {marquee && (
          <div
            className="canvas-marquee"
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
            }}
          />
        )}
      </div>

      {/* 空状態 */}
      {!canvas.cards.length && !canvas.groups.length && (
        <div className="canvas-empty" onPointerDown={(e) => e.stopPropagation()}>
          <p>{t('ダブルクリックで自由に書き出せます。')}</p>
          <p className="quiet">{t('原稿の段落や図、メモもここに置いて考えを整理できます。')}</p>
          <div className="canvas-empty-acts">
            <button type="button" className="btn is-fill" onClick={() => createIdea()}>
              <Icon name="plus" />
              {t('カードを追加')}
            </button>
            <button type="button" className="btn" onClick={placeCurrentParagraph}>
              {t('いまの段落を置く')}
            </button>
          </div>
        </div>
      )}

      {/* 左上フローティングツールバー */}
      <div className="canvas-tools float" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="btn is-small" title={`${t('カードを追加')} (N)`} onClick={() => createIdea()}>
          <Icon name="plus" />
          {t('カード')}
        </button>
        <button type="button" className="btn is-small" title={`${t('グループを追加')} (G)`} onClick={createGroup}>
          <Icon name="group" />
          {t('グループ')}
        </button>
        <button
          type="button"
          className={`btn is-small${pickerOpen ? ' is-on' : ''}`}
          aria-expanded={pickerOpen}
          onClick={() => (setPickerOpen(!pickerOpen), setGroupMenuOpen(false))}
        >
          {t('原稿から追加')}
          <Icon name="down" />
        </button>
        <span className="canvas-sep" />
        <div className="seg" role="group" aria-label={t('矢印の種類')}>
          <button type="button" className={arrowMode === 'logic' ? 'is-on' : ''} aria-pressed={arrowMode === 'logic'} title={t('前提 → 帰結の論理の矢印')} onClick={() => setArrowMode('logic')}>
            <svg className="i arrow-glyph" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 11.5 12.2 4.6" />
              <path d="M8.7 4.2 13 4.1 11.1 7.9z" fill="currentColor" stroke="none" />
            </svg>
            {t('論理')}
          </button>
          <button type="button" className={arrowMode === 'loose' ? 'is-on' : ''} aria-pressed={arrowMode === 'loose'} title={t('ゆるやかな関連の矢印')} onClick={() => setArrowMode('loose')}>
            <svg className="i arrow-glyph" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 11.5 12 4.8" strokeDasharray="2.4 2.2" />
              <path d="M8.8 4.3 12.5 4.4 11.2 7.8" />
            </svg>
            {t('ゆるい')}
          </button>
        </div>
        {canvas.groups.length > 0 && (
          <>
            <span className="canvas-sep" />
            <button
              type="button"
              className={`btn is-small${groupMenuOpen ? ' is-on' : ''}`}
              aria-expanded={groupMenuOpen}
              onClick={() => (setGroupMenuOpen(!groupMenuOpen), setPickerOpen(false))}
            >
              {t('移動')}
              <Icon name="down" />
            </button>
          </>
        )}
      </div>

      {/* 原稿から追加ピッカー */}
      {pickerOpen && <AddFromManuscriptPicker center={stageCenterWorld()} close={() => setPickerOpen(false)} />}

      {/* グループジャンプメニュー */}
      {groupMenuOpen && (
        <GroupJumpMenu
          groups={canvas.groups}
          cards={canvas.cards}
          jump={jumpToGroup}
          close={() => setGroupMenuOpen(false)}
        />
      )}

      {/* 左下 Undo / Redo */}
      <div className="canvas-history float" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="icon is-small" aria-label={t('元に戻す')} title={t('元に戻す')} disabled={!canvasStore.canUndo} onClick={() => canvasStore.undo()}>
          <Icon name="undo" />
        </button>
        <button type="button" className="icon is-small" aria-label={t('やり直す')} title={t('やり直す')} disabled={!canvasStore.canRedo} onClick={() => canvasStore.redo()}>
          <Icon name="redo" />
        </button>
      </div>

      {/* 右下 ズーム */}
      <div className="zoom float" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="icon is-small" aria-label={t('縮小')} onClick={() => updateVp({ ...vp, zoom: vp.zoom / 1.2 })}>
          −
        </button>
        <button type="button" className="btn is-small" title={t('全体を表示')} onClick={fitAll}>
          {Math.round(vp.zoom * 100)}%
        </button>
        <button type="button" className="icon is-small" aria-label={t('拡大')} onClick={() => updateVp({ ...vp, zoom: vp.zoom * 1.2 })}>
          +
        </button>
      </div>
    </div>
  )
}

function CardView({
  card,
  setRef,
  selected,
  editing,
  parked,
  wireTarget,
  justPlaced,
  isHere,
  knownSources,
  openSource,
  onPointerDown,
  onResizeDown,
  onResizeReset,
  onPortDown,
  onStartEdit,
  onStopEdit,
  onRemove,
  onRevertOrphan,
}: {
  card: CanvasCard
  setRef: (el: HTMLDivElement | null) => void
  selected: boolean
  editing: boolean
  parked: boolean
  wireTarget: boolean
  justPlaced: boolean
  isHere: boolean
  knownSources: Set<string> | null
  openSource?: (source: string, evidenceId?: string | null) => void
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
  onResizeDown: (e: ReactPointerEvent<HTMLDivElement>, dir: ResizeDir) => void
  onResizeReset: () => void
  onPortDown: (e: ReactPointerEvent<HTMLSpanElement>, side: PortSide) => void
  onStartEdit: () => void
  onStopEdit: () => void
  onRemove: () => void
  onRevertOrphan: (fallback: string) => void
}) {
  const desk = useDesk()
  const { project } = desk
  const { canvas, canvasStore } = project
  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{ url: string; caption?: string } | null>(null)
  const richRef = useRef<HTMLDivElement>(null)

  const paraNode = card.kind === 'paragraph' ? project.block(card.ref) : null
  const figNode = card.kind === 'figure' && card.ref ? project.block(card.ref) : null
  const noteObj = card.kind === 'note' ? project.chapters.get(card.file)?.sidecar.notes.find((n) => n.id === card.noteId) ?? null : null
  const evObj =
    card.kind === 'source' && card.file && card.evidenceId
      ? project.chapters.get(card.file)?.sidecar.evidence.find((e) => e.id === card.evidenceId) ?? null
      : null
  const isSourceImage = card.kind === 'source' && /\.(png|jpe?g|webp|gif|svg)$/i.test(card.source)
  const sourceMissing =
    card.kind === 'source' &&
    ((!!card.evidenceId && !evObj) || (knownSources !== null && !knownSources.has(card.source)))

  const lost =
    (card.kind === 'paragraph' && !paraNode) ||
    (card.kind === 'figure' && !!card.ref && !figNode) ||
    (card.kind === 'note' && !noteObj) ||
    sourceMissing

  useEffect(() => {
    if (card.kind !== 'figure' && !isSourceImage) return
    let live = true
    const src = card.kind === 'figure' ? card.src : card.source
    const baseFile = card.kind === 'figure' ? (card.ref?.file ?? desk.path) : 'index.qmd'
    void desk.image(src, baseFile).then((url) => live && setImgUrl(url))
    return () => void (live = false)
  }, [card.kind === 'figure' ? card.src : card.kind === 'source' ? card.source : '', card.kind === 'figure' ? card.ref?.file : '', isSourceImage, desk])

  const initialQmd = useMemo(() => {
    if (!editing) return ''
    if (card.kind === 'idea') return card.text
    if (card.kind === 'paragraph' && paraNode) return toQmd(paraNode.type.schema.node('doc', null, [paraNode])).trim()
    return ''
  }, [editing, card.id])

  const commitEdit = (qmd: string) => {
    if (card.kind === 'idea') {
      canvasStore.commit(updateCard(canvas, card.id, (c) => (c.kind === 'idea' ? editIdeaCard(c, qmd, new Date().toISOString(), true) : c)))
    } else if (card.kind === 'paragraph' && paraNode) {
      desk.editParagraphText(card.ref, qmd)
    }
    onStopEdit()
  }

  const ideaHtml = useMemo(() => {
    if (card.kind !== 'idea' || !card.text.trim()) return ''
    try {
      const blocks = (parse(card.text).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
      return blocks.map((n) => nodeHtml(schema.nodeFromJSON(n))).join('')
    } catch {
      return qmdHtml(card.text)
    }
  }, [card.kind === 'idea' ? card.text : '', project.version])
  const paraHtml = useMemo(() => (card.kind === 'paragraph' && paraNode ? nodeHtml(paraNode) : ''), [paraNode, project.version])
  const noteText = card.kind === 'note' ? noteObj?.body || card.snapshot || t('（内容不明）') : ''
  const noteHtml = useMemo(() => (card.kind === 'note' ? qmdHtml(noteText) : ''), [noteText, project.version])
  const figCap = card.kind === 'figure' ? figNode?.textContent || card.caption || '' : ''
  const figCapHtml = useMemo(() => (figCap ? qmdInlineHtml(figCap) : ''), [figCap, project.version])
  const label = card.kind === 'paragraph' && paraNode?.type.name === 'div' ? divLabel(paraNode.attrs.attrs).name : ''
  const paraText =
    card.kind === 'paragraph'
      ? paraNode
        ? (paraNode.type.name === 'div' && paraNode.firstChild?.type.name === 'heading'
            ? paraNode.firstChild.textContent
            : topicSentence(paraNode.type.name === 'div' ? paraNode.child(0) : paraNode) || paraNode.textContent || paraNode.type.name)
        : project.lastText(card.ref) || card.snapshot || t('（内容不明）')
      : ''
  const richHtml = card.kind === 'idea' ? ideaHtml : card.kind === 'paragraph' ? (paraNode ? paraHtml : qmdHtml(paraText)) : card.kind === 'note' ? noteHtml : ''
  const imageBase = card.kind === 'paragraph' ? card.ref.file : card.kind === 'note' ? card.file : desk.path

  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setLightbox(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lightbox])

  useEffect(() => {
    const root = richRef.current
    if (editing || !root || !richHtml) return
    let live = true
    const label = t('画像を拡大')
    const attach = (fig: HTMLElement, img: HTMLImageElement) => {
      if (fig.querySelector('.canvas-fig-zoom')) return
      const wrap = document.createElement('span')
      wrap.className = 'canvas-fig-img-wrap'
      img.replaceWith(wrap)
      wrap.append(img)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'canvas-fig-zoom icon is-small'
      btn.setAttribute('aria-label', label)
      btn.title = label
      btn.innerHTML = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.4 10.4 13.5 13.5" /></svg>'
      btn.addEventListener('pointerdown', (e) => e.stopPropagation())
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const cap = fig.querySelector('figcaption')?.textContent?.trim() || img.alt || undefined
        setLightbox({ url: img.src, caption: cap })
      })
      wrap.append(btn)
    }
    root.querySelectorAll<HTMLElement>('figure[data-src]').forEach((fig) => {
      const existing = fig.querySelector<HTMLImageElement>('img')
      if (existing) return attach(fig, existing)
      void desk.image(fig.dataset.src!, imageBase).then((url) => {
        if (!live || !url || fig.querySelector('img')) return
        const img = document.createElement('img')
        img.src = url
        img.draggable = false
        fig.prepend(img)
        attach(fig, img)
      })
    })
    return () => void (live = false)
  }, [editing, richHtml, imageBase, desk])

  const noteKindClass = card.kind === 'note' && noteObj?.kind === 'todo' ? ' is-todo' : ''
  const noteDoneClass = card.kind === 'note' && noteObj?.done ? ' is-done' : ''
  const unplacedFigClass = card.kind === 'figure' && !card.ref ? ' is-unplaced' : ''
  const paraEvidences = useMemo(
    () => (card.kind === 'paragraph' ? (project.chapters.get(card.ref.file)?.sidecar.evidence.filter((e) => e.block === card.ref.block) ?? []) : []),
    [card, project.version],
  )
  const paraNotes = useMemo(
    () => (card.kind === 'paragraph' ? (project.chapters.get(card.ref.file)?.sidecar.notes.filter((n) => n.block === card.ref.block && !n.done) ?? []) : []),
    [card, project.version],
  )
  const sourceExcerpt =
    card.kind === 'source'
      ? evObj
        ? evObj.comment || (evObj.target.kind === 'text' ? evObj.target.quote.exact : '') || evObj.quote?.exact || ''
        : card.snapshot || ''
      : ''

  return (
    <div
      ref={setRef}
      data-canvas-card={card.id}
      data-card-kind={card.kind}
      className={`canvas-card is-${card.kind}${card.h !== undefined ? ' has-height' : ''}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${parked ? ' is-parked' : ''}${lost ? ' is-lost' : ''}${wireTarget ? ' is-wire-target' : ''}${justPlaced ? ' is-just-placed' : ''}${isHere ? ' is-here' : ''}${noteKindClass}${noteDoneClass}${unplacedFigClass}`}
      style={{ left: card.x, top: card.y, width: card.w ?? DEFAULT_CARD_W, ...(card.h !== undefined ? { height: card.h } : {}) }}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (card.kind === 'idea' || (card.kind === 'paragraph' && !lost && paraNode?.isTextblock)) onStartEdit()
      }}
    >
      {/* ヘッダ（キャンバス専用のカードは名無しにして用途を限定しない） */}
      {(card.kind !== 'idea' || lost) && (
        <div className="canvas-card-head">
          {card.kind === 'paragraph' && (
            <>
              {isHere && <i className="canvas-here-dot" title={t('いま編集している段落')} />}
              <span className="canvas-card-meta">{project.title(card.ref.file)}</span>
              {label && <span className="canvas-card-tag">{label}</span>}
            </>
          )}
          {card.kind === 'figure' && (
            <>
              <Icon name="image" />
              <span className="canvas-card-meta">{card.ref ? project.title(card.ref.file) : t('未配置の図')}</span>
              {figNode && labelOf(figNode.toJSON() as Json) && <span className="canvas-card-tag">#{labelOf(figNode.toJSON() as Json)}</span>}
            </>
          )}
          {card.kind === 'note' && (
            <>
              <Icon name={noteObj?.kind === 'todo' ? 'flag' : noteObj?.kind === 'plan' ? 'plan' : 'note'} />
              <span className="canvas-card-meta">
                {[noteObj?.kind ? t(DRAFT_NAMES[noteObj.kind]) : t('メモ'), project.title(card.file)].filter(Boolean).join(t(' ・ '))}
              </span>
            </>
          )}
          {card.kind === 'source' && (
            <>
              <Icon name="doc" />
              <span className="canvas-card-meta">{fileName(card.source)}</span>
              {evObj && <span className="canvas-card-tag">p.{evObj.target.page}</span>}
            </>
          )}
          {lost && <span className="canvas-lost-pill">{card.kind === 'source' ? t('資料にありません') : t('原稿にありません')}</span>}
        </div>
      )}

      {/* 本文 */}
      <div className="canvas-card-body">
        {editing ? (
          <CanvasCardEditor
            key={card.id}
            initialQmd={initialQmd}
            ariaLabel={card.kind === 'idea' ? t('カードの内容') : t('段落の内容')}
            onCommit={commitEdit}
          />
        ) : card.kind === 'idea' ? (
          card.text.trim() ? (
            <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: ideaHtml }} />
          ) : (
            <p className="canvas-card-text is-placeholder">{t('ダブルクリックして書く…')}</p>
          )
        ) : card.kind === 'paragraph' ? (
          <>
            <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: richHtml }} />
            {(paraEvidences.length > 0 || paraNotes.length > 0) && (
              <div className="canvas-ev-chips" onPointerDown={(e) => e.stopPropagation()}>
                {paraEvidences.map((ev, idx) => (
                  <button
                    key={ev.id}
                    type="button"
                    className="canvas-ev-chip"
                    title={t('クリックでキャンバスに資料を置く（⌥ で資料を開く）')}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (e.altKey || e.shiftKey) {
                        openSource?.(ev.source, ev.id)
                        return
                      }
                      const existing = canvas.cards.find(
                        (c) => c.kind === 'source' && (c.evidenceId === ev.id || (!c.evidenceId && c.source === ev.source)),
                      )
                      if (existing) {
                        requestFocusCard(existing.id)
                        return
                      }
                      const id = newId()
                      const nextCard: SourceCard = {
                        id,
                        kind: 'source',
                        x: Math.round(card.x - (DEFAULT_CARD_W + 48)),
                        y: Math.round(card.y + idx * 36),
                        source: ev.source,
                        file: card.ref.file,
                        evidenceId: ev.id,
                        snapshot: ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || fileName(ev.source),
                      }
                      canvasStore.commit(addCard(canvas, nextCard))
                    }}
                  >
                    <Icon name="doc" />
                    <span>{fileName(ev.source)}</span>
                  </button>
                ))}
                {paraNotes.map((n, idx) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`canvas-note-chip${n.kind === 'todo' ? ' is-todo' : ''}`}
                    title={t('クリックでキャンバスにメモを置く（⌥ で原稿を表示）')}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (e.altKey || e.shiftKey) {
                        desk.reveal(card.ref.file, { block: card.ref.block, quote: n.quote })
                        return
                      }
                      const existing = canvas.cards.find((c) => c.kind === 'note' && c.file === card.ref.file && c.noteId === n.id)
                      if (existing) {
                        requestFocusCard(existing.id)
                        return
                      }
                      const id = newId()
                      const nextCard: NoteCard = {
                        id,
                        kind: 'note',
                        x: Math.round(card.x + (card.w ?? DEFAULT_CARD_W) + 48),
                        y: Math.round(card.y + idx * 36),
                        file: card.ref.file,
                        noteId: n.id,
                        snapshot: n.body,
                      }
                      canvasStore.commit(addCard(canvas, nextCard))
                    }}
                  >
                    <Icon name={n.kind === 'todo' ? 'flag' : n.kind === 'plan' ? 'plan' : 'note'} />
                    <span>{n.body.replace(/\s+/g, ' ').trim().slice(0, 18) || t('メモ')}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : card.kind === 'figure' ? (
          <div className="canvas-fig-body">
            {imgUrl ? (
              <div className="canvas-fig-tray">
                <img src={imgUrl} alt={card.caption || card.src} draggable={false} />
                <button
                  type="button"
                  className="canvas-fig-zoom icon is-small"
                  aria-label={t('画像を拡大')}
                  title={t('画像を拡大')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => (e.stopPropagation(), setLightbox({ url: imgUrl, caption: figCap || undefined }))}
                >
                  <Icon name="search" />
                </button>
              </div>
            ) : (
              <p className="quiet">{card.src}</p>
            )}
            {figCap && <p className="canvas-fig-cap" dangerouslySetInnerHTML={{ __html: figCapHtml }} />}
          </div>
        ) : card.kind === 'source' ? (
          <div className="canvas-fig-body">
            {isSourceImage && imgUrl && (
              <div className="canvas-fig-tray">
                <img src={imgUrl} alt={fileName(card.source)} draggable={false} />
                <button
                  type="button"
                  className="canvas-fig-zoom icon is-small"
                  aria-label={t('画像を拡大')}
                  title={t('画像を拡大')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => (e.stopPropagation(), setLightbox({ url: imgUrl, caption: fileName(card.source) }))}
                >
                  <Icon name="search" />
                </button>
              </div>
            )}
            {sourceExcerpt ? (
              <p className="canvas-card-text">{sourceExcerpt}</p>
            ) : !isSourceImage ? (
              <p className="quiet">{card.source}</p>
            ) : null}
          </div>
        ) : (
          <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: noteHtml }} />
        )}
      </div>
      {lightbox &&
        createPortal(
          <div
            className="canvas-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={t('画像を拡大')}
            onClick={() => setLightbox(null)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="canvas-lightbox-inner" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="canvas-lightbox-close icon" aria-label={t('閉じる')} onClick={() => setLightbox(null)}>
                <Icon name="x" />
              </button>
              <div className="canvas-lightbox-frame">
                <img src={lightbox.url} alt={lightbox.caption ?? ''} />
              </div>
              {lightbox.caption && <p className="canvas-lightbox-cap">{lightbox.caption}</p>}
            </div>
          </div>,
          document.body,
        )}

      {/* 孤立カードの下部アクション */}
      {!editing && card.kind === 'paragraph' && lost && (
        <div className="canvas-lost-acts">
          <button type="button" className="btn is-small is-fill" onClick={() => onRevertOrphan(paraText)}>
            <Icon name="restore" />
            {t('カードに戻す')}
          </button>
          <button type="button" className="icon is-small is-danger" aria-label={t('キャンバスから外す')} title={t('キャンバスから外す')} onClick={onRemove}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {/* ホバー／選択時のフローティングアクション */}
      {!editing && !(card.kind === 'paragraph' && lost) && (
        <div className="canvas-card-acts float" onPointerDown={(e) => e.stopPropagation()}>
          {card.kind === 'idea' && (
            <>
              <button type="button" className="btn is-small" onClick={() => startPlacingIdea(card.id, card.text)}>
                <Icon name="into" />
                {t('原稿に入れる…')}
              </button>
              <button type="button" className="icon is-small" aria-label={t('編集')} title={t('編集')} onClick={onStartEdit}>
                <Icon name="pencil" />
              </button>
            </>
          )}
          {card.kind === 'paragraph' && !lost && (
            <>
              <button type="button" className="icon is-small" aria-label={t('原稿で表示')} title={t('原稿で表示')} onClick={() => desk.reveal(card.ref.file, { block: card.ref.block, quote: null })}>
                <Icon name="goto" />
              </button>
              {paraNode?.isTextblock && (
                <button type="button" className="icon is-small" aria-label={t('編集')} title={t('編集')} onClick={onStartEdit}>
                  <Icon name="pencil" />
                </button>
              )}
            </>
          )}
          {card.kind === 'figure' && card.ref && !lost && (
            <button type="button" className="icon is-small" aria-label={t('原稿で表示')} title={t('原稿で表示')} onClick={() => desk.reveal(card.ref!.file, { block: card.ref!.block, quote: null })}>
              <Icon name="goto" />
            </button>
          )}
          {card.kind === 'source' && !lost && openSource && (
            <button type="button" className="btn is-small" onClick={() => openSource(card.source, card.evidenceId ?? null)}>
              <Icon name="goto" />
              {t('資料を開く')}
            </button>
          )}
          <button
            type="button"
            className="icon is-small is-danger"
            aria-label={card.kind === 'idea' ? t('削除') : t('キャンバスから外す')}
            title={card.kind === 'idea' ? t('削除') : t('キャンバスから外す')}
            onClick={onRemove}
          >
            <Icon name={card.kind === 'idea' ? 'trash' : 'x'} />
          </button>
        </div>
      )}

      {/* 4辺の接続ポート */}
      {(['n', 'e', 's', 'w'] as PortSide[]).map((side) => (
        <span
          key={side}
          className={`canvas-port is-${side}`}
          title={t('ドラッグして矢印をつなぐ（⌥ で種類切替）')}
          onPointerDown={(e) => onPortDown(e, side)}
        />
      ))}

      {/* 4辺・4隅のリサイズハンドル（ダブルクリックで高さを自動に戻す） */}
      {!editing && (
        <>
          {(['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as ResizeDir[]).map((dir) => (
            <div
              key={dir}
              className={`canvas-card-resize is-${dir}`}
              onPointerDown={(e) => onResizeDown(e, dir)}
              onDoubleClick={(e) => {
                e.stopPropagation()
                onResizeReset()
              }}
            />
          ))}
        </>
      )}
    </div>
  )
}

function AddFromManuscriptPicker({ center, close }: { center: { x: number; y: number }; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const { canvas, canvasStore } = project
  const box = useOutside<HTMLDivElement>(true, close)
  const [tab, setTab] = useState<'paragraph' | 'figure' | 'note' | 'source'>('paragraph')
  const [query, setQuery] = useState('')
  const [sourceFiles, setSourceFiles] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void project.backend.listSources().then((list) => live && setSourceFiles(list), () => {})
    return () => void (live = false)
  }, [project])
  const q = query.trim().toLowerCase()

  const paragraphs = useMemo(() => {
    const out: { ref: Ref; chapter: string; text: string }[] = []
    for (const file of project.shelf) {
      const ch = project.title(file)
      project.chapters.get(file)?.doc.forEach((n) => {
        if (n.type.name === 'frontmatter' || n.type.name === 'figure' || !n.attrs.bid) return
        const text = topicSentence(n.type.name === 'div' ? n.child(0) : n) || n.textContent.trim()
        if (!text) return
        if (!q || text.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) out.push({ ref: { file, block: n.attrs.bid }, chapter: ch, text })
      })
    }
    return out.slice(0, 60)
  }, [project.version, q])

  const figures = useMemo(() => {
    const out: { ref: Ref; chapter: string; src: string; caption: string }[] = []
    for (const file of project.shelf) {
      const ch = project.title(file)
      project.chapters.get(file)?.doc.forEach((n) => {
        if (n.type.name !== 'figure' || !n.attrs.bid) return
        const src = String(n.attrs.src ?? '')
        const caption = n.textContent.trim() || parseAttrs(n.attrs.attrs).id || src
        if (!q || caption.toLowerCase().includes(q) || src.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) {
          out.push({ ref: { file, block: n.attrs.bid }, chapter: ch, src, caption })
        }
      })
    }
    return out
  }, [project.version, q])

  const notes = useMemo(() => {
    const out: { file: string; noteId: string; chapter: string; body: string }[] = []
    for (const file of project.shelf) {
      const ch = project.title(file)
      for (const n of project.chapters.get(file)?.sidecar.notes ?? []) {
        if (!q || n.body.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) {
          out.push({ file, noteId: n.id, chapter: ch, body: n.body })
        }
      }
    }
    return out.slice(0, 60)
  }, [project.version, q])

  const offset = (canvas.cards.length % 5) * 18
  const placeAt = { x: Math.round(center.x - DEFAULT_CARD_W / 2 + offset), y: Math.round(center.y - DEFAULT_CARD_H / 2 + offset) }

  const addImageFile = async () => {
    const files = await choose('image/*')
    const [file] = files
    if (!file) return
    const data = new Uint8Array(await file.arrayBuffer())
    const path = await project.backend.addFile('figures', file.name, data)
    const card: FigureCard = { id: newId(), kind: 'figure', ...placeAt, src: path, caption: file.name }
    canvasStore.commit(addCard(canvas, card))
    close()
  }

  return (
    <div ref={box} className="canvas-picker float" onPointerDown={(e) => e.stopPropagation()}>
      <div className="canvas-picker-head">
        <div className="seg" role="tablist">
          <button type="button" role="tab" className={tab === 'paragraph' ? 'is-on' : ''} aria-selected={tab === 'paragraph'} onClick={() => setTab('paragraph')}>
            {t('段落')}
          </button>
          <button type="button" role="tab" className={tab === 'figure' ? 'is-on' : ''} aria-selected={tab === 'figure'} onClick={() => setTab('figure')}>
            {t('図')}
          </button>
          <button type="button" role="tab" className={tab === 'note' ? 'is-on' : ''} aria-selected={tab === 'note'} onClick={() => setTab('note')}>
            {t('メモ')}
          </button>
          <button type="button" role="tab" className={tab === 'source' ? 'is-on' : ''} aria-selected={tab === 'source'} onClick={() => setTab('source')}>
            {t('資料')}
          </button>
        </div>
        <input type="search" aria-label={t('絞り込み')} placeholder={t('絞り込み…')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </div>
      <div className="canvas-picker-list">
        {tab === 'paragraph' &&
          (paragraphs.length ? (
            paragraphs.map((item) => {
              const already = !!findCardByRef(canvas, item.ref)
              return (
                <button
                  key={refKey(item.ref)}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: ParagraphCard = { id: newId(), kind: 'paragraph', ...placeAt, ref: item.ref, snapshot: item.text }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.text.slice(0, 72)}</span>
                </button>
              )
            })
          ) : (
            <p className="quiet">{t('該当する段落がありません')}</p>
          ))}
        {tab === 'figure' && (
          <>
            <button type="button" className="canvas-picker-item is-action" onClick={() => void addImageFile()}>
              <Icon name="image" />
              <span>{t('画像ファイルを追加…')}</span>
            </button>
            {figures.map((item) => {
              const already = !!findCardByRef(canvas, item.ref)
              return (
                <button
                  key={refKey(item.ref)}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: FigureCard = { id: newId(), kind: 'figure', ...placeAt, ref: item.ref, src: item.src, caption: item.caption }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.caption.slice(0, 72)}</span>
                </button>
              )
            })}
          </>
        )}
        {tab === 'note' &&
          (notes.length ? (
            notes.map((item) => {
              const already = canvas.cards.some((c) => c.kind === 'note' && c.file === item.file && c.noteId === item.noteId)
              return (
                <button
                  key={`${item.file}#${item.noteId}`}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: NoteCard = { id: newId(), kind: 'note', ...placeAt, file: item.file, noteId: item.noteId, snapshot: item.body }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.body.slice(0, 72)}</span>
                </button>
              )
            })
          ) : (
            <p className="quiet">{t('該当するメモがありません')}</p>
          ))}
        {tab === 'source' &&
          (() => {
            const evItems = project.shelf.flatMap((file) => {
              const ch = project.title(file)
              return (project.chapters.get(file)?.sidecar.evidence ?? [])
                .filter((ev) => {
                  const txt = `${fileName(ev.source)} ${ev.comment} ${ev.target.kind === 'text' ? ev.target.quote.exact : ''} ${ch}`.toLowerCase()
                  return !q || txt.includes(q)
                })
                .map((ev) => ({ file, ch, ev }))
            })
            const fileItems = sourceFiles.filter((src) => !q || fileName(src).toLowerCase().includes(q) || src.toLowerCase().includes(q))
            if (!evItems.length && !fileItems.length) return <p className="quiet">{t('該当する資料がありません')}</p>
            return (
              <>
                {fileItems.map((src) => {
                  const already = canvas.cards.some((c) => c.kind === 'source' && !c.evidenceId && c.source === src)
                  return (
                    <button
                      key={`src:${src}`}
                      type="button"
                      className="canvas-picker-item"
                      disabled={already}
                      onClick={() => {
                        const card: SourceCard = { id: newId(), kind: 'source', ...placeAt, source: src }
                        canvasStore.commit(addCard(canvas, card))
                        close()
                      }}
                    >
                      <small>{t('資料')}</small>
                      <span>{fileName(src)}</span>
                    </button>
                  )
                })}
                {evItems.map(({ file, ch, ev }) => {
                  const already = canvas.cards.some((c) => c.kind === 'source' && c.evidenceId === ev.id)
                  const excerpt = ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || fileName(ev.source)
                  return (
                    <button
                      key={`ev:${file}#${ev.id}`}
                      type="button"
                      className="canvas-picker-item"
                      disabled={already}
                      onClick={() => {
                        const card: SourceCard = {
                          id: newId(),
                          kind: 'source',
                          ...placeAt,
                          source: ev.source,
                          file,
                          evidenceId: ev.id,
                          snapshot: excerpt,
                        }
                        canvasStore.commit(addCard(canvas, card))
                        close()
                      }}
                    >
                      <small>{[fileName(ev.source), ch, `p.${ev.target.page}`].join(t(' ・ '))}</small>
                      <span>{excerpt.slice(0, 72)}</span>
                    </button>
                  )
                })}
              </>
            )
          })()}
      </div>
    </div>
  )
}

function GroupJumpMenu({
  groups,
  cards,
  jump,
  close,
}: {
  groups: CanvasGroup[]
  cards: CanvasCard[]
  jump: (g: CanvasGroup) => void
  close: () => void
}) {
  const box = useOutside<HTMLDivElement>(true, close)
  return (
    <div ref={box} className="canvas-group-menu float" role="menu" onPointerDown={(e) => e.stopPropagation()}>
      {groups.map((g) => (
        <button key={g.id} type="button" role="menuitem" onClick={() => jump(g)}>
          <i className={`canvas-tone-dot tone-${g.tone ?? 'default'}`} />
          <span className="grow">{g.title || t('無題のグループ')}</span>
          <small className="num">{t('{n}枚', { n: cardsInGroup(g, cards).length })}</small>
        </button>
      ))}
    </div>
  )
}
