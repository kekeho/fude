import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { boundsOf, drawItem, ordered, placeOf, rectOf, wordsRect, SIZE, type Rect } from '../../figure/draw'
import { labelRuns, unknownCommands, widthOf } from '../../figure/label'
import { anchor, byId, GRID, move, newId, patch, pathOf, pointOn, round, type End, type Event, type Figure, type Interval, type Item, type Link, type Point, type Process, type Shape, type Shaped } from '../../figure/model'
import { SIZES } from '../../figure/symbols'
import { edgeUp, inRatio, lineUp, type Guide } from '../../figure/snap'
import type { FigureStore } from '../../figure/store'
import { TOUCH } from '../../platform/screen'
import { composing } from '../hooks'
import { Icon } from '../icons'
import { t } from '../../i18n'

export type Tool = 'pick' | 'process' | 'event' | 'interval' | 'link' | 'box' | 'text'

/** 指では、つまみや線を大きめに押せるようにする。 */
const REACH = TOUCH ? 2 : 1
const NEAR_LINE = 22

interface View {
  /** 左上に見えている所と、1単位が何ピクセルか。 */
  x: number
  y: number
  k: number
}
type Knob = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'from' | 'to' | 'bend'
type Drag =
  | { kind: 'move'; start: Point; base: Figure; ids: ReadonlySet<string>; lead: Point }
  | { kind: 'knob'; id: string; knob: Knob; base: Figure }
  | { kind: 'band'; start: Point; now: Point; keep: ReadonlySet<string> }
  | { kind: 'box'; start: Point; now: Point }
  | { kind: 'interval'; on: string; start: number; now: number }
  | { kind: 'link'; from: End; at: Point; now: Point }
  | { kind: 'pan'; start: Point; view: View }

const EDGES: { id: Knob; x: number; y: number }[] = [
  { id: 'nw', x: 0, y: 0 }, { id: 'n', x: 0.5, y: 0 }, { id: 'ne', x: 1, y: 0 }, { id: 'e', x: 1, y: 0.5 },
  { id: 'se', x: 1, y: 1 }, { id: 's', x: 0.5, y: 1 }, { id: 'sw', x: 0, y: 1 }, { id: 'w', x: 0, y: 0.5 },
]

/** 線や点は細いので、まわりも押せるようにする。 */
function grab(f: Figure, i: Item, macros: Record<string, string>) {
  const label = wordsRect(f, i, macros)
  const zone = (r: Rect, pad = 0) => <rect x={r.x - pad} y={r.y - pad} width={r.w + 2 * pad} height={r.h + 2 * pad} />
  let body = null
  if (i.kind === 'process') body = zone({ x: i.x, y: i.y - 7 * REACH, w: i.w, h: 14 * REACH })
  else if (i.kind === 'event') {
    const p = pointOn(f, i)
    body = <circle cx={p.x} cy={p.y} r={9 * REACH} />
  } else if (i.kind === 'interval') body = zone(rectOf(f, i, macros, false), 3 * REACH)
  else if (i.kind === 'link') {
    const { from, to, via } = pathOf(f, i)
    body = <path d={via ? `M${from.x} ${from.y}Q${via.x} ${via.y} ${to.x} ${to.y}` : `M${from.x} ${from.y}L${to.x} ${to.y}`} fill="none" stroke="transparent" strokeWidth={12 * REACH} />
  } else if (i.kind === 'box') {
    // 囲みの枠は、縁と名前だけを押せるようにする。中のものを選べなくなるため。
    body = i.shape === 'area' ? <rect x={i.x} y={i.y} width={i.w} height={i.h} fill="none" stroke="transparent" strokeWidth={12 * REACH} /> : zone(i)
  }
  return (
    <g fill="transparent" className="grab">
      {body}
      {label && zone(label, 2)}
    </g>
  )
}

const Drawn = memo(function Drawn({ html }: { html: string }) {
  return <g dangerouslySetInnerHTML={{ __html: html }} />
})

