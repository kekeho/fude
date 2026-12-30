import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  markJustPlaced,
  requestFocusCard,
  resolveManuscriptGap,
  setActiveSurface,
  updateIdeaDrag,
  useCanvasInteraction,
} from '../canvas/drag'
import { clamp, edgeCurve, portPoint, type PortSide, type ResizeDir } from '../canvas/geometry'
import {
  addCard,
  addGroup,
  addLooseEdge,
  cardRef,
  cardsInGroup,
  DEFAULT_CARD_H,
  DEFAULT_CARD_W,
  findCardByRef,
  moveCards,
  removeLooseEdge,
  revertParagraphCard,
  setCardPositions,
  setGroupPosition,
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
import { newId } from '../editor/ids'
import { type Json } from '../qmd/parse'
import { t } from '../i18n'
import { canvasRef, refKey, refuse, type Edge, type Ref } from '../logic/graph'
import { cmdKey } from '../platform/keys'
import { remember } from '../settings'
import { plain } from '../sidecar/match'
import { CanvasCardView } from './CanvasCard'
import { AddFromManuscriptPicker, GroupJumpMenu } from './CanvasPickers'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'

type ArrowKind = 'logic' | 'loose'

const TONES: GroupTone[] = ['default', 'accent', 'evidence', 'note', 'todo']
const TONE_LABELS: Record<GroupTone, () => string> = {
  default: () => t('無色'),
  accent: () => t('アクセント'),
  evidence: () => t('緑'),
  note: () => t('黄'),
  todo: () => t('紫'),
}
const MIN_ZOOM = 0.25
const MAX_ZOOM = 2.5

type SelectedEdge = { kind: 'logic'; id: string } | { kind: 'loose'; id: string }

interface WireDraft {
  fromCardId: string
  fromSide: PortSide
  x: number
  y: number
  kind: ArrowKind
  hoverCardId: string | null
}

export function CanvasPane({
  openSource,
  addReference,
  openReferences,
}: {
  openSource?: (source: string, evidenceId?: string | null) => void
  addReference?: (query: string) => void
  openReferences?: (key?: string) => void
} = {}) {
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

  const sanitizeVp = (raw: CanvasViewport | null | undefined): CanvasViewport => ({
    x: Number.isFinite(raw?.x) ? Math.round(raw!.x) : 40,
    y: Number.isFinite(raw?.y) ? Math.round(raw!.y) : 40,
    zoom: Number.isFinite(raw?.zoom) && raw!.zoom > 0 ? Math.round(clamp(raw!.zoom, MIN_ZOOM, MAX_ZOOM) * 1000) / 1000 : 1,
  })
  const vpStore = useMemo(() => remember<CanvasViewport>(`canvas-view:${project.info.path}`, { x: 40, y: 40, zoom: 1 }), [project.info.path])
  const [vp, setVp] = useState<CanvasViewport>(() => sanitizeVp(vpStore.get()))
  const vpRef = useRef(vp)
  vpRef.current = vp
  const updateVp = (next: CanvasViewport) => {
    const clamped = sanitizeVp(next)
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

  // 進行中のウィンドウポインタリスナをアンマウント時に確実に解放する。
  const gestureCleanupRef = useRef<(() => void) | null>(null)
  const runGesture = (move: (ev: PointerEvent) => void, end: (ev: PointerEvent, cancelled: boolean) => void) => {
    gestureCleanupRef.current?.()
    const finish = (cancelled: boolean) => (ev: PointerEvent) => {
      cleanup()
      end(ev, cancelled)
    }
    const onUp = finish(false)
    const onCancel = finish(true)
    const cleanup = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      if (gestureCleanupRef.current === cleanup) gestureCleanupRef.current = null
    }
    gestureCleanupRef.current = cleanup
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }
  useEffect(
    () => () => {
      gestureCleanupRef.current?.()
      updateIdeaDrag(null)
    },
    [],
  )

  // カードの実測高さ（非同期の画像読み込み完了時も含む）を測って矢印の接続点を合わせる。
  useLayoutEffect(() => {
    const measure = () => {
      setHeights((prev) => {
        const next: Record<string, number> = {}
        let changed = Object.keys(prev).length !== canvas.cards.length
        for (const c of canvas.cards) {
          const h = cardEls.current.get(c.id)?.offsetHeight ?? DEFAULT_CARD_H
          next[c.id] = h
          if (prev[c.id] !== h) changed = true
        }
        return changed ? next : prev
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    for (const c of canvas.cards) {
      const el = cardEls.current.get(c.id)
      if (el) ro.observe(el)
    }
    return () => ro.disconnect()
  }, [canvas.cards, editingCard, project.version])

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

  // Space キーで一時パンモード（フォーカス喪失時は確実に解除する）
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' &&
        !e.repeat &&
        !document.activeElement?.closest('input, textarea, [contenteditable="true"], .canvas-card-prosemirror')
      ) {
        setSpacePan(true)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePan(false)
    }
    const clear = () => setSpacePan(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
    }
  }, [])

  // ホイールによるパン・ズーム（non-passive でピンチズームを抑止）
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const cur = vpRef.current
      if (!e.ctrlKey && !e.metaKey) {
        const body = (e.target as HTMLElement | null)?.closest<HTMLElement>('.canvas-card.has-height .canvas-card-body')
        if (body && body.scrollHeight > body.clientHeight + 1) return
      }
      e.preventDefault()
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
    if (rect.width <= 0 || rect.height <= 0) return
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
    const availW = Math.max(1, rect.width - pad * 2)
    const availH = Math.max(1, rect.height - pad * 2)
    const zoom = clamp(Math.min(availW / bw, availH / bh, 1), MIN_ZOOM, MAX_ZOOM)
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
    if (rect.width <= 0 || rect.height <= 0) return
    const pad = 48
    const availW = Math.max(1, rect.width - pad * 2)
    const availH = Math.max(1, rect.height - pad * 2)
    const zoom = clamp(Math.min(availW / Math.max(1, g.w), availH / Math.max(1, g.h), 1), MIN_ZOOM, MAX_ZOOM)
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
    const card: FigureCard | ParagraphCard =
      node?.type.name === 'figure'
        ? {
            id,
            kind: 'figure',
            x: Math.round(pos.x - DEFAULT_CARD_W / 2),
            y: Math.round(pos.y - DEFAULT_CARD_H / 2),
            ref,
            src: String(node.attrs.src ?? ''),
            ...(node.textContent.trim() ? { caption: node.textContent.trim() } : {}),
          }
        : {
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
      runGesture(
        (ev) => {
          const pt = screenToWorld(ev.clientX, ev.clientY)
          setMarquee({ x1: start.x, y1: start.y, x2: pt.x, y2: pt.y })
        },
        (ev) => {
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
        },
      )
      return
    }

    if (e.button === 0 || e.button === 1) {
      e.preventDefault()
      setSelectedCards(new Set())
      setSelectedGroup(null)
      const startX = e.clientX
      const startY = e.clientY
      const orig = vpRef.current
      runGesture(
        (ev) => updateVp({ x: orig.x + (ev.clientX - startX), y: orig.y + (ev.clientY - startY), zoom: orig.zoom }),
        () => {},
      )
    }
  }

  // ───── カード移動 & 原稿へのドロップ ─────
  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, card: CanvasCard) => {
    setActiveSurface('canvas')
    if (e.button !== 0 || editingCard === card.id) return
    if ((e.target as HTMLElement).closest('button, input, textarea, .canvas-card-prosemirror, .canvas-port, .canvas-card-resize')) return
    if (e.pointerType === 'touch') {
      const body = (e.target as HTMLElement).closest<HTMLElement>('.canvas-card.has-height .canvas-card-body')
      if (body && body.scrollHeight > body.clientHeight + 1) return
    }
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
    const origPos = new Map(
      project.canvas.cards.filter((c) => nextSelected.has(c.id)).map((c) => [c.id, { x: c.x, y: c.y }]),
    )
    const dragKey = `drag:${[...nextSelected].sort().join(',')}`
    let moved = false
    const canDropToManuscript = card.kind === 'idea' && nextSelected.size === 1

    runGesture(
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return
        moved = true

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
        const dx = (ev.clientX - startX) / vpRef.current.zoom
        const dy = (ev.clientY - startY) / vpRef.current.zoom
        const nextPos = new Map<string, { x: number; y: number }>()
        for (const [id, p] of origPos) nextPos.set(id, { x: p.x + dx, y: p.y + dy })
        canvasStore.commit(setCardPositions(project.canvas, nextPos), project.logic, dragKey)
      },
      (ev, cancelled) => {
        canvasStore.pause()
        if (canDropToManuscript) {
          const hit = cancelled ? { overManuscript: false, insertPos: null } : resolveManuscriptGap(desk, ev.clientX, ev.clientY)
          updateIdeaDrag(null)
          if (cancelled) {
            const restored = setCardPositions(project.canvas, origPos)
            if (restored !== project.canvas) project.applyCanvasSnapshot(restored, project.logic)
            return
          }
          if (moved && hit.overManuscript && hit.insertPos !== null) {
            // 原稿へドロップしたときは、ドラッグ前のキャンバス位置を保つ。
            const restored = setCardPositions(project.canvas, origPos)
            if (restored !== project.canvas) project.applyCanvasSnapshot(restored, project.logic)
            const placed = desk.convertIdeaToParagraph(card.id, hit.insertPos, desk.path)
            if (placed) markJustPlaced(card.id)
          }
        }
      },
    )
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
    runGesture(
      (ev) => {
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
      },
      () => canvasStore.pause(),
    )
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
    const startX = e.clientX
    const startY = e.clientY
    const origGroup = { x: group.x, y: group.y }
    const origCards = withCards
      ? new Map(cardsInGroup(group, project.canvas.cards).map((c) => [c.id, { x: c.x, y: c.y }]))
      : new Map<string, { x: number; y: number }>()
    const key = `drag:group:${group.id}`
    runGesture(
      (ev) => {
        const dx = (ev.clientX - startX) / vpRef.current.zoom
        const dy = (ev.clientY - startY) / vpRef.current.zoom
        const nextCards = new Map<string, { x: number; y: number }>()
        for (const [id, p] of origCards) nextCards.set(id, { x: p.x + dx, y: p.y + dy })
        canvasStore.commit(setGroupPosition(project.canvas, group.id, origGroup.x + dx, origGroup.y + dy, nextCards), project.logic, key)
      },
      () => canvasStore.pause(),
    )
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
    runGesture(
      (ev) => {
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
      },
      () => canvasStore.pause(),
    )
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

    runGesture(
      (ev) => {
        const w = screenToWorld(ev.clientX, ev.clientY)
        const hover = document
          .elementsFromPoint(ev.clientX, ev.clientY)
          .map((el) => (el as HTMLElement).closest<HTMLElement>('[data-canvas-card]')?.dataset.canvasCard)
          .find((id) => id && id !== fromCard.id) ?? null
        const kind: ArrowKind = ev.altKey ? (arrowMode === 'logic' ? 'loose' : 'logic') : arrowMode
        setWire({ fromCardId: fromCard.id, fromSide: side, x: w.x, y: w.y, kind, hoverCardId: hover })
      },
      (ev) => {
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
          const edge: Edge = { id, from: fromRef, to: toRef, note: '', ...project.sightOf(fromRef) }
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
      },
    )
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
        if (c && (c.kind === 'idea' || (c.kind === 'paragraph' && project.block(c.ref)?.isTextblock))) {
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
        } else if (selectedEdge) {
          e.preventDefault()
          if (selectedEdge.kind === 'logic') {
            canvasStore.commit(canvas, { ...logic, edges: logic.edges.filter((x) => x.id !== selectedEdge.id) })
          } else {
            canvasStore.commit(removeLooseEdge(canvas, selectedEdge.id))
          }
          setSelectedEdge(null)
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
      const nextLogic = { ...logic, edges: [...logic.edges, { id, from: fromRef, to: toRef, note: edgePopover.edge.label, ...project.sightOf(fromRef) }] }
      canvasStore.commit(nextCanvas, nextLogic)
      setSelectedEdge({ kind: 'logic', id })
    } else if (edgePopover.kind === 'logic' && toKind === 'loose') {
      const nextLogic = { ...logic, edges: logic.edges.filter((e) => e.id !== edgePopover.edge.id) }
      const existing = canvas.edges.find(
        (e) =>
          (e.from === edgePopover.from.id && e.to === edgePopover.to.id) ||
          (e.from === edgePopover.to.id && e.to === edgePopover.from.id),
      )
      if (existing) {
        const note = edgePopover.edge.note.trim()
        const cur = existing.label.trim()
        const combined = !note || cur === note || cur.includes(note) ? existing.label : !cur ? edgePopover.edge.note : `${existing.label}\n${edgePopover.edge.note}`
        const nextCanvas = combined !== existing.label ? updateLooseEdge(canvas, existing.id, { label: combined }) : canvas
        canvasStore.commit(nextCanvas, nextLogic)
        setSelectedEdge({ kind: 'loose', id: existing.id })
      } else {
        const id = newId()
        const nextCanvas = addLooseEdge(canvas, { id, from: edgePopover.from.id, to: edgePopover.to.id, dir: 'forward', label: edgePopover.edge.note })
        canvasStore.commit(nextCanvas, nextLogic)
        setSelectedEdge({ kind: 'loose', id })
      }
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
                        aria-label={TONE_LABELS[tone]()}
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
        <svg className="canvas-edges">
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
                role="button"
                tabIndex={0}
                aria-label={edge.note ? `${t('論理')}: ${edge.note}` : t('論理')}
                data-canvas-edge={`logic:${edge.id}`}
                className={`canvas-edge is-logic${isOn ? ' is-on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedEdge({ kind: 'logic', id: edge.id })
                }}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    setSelectedEdge({ kind: 'logic', id: edge.id })
                  } else if (e.key === 'Backspace' || e.key === 'Delete') {
                    e.preventDefault()
                    e.stopPropagation()
                    canvasStore.commit(canvas, { ...logic, edges: logic.edges.filter((x) => x.id !== edge.id) })
                    if (isOn) setSelectedEdge(null)
                  }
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
                role="button"
                tabIndex={0}
                aria-label={edge.label ? `${t('ゆるい')}: ${edge.label}` : t('ゆるい')}
                data-canvas-edge={`loose:${edge.id}`}
                className={`canvas-edge is-loose${isOn ? ' is-on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setSelectedEdge({ kind: 'loose', id: edge.id })
                }}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    setSelectedEdge({ kind: 'loose', id: edge.id })
                  } else if (e.key === 'Backspace' || e.key === 'Delete') {
                    e.preventDefault()
                    e.stopPropagation()
                    canvasStore.commit(removeLooseEdge(canvas, edge.id))
                    if (isOn) setSelectedEdge(null)
                  }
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
                role="button"
                tabIndex={0}
                aria-label={ev.label ? `${t('資料')}: ${ev.label}` : t('資料')}
                data-canvas-edge={`evidence:${ev.evidenceId}`}
                className="canvas-edge is-evidence"
                onClick={(e) => {
                  e.stopPropagation()
                  openSource?.(ev.source, ev.evidenceId)
                }}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    openSource?.(ev.source, ev.evidenceId)
                  }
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
                role="button"
                tabIndex={0}
                aria-label={t('メモ')}
                data-canvas-edge={`note:${ne.noteId}`}
                className={`canvas-edge is-note-link${ne.isTodo ? ' is-todo' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  desk.reveal(ne.file, { block: ne.block, quote: ne.quote })
                }}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    desk.reveal(ne.file, { block: ne.block, quote: ne.quote })
                  }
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
          <CanvasCardView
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
            addReference={addReference}
            openReferences={openReferences}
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