export function Board({ store, tool, setTool, shape }: { store: FigureStore; tool: Tool; setTool: (t: Tool) => void; /** 図形の道具で置く形。 */ shape: Shape }) {
  const { figure, chosen, macros } = store
  const stage = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  /** そろったことを示す線。動かしているあいだだけ出す。 */
  const [guides, setGuides] = useState<Guide[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [aim, setAim] = useState<Point | null>(null)
  const touches = useRef(new Map<number, Point>())
  const pinch = useRef<{ gap: number; mid: Point; view: View } | null>(null)
  const lastHit = useRef<string | undefined>(undefined)

  useLayoutEffect(() => {
    const el = stage.current!
    const read = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const fit = useCallback((): View => {
    const b = boundsOf(store.figure, store.figure.items, macros) ?? { x: 0, y: 0, w: 640, h: 260 }
    const k = Math.min(1.6, (size.w - 60) / Math.max(b.w, 200), (size.h - 90) / Math.max(b.h, 120))
    return { k, x: b.x + b.w / 2 - size.w / 2 / k, y: b.y + b.h / 2 - size.h / 2 / k }
  }, [store, size, macros])
  const now = view ?? (size.w ? fit() : { x: 0, y: 0, k: 1 })
  // 描いているあいだに見え方が動かないように、初めの大きさのまま保つ。
  useEffect(() => void (!view && size.w && setView(fit())), [size.w > 0])

  const zoom = (by: number, at: Point = { x: size.w / 2, y: size.h / 2 }) => {
    const k = Math.max(0.3, Math.min(5, now.k * by))
    setView({ k, x: now.x + at.x / now.k - at.x / k, y: now.y + at.y / now.k - at.y / k })
  }
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const nowRef = useRef(now)
  nowRef.current = now
  useEffect(() => {
    const el = stage.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) zoomRef.current(Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top })
      else setView({ ...nowRef.current, x: nowRef.current.x + e.deltaX / nowRef.current.k, y: nowRef.current.y + e.deltaY / nowRef.current.k })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = stage.current!.getBoundingClientRect()
    return { x: now.x + (e.clientX - r.left) / now.k, y: now.y + (e.clientY - r.top) / now.k }
  }
  const snap = (v: number, free: boolean) => (free ? Math.round(v) : round(v))
  const near = NEAR_LINE / Math.max(1, now.k * 0.8)

  const lineAt = (p: Point): Process | undefined =>
    figure.items.filter((i): i is Process => i.kind === 'process' && p.x >= i.x - 6 && p.x <= i.x + i.w + 6 && Math.abs(p.y - i.y) < near).sort((a, b) => Math.abs(a.y - p.y) - Math.abs(b.y - p.y))[0]
  /** 矢印の端がつながるもの。箱、線の上のイベント、線（つながったらイベントを作る）。 */
  const endAt = (p: Point, free: boolean): End & { line?: string } => {
    const e = figure.items.filter((i): i is Event => i.kind === 'event').find((i) => Math.hypot(pointOn(figure, i).x - p.x, pointOn(figure, i).y - p.y) < 11 * REACH)
    if (e) return { on: e.id, ...pointOn(figure, e) }
    const b = figure.items.findLast((i): i is Shaped => i.kind === 'box' && i.shape !== 'area' && p.x >= i.x - 4 && p.x <= i.x + i.w + 4 && p.y >= i.y - 4 && p.y <= i.y + i.h + 4)
    if (b) return { on: b.id, x: b.x + b.w / 2, y: b.y + b.h / 2 }
    const l = lineAt(p)
    if (l) return { line: l.id, x: Math.max(l.x, Math.min(l.x + l.w, snap(p.x, free))), y: l.y }
    return { x: snap(p.x, free), y: snap(p.y, free) }
  }
  /** 線を指した端には、イベントを置いてつなぐ。 */
  const rooted = (f: Figure, end: End & { line?: string }): { f: Figure; end: End } => {
    if (!end.line) return { f, end: { ...(end.on && { on: end.on }), x: end.x, y: end.y } }
    const event: Event = { id: newId(f), kind: 'event', on: end.line, x: end.x, label: '', mark: 'dot', side: 'up' }
    return { f: { ...f, items: [...f.items, event] }, end: { on: event.id, x: end.x, y: end.y } }
  }

  const finishEdit = (text: string | null) => {
    const id = editing
    setEditing(null)
    const item = byId(store.figure, id ?? undefined)
    if (!item) return
    const label = text ?? item.label
    if (item.kind === 'text' && !label.trim()) {
      store.choose([item.id])
      return store.drop()
    }
    if (label !== item.label) store.patch(item.id, { label })
    stage.current?.focus()
  }

  // ───── 押す、引く、離す ─────

  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-draw')) {
      lastHit.current = undefined
      return
    }
    if (editing) return
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    stage.current!.focus()
    if (touches.current.size === 2) {
      // 2本目の指が触れたら、描くのをやめて、画面を動かす。
      lastHit.current = undefined
      if (drag && (drag.kind === 'move' || drag.kind === 'knob') && store.figure !== drag.base) store.revert()
      setDrag(null)
      setGuides([])
      const [a, b] = [...touches.current.values()]
      const r = stage.current!.getBoundingClientRect()
      pinch.current = { gap: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, view: now }
      return
    }
    if (touches.current.size > 2) return
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const p = at(e)
    const free = e.altKey
    if (e.button === 1) {
      lastHit.current = undefined
      return setDrag({ kind: 'pan', start: { x: e.clientX, y: e.clientY }, view: now })
    }
    if (e.button !== 0) {
      lastHit.current = undefined
      return
    }
    const target = e.target as Element
    const knob = target.closest<SVGElement>('[data-knob]')
    if (knob) {
      // 矢印の中央は bend つまみと重なるため、ダブルクリックでラベル編集できるようにする。
      lastHit.current = tool === 'pick' && knob.dataset.knob === 'bend' ? knob.dataset.of : undefined
      return setDrag({ kind: 'knob', id: knob.dataset.of!, knob: knob.dataset.knob as Knob, base: figure })
    }
    const hit = target.closest<SVGElement>('[data-id]')?.dataset.id
    lastHit.current = tool === 'pick' ? hit : undefined

    if (tool === 'process') {
      const last = figure.items.filter((i): i is Process => i.kind === 'process').at(-1)
      // `$p_1$` のように番号の付いた名前が続いていれば、次の番号にする。
      const named = /^(.*?)(\d+)(\D*)$/.exec(last?.label ?? '')
      store.add([{ id: newId(figure), kind: 'process', label: named ? `${named[1]}${Number(named[2]) + 1}${named[3]}` : '', x: last?.x ?? 48, y: snap(p.y, free), w: last?.w ?? 560, arrow: last?.arrow ?? true }])
    } else if (tool === 'event') {
      const l = lineAt(p)
      if (!l) return setAim(null)
      const item: Event = { id: newId(figure), kind: 'event', on: l.id, x: Math.max(l.x, Math.min(l.x + l.w, snap(p.x, free))), label: '', mark: 'dot', side: 'up' }
      store.add([item])
    } else if (tool === 'interval') {
      const l = lineAt(p)
      if (l) setDrag({ kind: 'interval', on: l.id, start: snap(p.x, free), now: snap(p.x, free) })
    } else if (tool === 'link') setDrag({ kind: 'link', from: endAt(p, free), at: p, now: p })
    else if (tool === 'box') setDrag({ kind: 'box', start: { x: snap(p.x, free), y: snap(p.y, free) }, now: { x: snap(p.x, free), y: snap(p.y, free) } })
    else if (tool === 'text') {
      const id = newId(figure)
      store.add([{ id, kind: 'text', label: '', x: snap(p.x, free), y: snap(p.y, free) + 5 }])
      setTool('pick')
      requestAnimationFrame(() => setEditing(id))
    } else if (hit) {
      const next = e.shiftKey ? new Set(chosen.has(hit) ? [...chosen].filter((x) => x !== hit) : [...chosen, hit]) : chosen.has(hit) ? chosen : new Set([hit])
      if (next !== chosen) store.choose(next)
      const item = byId(figure, hit)!
      if (next.has(hit)) setDrag({ kind: 'move', start: p, base: figure, ids: next, lead: leadOf(figure, item) })
    } else setDrag({ kind: 'band', start: p, now: p, keep: e.shiftKey ? chosen : new Set() })
  }

  const moveTo = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()]
      const r = stage.current!.getBoundingClientRect()
      const { gap, mid, view: v } = pinch.current
      const k = Math.max(0.3, Math.min(5, (v.k * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, gap)))
      const m = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }
      return setView({ k, x: v.x + mid.x / v.k - m.x / k, y: v.y + mid.y / v.k - m.y / k })
    }
    const p = at(e)
    const free = e.altKey
    if (!drag) {
      if (tool === 'event' || tool === 'interval' || tool === 'link') {
        const end = tool === 'link' ? endAt(p, free) : lineAt(p) ? { x: snap(p.x, free), y: lineAt(p)!.y, line: 'x' } : null
        setAim(end && ('line' in end || 'on' in end) ? { x: end.x, y: end.y } : null)
      } else if (aim) setAim(null)
      return
    }
    switch (drag.kind) {
      case 'pan':
        return setView({ ...drag.view, x: drag.view.x - (e.clientX - drag.start.x) / now.k, y: drag.view.y - (e.clientY - drag.start.y) / now.k })
      case 'move': {
        let [dx, dy] = [p.x - drag.start.x, p.y - drag.start.y]
        if (store.figure === drag.base && Math.hypot(dx, dy) * now.k < 4) return
        // ⇧ を押しているあいだは、縦か横だけに動かす。
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
        // 近くに相手があればそれにそろえ、なければマス目に合わせる。⌥ では、どちらにも合わせない。
        const still = { x: e.shiftKey && dx === 0, y: e.shiftKey && dy === 0 }
        const solid = (i: Item) => i.kind === 'box' || i.kind === 'text' || i.kind === 'process'
        const box = free ? null : boundsOf(drag.base, drag.base.items.filter((i) => drag.ids.has(i.id) && solid(i)), macros, false)
        const others = box ? drag.base.items.filter((i) => !drag.ids.has(i.id) && solid(i)).map((i) => rectOf(drag.base, i, macros, i.kind === 'text')) : []
        const met = box && lineUp({ ...box, x: box.x + dx, y: box.y + dy }, others, 6 / now.k)
        dx = still.x ? 0 : box && met?.x != null ? Math.round(met.x - box.x) : snap(drag.lead.x + dx, free) - drag.lead.x
        dy = still.y ? 0 : box && met?.y != null ? Math.round(met.y - box.y) : snap(drag.lead.y + dy, free) - drag.lead.y
        setGuides(box && met ? met.guides({ ...box, x: box.x + dx, y: box.y + dy }) : [])
        return store.set(move(drag.base, drag.ids, dx, dy), 'drag')
      }
      case 'knob': {
        const box = byId(drag.base, drag.id)
        if (box?.kind !== 'box') return store.set(pull(drag.base, drag.id, drag.knob, p, free, endAt), 'drag')
        // ⇧ を押しているあいだは、縦横の比を保つ。
        const keep = e.shiftKey && drag.knob.length === 2
        const others = free || keep ? [] : drag.base.items.filter((i) => i.id !== drag.id && i.kind === 'box').map((i) => rectOf(drag.base, i, macros, false))
        const met = edgeUp(box, drag.knob, p, others, 6 / now.k)
        const to = keep ? inRatio(box, drag.knob, p) : { x: met.x ?? snap(p.x, free), y: met.y ?? snap(p.y, free) }
        const next = pull(drag.base, drag.id, drag.knob, to, true, endAt)
        const after = byId(next, drag.id) as Shaped
        const lines = lineUp(after, others, 0.5).guides(after)
        setGuides(lines.filter((g) => !g.gap && ((g.axis === 'x' && met.x !== null) || (g.axis === 'y' && met.y !== null))))
        return store.set(next, 'drag')
      }
      case 'band': {
        const next = { ...drag, now: p }
        setDrag(next)
        const box = span(next.start, p)
        const inside = figure.items.filter((i) => overlaps(box, rectOf(figure, i, macros, false), i.kind === 'process' || (i.kind === 'box' && i.shape === 'area')))
        return store.choose(new Set([...drag.keep, ...inside.map((i) => i.id)]))
      }
      case 'box':
        return setDrag({ ...drag, now: { x: snap(p.x, free), y: snap(p.y, free) } })
      case 'interval':
        return setDrag({ ...drag, now: snap(p.x, free) })
      case 'link':
        return setDrag({ ...drag, now: p })
    }
  }

  const up = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId)
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = null
      return
    }
    const done = drag
    setDrag(null)
    setGuides([])
    if (!done) return
    const p = at(e)
    const free = e.altKey
    if (done.kind === 'move' || done.kind === 'knob') {
      store.pause()
      if (done.kind === 'knob' && (done.knob === 'from' || done.knob === 'to')) {
        // 線の上で離したら、そこにイベントを置いてつなぐ。
        const end = endAt(p, free)
        if (end.line) {
          const r = rooted(done.base, end)
          store.set(patch(r.f, done.id, { [done.knob]: r.end } as Partial<Link>), 'drag')
          store.pause()
        }
      }
    } else if (done.kind === 'box') {
      const r = span(done.start, done.now)
      const click = r.w < 12 || r.h < 12
      const id = newId(figure)
      const [w, h] = SIZES[shape] ?? [112, 48]
      store.add([{ id, kind: 'box', shape, label: '', ...(click ? { x: snap(done.start.x - w / 2, free), y: snap(done.start.y - h / 2, free), w, h } : r) }])
      setTool('pick')
      setEditing(id)
    } else if (done.kind === 'interval') {
      const l = byId(figure, done.on) as Process
      const [a, b] = [Math.max(l.x, Math.min(done.start, done.now)), Math.min(l.x + l.w, Math.max(done.start, done.now))]
      const id = newId(figure)
      const w = b - a < 16 ? Math.min(96, l.x + l.w - a) : b - a
      store.add([{ id, kind: 'interval', on: l.id, x: a, w, label: '', side: 'up' }])
      setEditing(id)
    } else if (done.kind === 'link') {
      if (Math.hypot(p.x - done.at.x, p.y - done.at.y) * now.k < 10) return
      const to = endAt(p, free)
      if (to.on && to.on === done.from.on) return
      const a = rooted(figure, done.from)
      const b = rooted(a.f, to)
      const link: Link = { id: newId(b.f), kind: 'link', from: a.end, to: b.end, label: '', head: 'end' }
      store.set({ ...b.f, items: [...b.f.items, link] })
      store.choose([link.id])
    }
  }

  const cancelled = () => {
    if (drag && (drag.kind === 'move' || drag.kind === 'knob') && store.figure !== drag.base) store.revert()
    lastHit.current = undefined
    touches.current.clear()
    pinch.current = null
    setDrag(null)
    setGuides([])
  }

  // ───── 描く ─────

  const drawn = useMemo(() => ordered(figure).map((i) => ({ i, html: drawItem(figure, i.id === editing ? { ...i, label: '' } : i, macros) })), [figure, macros, editing])
  const single = chosen.size === 1 ? byId(figure, [...chosen][0]) : undefined
  const edit = (id: string | undefined) => {
    if (id && byId(figure, id)) (store.choose([id]), setEditing(id))
  }
  useEffect(() => {
    // 欄の「ラベル」と Enter からも、図の上で文字を打てる。
    const el = stage.current!
    const open = () => store.chosen.size === 1 && setEditing([...store.chosen][0])
    el.addEventListener('edit-label', open)
    return () => el.removeEventListener('edit-label', open)
  }, [store])

  const rubber = drag?.kind === 'link' ? { a: anchor(figure, drag.from), b: endAt(drag.now, false) } : null
  const line = 1 / now.k
  return (
    <div
      ref={stage}
      className={`stage board tool-${tool}`}
      tabIndex={0}
      aria-label={t('図')}
      role="application"
      onPointerDown={down}
      onPointerMove={moveTo}
      onPointerUp={up}
      onPointerCancel={cancelled}
      onPointerLeave={() => setAim(null)}
      onDoubleClick={(e) => {
        if (tool !== 'pick' || editing || (e.target as Element).closest('.no-draw')) return
        edit((e.target as Element).closest<SVGElement>('[data-id]')?.dataset.id ?? lastHit.current)
      }}
    >
      {size.w > 0 && (
        <svg ref={svg} width={size.w} height={size.h} viewBox={`${now.x} ${now.y} ${size.w / now.k} ${size.h / now.k}`} fontFamily="'Hiragino Mincho ProN','Noto Serif CJK JP','Yu Mincho',serif" fontSize={SIZE} fill="#1a1e21">
          <defs>
            <pattern id="fig-grid" width={GRID * 2} height={GRID * 2} patternUnits="userSpaceOnUse">
              <circle cx={GRID} cy={GRID} r={0.8 * Math.min(1.2, line * 1.4)} fill="#9aa3ab" fillOpacity={now.k < 0.6 ? 0 : 0.45} />
            </pattern>
          </defs>
          <rect className="ground" x={now.x} y={now.y} width={size.w / now.k} height={size.h / now.k} fill="url(#fig-grid)" />
          {drawn.map(({ i, html }) => (
            <g key={i.id} data-id={i.id} className={chosen.has(i.id) ? 'is-on' : ''}>
              <Drawn html={html} />
              {grab(figure, i, macros)}
            </g>
          ))}
          <g className="marks" strokeWidth={line}>
            {store.picked.map((i) => (
              <Halo key={i.id} f={figure} i={i} pad={3 * line} />
            ))}
            {single && !editing && tool === 'pick' && <Knobs f={figure} i={single} unit={line} />}
            {drag?.kind === 'band' && <rect className="band" {...svgBox(span(drag.start, drag.now))} />}
            {drag?.kind === 'box' && <rect className="draft" {...svgBox(span(drag.start, drag.now))} />}
            {drag?.kind === 'interval' && <path className="draft" strokeWidth={3} d={`M${drag.start} ${(byId(figure, drag.on) as Process).y}H${drag.now}`} />}
            {rubber && <path className="draft" strokeWidth={1.5} d={`M${rubber.a.x} ${rubber.a.y}L${rubber.b.x} ${rubber.b.y}`} />}
            {rubber && (rubber.b.on || rubber.b.line) && <circle className="aim" cx={rubber.b.x} cy={rubber.b.y} r={7 * line} />}
            {(drag?.kind === 'move' || drag?.kind === 'knob') &&
              guides.map((g, n) => {
                const [a, b, tick] = [g.from, g.to, g.gap ? 4 * line : 0]
                // 間隔の線は、並びの向きに引いて、両端に短い印を付ける。
                const d = (g.axis === 'x') === !g.gap ? `M${g.at} ${a}V${b}` + (tick ? `M${g.at - tick} ${a}h${2 * tick}M${g.at - tick} ${b}h${2 * tick}` : '') : `M${a} ${g.at}H${b}` + (tick ? `M${a} ${g.at - tick}v${2 * tick}M${b} ${g.at - tick}v${2 * tick}` : '')
                return <path key={n} className={g.gap ? 'guide is-gap' : 'guide'} d={d} />
              })}
            {aim && !drag && <circle className="aim" cx={aim.x} cy={aim.y} r={6 * line} />}
          </g>
        </svg>
      )}
      {editing && byId(figure, editing) && <LabelField key={editing} f={figure} i={byId(figure, editing)!} view={now} macros={macros} done={finishEdit} />}
      <p className="hint no-draw">{hintOf(tool, figure)}</p>
      <div className="zoom no-draw" role="group" aria-label={t('表示倍率')}>
        <button type="button" className="icon is-small" aria-label={t('縮小')} onClick={() => zoom(1 / 1.25)}>
          −
        </button>
        <button type="button" className="btn is-small num" title={t('全体を表示')} onClick={() => setView(fit())}>
          {Math.round(now.k * 100)}%
        </button>
        <button type="button" className="icon is-small" aria-label={t('拡大')} onClick={() => zoom(1.25)}>
          <Icon name="plus" />
        </button>
      </div>
    </div>
  )
}

function hintOf(tool: Tool, f: Figure): string {
  const lines = f.items.some((i) => i.kind === 'process')
  switch (tool) {
    case 'pick':
      return TOUCH ? t('ダブルタップでラベルを編集。2本の指で移動と拡大') : t('ダブルクリックか Enter でラベルを編集')
    case 'process':
      return t('クリックした高さに時間軸を追加')
    case 'event':
      return lines ? t('時間軸をクリックして出来事を追加') : t('先に時間軸を追加してください')
    case 'interval':
      return lines ? t('時間軸をドラッグして期間を追加') : t('先に時間軸を追加してください')
    case 'link':
      return t('つなぐ相手までドラッグ')
    case 'box':
      return t('ドラッグかクリックで、図形を追加')
    case 'text':
      return t('テキストを配置する位置をクリックしてください。')
  }
}

const span = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })
const svgBox = (r: Rect) => ({ x: r.x, y: r.y, width: r.w, height: r.h })
/** 囲んだものを選ぶ。大きな枠や長い線は、まるごと入ったときだけ。 */
const overlaps = (a: Rect, b: Rect, whole: boolean) => (whole ? b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h : a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)

/** 動かすときに、マス目に合わせる点。 */
function leadOf(f: Figure, i: Item): Point {
  if (i.kind === 'event' || i.kind === 'interval') return pointOn(f, i)
  if (i.kind === 'link') return i.from.on ? (i.to.on ? { x: 0, y: 0 } : i.to) : i.from
  return { x: i.x, y: i.y }
}

/** つまみを引いたあとの図。 */
function pull(f: Figure, id: string, knob: Knob, p: Point, free: boolean, endAt: (p: Point, free: boolean) => End & { line?: string }): Figure {
  const i = byId(f, id)
  if (!i) return f
  const s = (v: number) => (free ? Math.round(v) : round(v))
  if (i.kind === 'link') {
    if (knob === 'bend') {
      const [a, b] = [anchor(f, i.from), anchor(f, i.to)]
      const [dx, dy] = [b.x - a.x, b.y - a.y]
      const len = Math.hypot(dx, dy) || 1
      const off = ((p.x - (a.x + b.x) / 2) * dy - (p.y - (a.y + b.y) / 2) * dx) / len
      const bend = Math.round(off * 2)
      return patch(f, id, { bend: Math.abs(bend) < 8 ? undefined : bend })
    }
    const { on, x, y } = endAt(p, free)
    const other = knob === 'from' ? i.to : i.from
    if (on && on === other.on) return f
    return patch(f, id, { [knob]: { ...(on && { on }), x, y } } as Partial<Link>)
  }
  if (i.kind === 'process') {
    if (knob === 'w') {
      const x = Math.min(s(p.x), i.x + i.w - 40)
      return patch(f, id, { x, w: i.x + i.w - x })
    }
    return patch(f, id, { w: Math.max(40, s(p.x) - i.x) })
  }
  if (i.kind === 'interval') {
    const l = byId(f, i.on) as Process
    if (knob === 'w') {
      const x = Math.max(l.x, Math.min(s(p.x), i.x + i.w - 8))
      return patch(f, id, { x, w: i.x + i.w - x } as Partial<Interval>)
    }
    return patch(f, id, { w: Math.max(8, Math.min(s(p.x), l.x + l.w) - i.x) } as Partial<Interval>)
  }
  if (i.kind !== 'box') return f
  let [x, y, r, b] = [i.x, i.y, i.x + i.w, i.y + i.h]
  if (knob.includes('w')) x = Math.min(s(p.x), r - 16)
  if (knob.includes('e')) r = Math.max(s(p.x), x + 16)
  if (knob.includes('n')) y = Math.min(s(p.y), b - 16)
  if (knob.includes('s')) b = Math.max(s(p.y), y + 16)
  return patch(f, id, { x, y, w: r - x, h: b - y })
}

/** 選んでいることを示す、薄い縁。 */
function Halo({ f, i, pad }: { f: Figure; i: Item; pad: number }) {
  if (i.kind === 'link') {
    const { from, to, via } = pathOf(f, i)
    return <path className="halo is-line" d={via ? `M${from.x} ${from.y}Q${via.x} ${via.y} ${to.x} ${to.y}` : `M${from.x} ${from.y}L${to.x} ${to.y}`} />
  }
  if (i.kind === 'event') {
    const p = pointOn(f, i)
    return <circle className="halo" cx={p.x} cy={p.y} r={8} />
  }
  const r = i.kind === 'text' ? (wordsRect(f, i) ?? rectOf(f, i)) : rectOf(f, i, {}, false)
  return <rect className="halo" x={r.x - pad} y={r.y - pad} width={r.w + 2 * pad} height={r.h + 2 * pad} />
}

function Knobs({ f, i, unit }: { f: Figure; i: Item; unit: number }) {
  const r = 4 * unit * (TOUCH ? 1.5 : 1)
  const knob = (id: Knob, p: Point, round = false, title = '') => (
    <g key={id} data-knob={id} data-of={i.id} className={`knob is-${id}`}>
      {title && <title>{title}</title>}
      {round ? <circle cx={p.x} cy={p.y} r={r} /> : <rect x={p.x - r} y={p.y - r} width={2 * r} height={2 * r} />}
      <circle className="wide" cx={p.x} cy={p.y} r={r * (TOUCH ? 3 : 2)} />
    </g>
  )
  if (i.kind === 'box') return <>{EDGES.map((e) => knob(e.id, { x: i.x + i.w * e.x, y: i.y + i.h * e.y }))}</>
  if (i.kind === 'process') return <>{[knob('w', { x: i.x, y: i.y }), knob('e', { x: i.x + i.w, y: i.y })]}</>
  if (i.kind === 'interval') {
    const p = pointOn(f, i)
    return <>{[knob('w', p), knob('e', { x: p.x + i.w, y: p.y })]}</>
  }
  if (i.kind === 'link') {
    const { from, to, mid } = pathOf(f, i)
    return <>{[knob('from', from, true), knob('to', to, true), !i.lost && knob('bend', mid, true, t('ドラッグで線を曲げる'))]}</>
  }
  return null
}

/** 図の上に重ねる、ラベルの入力欄。 */
function LabelField({ f, i, view, macros, done }: { f: Figure; i: Item; view: View; macros: Record<string, string>; done: (text: string | null) => void }) {
  const [text, setText] = useState(i.label)
  const ref = useRef<HTMLTextAreaElement>(null)
  const over = useRef(false)
  useEffect(() => {
    ref.current!.focus()
    ref.current!.select()
  }, [])
  const p = placeOf(f, { ...i, label: text } as Item)
  const lines = text.split('\n')
  const size = p.size * view.k
  const w = Math.max(56, (Math.max(...lines.map((l) => Math.max(widthOf(labelRuns(l, macros)), l.length * 0.56))) + 1.6) * size)
  const left = (p.x - view.x) * view.k - (p.align === 'start' ? 6 : p.align === 'end' ? w - 6 : w / 2)
  const end = (value: string | null) => {
    if (over.current) return
    over.current = true
    done(value)
  }
  const top = (p.y - p.size * 0.98 - view.y) * view.k - 4
  const unknown = unknownCommands(text, macros)
  return (
    <>
      <textarea
        ref={ref}
        className="label-field no-draw"
        aria-label={t('ラベル|図')}
        spellCheck={false}
        autoCapitalize="none"
        rows={lines.length}
        value={text}
        style={{ left, top, width: w, fontSize: size, textAlign: p.align === 'start' ? 'left' : p.align === 'end' ? 'right' : 'center' }}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => end(text)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (composing(e)) return
          if (e.key === 'Escape') (e.preventDefault(), end(null))
          else if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), end(text))
        }}
      />
      {unknown.length > 0 && (
        <div className="label-warn no-draw" role="status" style={{ left: Math.max(8, left), top: top + lines.length * size * 1.35 + 10 }}>
          {t('図のラベルで未対応の命令: {cmds}', { cmds: unknown.join('、') })}
        </div>
      )}
    </>
  )
}
