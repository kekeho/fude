import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { withMotif } from '../../cover/motif'
import { boxOf, center, corners, dragged, frameOf, kindOf, moved, outer, points, snap, union, withFrame, withPoints, line, type Box, type Frame, type Guide, type Point } from '../../cover/shapes'
import type { CoverStore } from '../../cover/store'
import { node, serialize, type Cover, type SvgNode } from '../../cover/svg'
import { TOUCH } from '../../platform/screen'
import { t } from '../../i18n'
import { Icon } from '../icons'

/** つまみは小さく描き、押せる所だけ、指に合わせて広くする。 */
const WIDE = TOUCH ? 1.9 : 1

export type Tool = 'pick' | 'text' | 'rect' | 'ellipse' | 'line'

/** 絵にならない要素（色の定義など）。並びには出さず、選べない。 */
export const isDrawn = (n: SvgNode) => !!n.tag && !/^(defs|style|title|desc|metadata|symbol|clipPath|mask|linearGradient|radialGradient|filter|pattern|namedview)$/.test(n.tag)
/** 紙の全体を覆う、いちばん後ろの四角。背景として扱う。 */
export function groundOf(c: Cover): SvgNode | null {
  const first = c.items.find(isDrawn)
  if (!first || first.tag !== 'rect' || first.attrs.transform || first.attrs['data-free'] !== undefined) return null
  const b = boxOf(first)!
  return b.x <= 0.01 && b.y <= 0.01 && b.x + b.w >= c.width - 0.01 && b.y + b.h >= c.height - 0.01 ? first : null
}

const NEAR = 0.8
const Item = memo(function Item({ n }: { n: SvgNode }) {
  const kind = kindOf(n)
  // 細い線は、少し離れても押せるようにする。
  const grab = kind === 'motif' ? `<g transform="${n.attrs.transform ?? ''}" fill="none" stroke="transparent" stroke-width="${2 * NEAR}">${n.children.map((c) => `<path d="${c.attrs.d}"/>`).join('')}</g>` : kind === 'line' ? `<path d="${n.attrs.d ?? ''}" fill="none" stroke="transparent" stroke-width="${2 * NEAR + (Number(n.attrs['stroke-width']) || 0)}"/>` : ''
  return <g data-item={n.id} dangerouslySetInnerHTML={{ __html: serialize(n) + grab }} />
})

export interface View {
  measure: (n: SvgNode) => Box | null
  /** 画面で見えている紙の中央。 */
  middle: () => Point
}

type Act =
  | { kind: 'move'; from: Point; start: Map<string, { n: SvgNode; local: Box }>; box: Box; others: Box[]; live: boolean; at: Point; copy: boolean }
  | { kind: 'size'; n: SvgNode; local: Box; frame: Frame; handle: readonly [number, number]; others: Box[]; off: Point }
  | { kind: 'turn'; n: SvgNode; local: Box; frame: Frame }
  | { kind: 'band'; from: Point; keep: readonly string[] }
  | { kind: 'draw'; from: Point; id: string | null }
  | { kind: 'line'; from: Point }
  | { kind: 'point'; n: SvgNode; index: number }

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]] as const
const CURSORS = ['nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize']

/** 紙の上。選ぶ、動かす、伸ばす、回す、描く。座標はいつも mm。 */
export function Canvas({ store, tool, setTool, colour, write, view }: { store: CoverStore; tool: Tool; setTool: (t: Tool) => void; colour: string; write: (at: Point) => void; view: RefObject<View | null> }) {
  const cover = store.cover!
  const { width: W, height: H } = cover
  const scroller = useRef<HTMLDivElement>(null)
  const page = useRef<SVGSVGElement>(null)
  const [room, setRoom] = useState({ w: 800, h: 700 })
  const [zoom, setZoom] = useState<number | null>(null)
  const fit = Math.max(0.3, Math.min((room.w - 96) / W, (room.h - 88) / H))
  const k = zoom ?? fit
  const act = useRef<Act | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const [band, setBand] = useState<Box | null>(null)
  const [pen, setPen] = useState<Point[] | null>(null)
  const [hover, setHover] = useState<Point | null>(null)
  const [frames, setFrames] = useState<{ id: string; f: Frame }[]>([])

  useLayoutEffect(() => {
    const el = scroller.current!
    const observer = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const measure = (n: SvgNode): Box | null => {
    const known = boxOf(n)
    if (known) return known
    const el = page.current?.querySelector(`[data-item="${n.id}"]`)?.firstElementChild as SVGGraphicsElement | null
    if (!el?.getBBox) return null
    const b = el.getBBox()
    return { x: b.x, y: b.y, w: b.width, h: b.height }
  }
  const frame = (n: SvgNode): Frame | null => {
    const local = measure(n)
    return local && frameOf(n, local)
  }
  const at = (e: { clientX: number; clientY: number }): Point => {
    const r = page.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }
  }
  view.current = {
    measure,
    middle: () => {
      const r = scroller.current!.getBoundingClientRect()
      const p = at({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })
      return { x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) }
    },
  }

  // 形は描いてから測る。
  useLayoutEffect(() => {
    setFrames(store.picked.flatMap((n) => {
      const f = frame(n)
      return f ? [{ id: n.id, f }] : []
    }))
  }, [store.version, store])

  // ───── 拡大 ─────
  /** `spot` の下にある紙の場所を動かさずに、大きさを変える。 */
  const keep = useRef<{ p: Point; x: number; y: number } | null>(null)
  const zoomTo = (next: number | null, spot?: { clientX: number; clientY: number }) => {
    const r = scroller.current!.getBoundingClientRect()
    const s = spot ?? { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }
    keep.current = { p: at(s), x: s.clientX, y: s.clientY }
    setZoom(next === null ? null : Math.max(0.4, Math.min(40, next)))
  }
  useLayoutEffect(() => {
    if (!keep.current) return
    const { p, x, y } = keep.current
    keep.current = null
    const r = page.current!.getBoundingClientRect()
    scroller.current!.scrollBy({ left: r.left + p.x * k - x, top: r.top + p.y * k - y, behavior: 'instant' })
  }, [k])
  const zoomRef = useRef(zoomTo)
  zoomRef.current = zoomTo
  const kRef = useRef(k)
  kRef.current = k
  useEffect(() => {
    const el = scroller.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomRef.current(kRef.current * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.004)), e)
    }
    // Safari のピンチは、独自のイベントで届く。
    let from = 1
    const pinch = (e: Event) => {
      const g = e as unknown as { type: string; scale: number; clientX: number; clientY: number }
      e.preventDefault()
      if (g.type === 'gesturestart') from = kRef.current
      else zoomRef.current(from * g.scale, g)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('gesturestart', pinch)
    el.addEventListener('gesturechange', pinch)
    // 2本の指で動かすと、紙を送る。1本目で始めた操作は、やめる。
    let mid: { x: number; y: number } | null = null
    const two = (e: TouchEvent) => {
      if (e.touches.length !== 2) return void (mid = null)
      const [a, b] = e.touches
      const now = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
      if (mid) el.scrollBy({ left: mid.x - now.x, top: mid.y - now.y, behavior: 'instant' })
      else {
        act.current = null
        setBand(null)
        setGuides([])
      }
      mid = now
    }
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) el.addEventListener(type, two, { passive: true })
    return () => {
      for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) el.removeEventListener(type, two)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('gesturestart', pinch)
      el.removeEventListener('gesturechange', pinch)
    }
  }, [])

  // ───── 押した所にあるもの ─────
  const ground = groundOf(cover)
  const under = (e: { clientX: number; clientY: number }, p: Point): string[] => {
    const seen = new Set(document.elementsFromPoint(e.clientX, e.clientY).flatMap((el) => el.closest<SVGGElement>('[data-item]')?.dataset.item ?? []))
    return cover.items
      .filter((n) => {
        if (n === ground || !isDrawn(n) || n.attrs.display === 'none') return false
        if (seen.has(n.id)) return true
        // 文字は、字のすき間を押しても選べる。
        if (kindOf(n) !== 'text') return false
        const f = frame(n)
        if (!f) return false
        const c = center(f)
        const a = (-f.angle * Math.PI) / 180
        const [dx, dy] = [p.x - c.x, p.y - c.y]
        return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= f.w / 2 + NEAR && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= f.h / 2 + NEAR
      })
      .map((n) => n.id)
      .reverse()
  }
  const boxes = (without: readonly string[]) => cover.items.filter((n) => isDrawn(n) && n !== ground && !without.includes(n.id) && n.attrs.display !== 'none').flatMap((n) => frame(n) ?? []).map(outer)
  const reach = 6 / k

  // ───── 線を描く ─────
  const finish = (all = pen) => {
    setPen(null)
    setHover(null)
    if (!all) return
    const closed = all.length > 3 && Math.hypot(all[0].x - all.at(-1)!.x, all[0].y - all.at(-1)!.y) < reach * 1.5
    const list = closed ? all.slice(0, -1) : all
    if (list.length < 2) return
    store.add([line(list, { stroke: colour, 'stroke-width': 0.5, 'data-closed': closed ? '' : undefined })])
    setTool('pick')
  }
  useEffect(() => {
    if (tool !== 'line') finish()
  }, [tool])
  useEffect(() => {
    if (!pen) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Backspace') setPen(pen.length > 1 ? pen.slice(0, -1) : null)
      else if (e.key === 'Enter' || e.key === 'Escape') finish()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [pen])
  /** ⇧ を押すと、15度ごとの向きにする。 */
  const straight = (from: Point, to: Point, on: boolean): Point => {
    if (!on) return to
    const [d, a] = [Math.hypot(to.x - from.x, to.y - from.y), Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 12)) * (Math.PI / 12)]
    return { x: from.x + d * Math.cos(a), y: from.y + d * Math.sin(a) }
  }

  // ───── 引く ─────
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.pointerType === 'touch' && !e.isPrimary)) return
    ;(document.activeElement as HTMLElement | null)?.blur()
    const p = at(e)
    const el = e.target as Element
    const single = store.picked.length === 1 ? store.picked[0] : null
    const handle = el.getAttribute('data-handle')
    e.currentTarget.setPointerCapture(e.pointerId)
    store.pause()
    if (single && handle) {
      const local = measure(single)!
      const f = frameOf(single, local)
      if (handle === 'turn') act.current = { kind: 'turn', n: single, local, frame: f }
      else if (handle.startsWith('p')) act.current = { kind: 'point', n: single, index: Number(handle.slice(1)) }
      else {
        const [hx, hy] = HANDLES[Number(handle)]
        const c = center(f)
        const a = (f.angle * Math.PI) / 180
        const [x, y] = [(hx * f.w) / 2, (hy * f.h) / 2]
        // 角の少し外を押しても、押したとたんに大きさが飛ばないようにする。
        const off = { x: p.x - (c.x + x * Math.cos(a) - y * Math.sin(a)), y: p.y - (c.y + x * Math.sin(a) + y * Math.cos(a)) }
        act.current = { kind: 'size', n: single, local, frame: f, handle: [hx, hy], others: boxes([single.id]), off }
      }
      return
    }
    if (tool === 'text') {
      write(p)
      setTool('pick')
      return
    }
    if (tool === 'line') {
      const next = pen ? straight(pen.at(-1)!, p, e.shiftKey) : p
      const all = [...(pen ?? []), next]
      if (pen && pen.length > 2 && Math.hypot(pen[0].x - p.x, pen[0].y - p.y) < reach * 1.5) return finish([...pen, pen[0]])
      setPen(all)
      act.current = { kind: 'line', from: next }
      return
    }
    if (tool !== 'pick') {
      act.current = { kind: 'draw', from: p, id: null }
      return
    }
    const hits = under(e, p)
    const hit = hits.find((id) => store.chosen.includes(id)) ?? hits[0]
    if (!hit) {
      if (!e.shiftKey) store.choose([])
      act.current = { kind: 'band', from: p, keep: e.shiftKey ? store.chosen : [] }
      return
    }
    if (e.shiftKey) store.choose(store.chosen.includes(hit) ? store.chosen.filter((id) => id !== hit) : [...store.chosen, hit])
    else if (!store.chosen.includes(hit)) store.choose([hit])
    const start = new Map(store.picked.flatMap((n) => {
      const local = measure(n)
      return local ? [[n.id, { n, local }] as const] : []
    }))
    if (!start.size) return
    act.current = { kind: 'move', from: p, start, box: union([...start.values()].map(({ n, local }) => outer(frameOf(n, local)))), others: boxes(store.chosen), live: false, at: { x: e.clientX, y: e.clientY }, copy: e.altKey }
  }

  const redraw = (n: SvgNode) => (kindOf(n) === 'motif' ? withMotif(n, {}) : n)
  const drag = (e: React.PointerEvent) => {
    const a = act.current
    const p = at(e)
    if (!a) {
      if (tool === 'line' && pen) setHover(straight(pen.at(-1)!, p, e.shiftKey))
      return
    }
    switch (a.kind) {
      case 'move': {
        if (!a.live) {
          if (Math.hypot(e.clientX - a.at.x, e.clientY - a.at.y) < 3) return
          a.live = true
          if (a.copy) {
            // もとの場所に写しを残し、手にしている方を動かす。
            const ids = [...a.start.keys()]
            const copies = cover.items.filter((n) => ids.includes(n.id)).map((n) => ({ ...n, id: `${n.id}c${Date.now().toString(36)}` }))
            const first = cover.items.findIndex((n) => ids.includes(n.id))
            store.set({ ...cover, items: [...cover.items.slice(0, first), ...copies, ...cover.items.slice(first)] }, 'drag')
          }
        }
        let [dx, dy] = [p.x - a.from.x, p.y - a.from.y]
        if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
        const s = e.metaKey ? { dx: 0, dy: 0, guides: [] } : snap({ ...a.box, x: a.box.x + dx, y: a.box.y + dy }, a.others, cover, reach)
        if (e.shiftKey) dx === 0 ? (s.dx = 0) : (s.dy = 0)
        setGuides(s.guides)
        store.update([...a.start.keys()], (n) => {
          const o = a.start.get(n.id)!
          return moved(o.n, o.local, dx + s.dx, dy + s.dy)
        }, 'drag')
        return
      }
      case 'size': {
        const side = Math.round(a.frame.angle * 10) / 10 === 0
        const at = { x: p.x - (side && !a.handle[0] ? 0 : a.off.x), y: p.y - (side && !a.handle[1] ? 0 : a.off.y) }
        let q = at
        if (!a.frame.angle && !e.metaKey) {
          const s = snap({ ...at, w: 0, h: 0 }, a.others, cover, reach)
          q = { x: at.x + (a.handle[0] ? s.dx : 0), y: at.y + (a.handle[1] ? s.dy : 0) }
          setGuides(s.guides.filter((g) => a.handle[g.axis === 'x' ? 0 : 1]))
        }
        const kind = kindOf(a.n)
        const fixed = kind === 'text' || ((kind === 'image' || kind === 'group' || kind === 'other') !== e.shiftKey && !!a.handle[0] && !!a.handle[1])
        const to = dragged(a.frame, a.handle, q, { keep: fixed || (kind !== 'image' && kind !== 'group' && kind !== 'other' && e.shiftKey), both: e.altKey })
        store.update([a.n.id], () => redraw(withFrame(a.n, a.local, to)), 'drag')
        return
      }
      case 'turn': {
        const c = center(a.frame)
        let angle = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90
        const right = Math.round(angle / 90) * 90
        angle = e.shiftKey ? Math.round(angle / 15) * 15 : Math.abs(angle - right) < 2.5 ? right : Math.round(angle * 10) / 10
        store.update([a.n.id], () => redraw(withFrame(a.n, a.local, { ...a.frame, angle: ((((angle + 180) % 360) + 360) % 360) - 180 })), 'drag')
        return
      }
      case 'point': {
        const list = points(a.n)
        const s = e.metaKey ? { dx: 0, dy: 0 } : snap({ ...p, w: 0, h: 0 }, [], cover, reach)
        const near = list[a.index - 1] ?? list[a.index + 1]
        list[a.index] = e.shiftKey && near ? straight(near, p, true) : { x: p.x + s.dx, y: p.y + s.dy }
        store.update([a.n.id], () => withPoints(a.n, list), 'drag')
        return
      }
      case 'band': {
        const b = { x: Math.min(a.from.x, p.x), y: Math.min(a.from.y, p.y), w: Math.abs(p.x - a.from.x), h: Math.abs(p.y - a.from.y) }
        if (Math.max(b.w, b.h) < 3 / k && !band) return
        setBand(b)
        const hits = cover.items.filter((n) => {
          if (n === ground || !isDrawn(n) || n.attrs.display === 'none') return false
          const f = frame(n)
          const o = f && outer(f)
          return o && o.x < b.x + b.w && o.x + o.w > b.x && o.y < b.y + b.h && o.y + o.h > b.y
        })
        store.choose([...new Set([...a.keep, ...hits.map((n) => n.id)])])
        return
      }
      case 'draw': {
        const f = dragged({ x: a.from.x, y: a.from.y, w: 0, h: 0, angle: 0 }, [p.x < a.from.x ? -1 : 1, p.y < a.from.y ? -1 : 1], p, { keep: false, both: e.altKey })
        if (e.shiftKey) {
          const m = Math.max(f.w, f.h)
          if (p.x < a.from.x) f.x -= m - f.w
          if (p.y < a.from.y) f.y -= m - f.h
          f.w = f.h = m
        }
        if (!a.id) {
          if (Math.hypot(p.x - a.from.x, p.y - a.from.y) < 3 / k) return
          const n = shapeOf(tool, f, colour)
          a.id = n.id
          store.add([n], 'drag')
        } else store.update([a.id], (n) => withFrame(n, boxOf(n)!, f), 'drag')
        return
      }
      case 'line':
        if (Math.hypot(p.x - a.from.x, p.y - a.from.y) > 4 / k) setHover(straight(a.from, p, e.shiftKey))
    }
  }

  const up = (e: React.PointerEvent) => {
    const a = act.current
    act.current = null
    setGuides([])
    setBand(null)
    store.pause()
    if (!a) return
    const p = at(e)
    if (a.kind === 'draw') {
      // 引かずに押しただけなら、手ごろな大きさで置く。
      if (!a.id) store.add([shapeOf(tool, { x: p.x - W * 0.1, y: p.y - W * 0.1, w: W * 0.2, h: W * 0.2 }, colour)])
      setTool('pick')
    } else if (a.kind === 'line' && pen && Math.hypot(p.x - a.from.x, p.y - a.from.y) > 8 / k) {
      const all = [...pen, straight(a.from, p, e.shiftKey)]
      // 最初の1本を引いたら、それで終わり。押して点を置いていくと、続けて描ける。
      if (pen.length === 1) finish(all)
      else setPen(all)
    }
  }

  const one = store.picked.length === 1 && frames[0]?.id === store.picked[0].id ? store.picked[0] : null
  const kind = one && kindOf(one)
  const s = 1 / k
  /** 文字の枠は、字に重ならないように少し離して描く。 */
  const loose = (id: string, q: Frame): Frame => (kindOf(store.item(id) ?? node('g')) === 'text' ? { ...q, x: q.x - 5 * s, y: q.y - 5 * s, w: q.w + 10 * s, h: q.h + 10 * s } : q)
  const f = one && loose(one.id, frames[0].f)
  const shown = pen && [...pen, ...(hover ? [hover] : [])]
  const outline = (q: Frame) => corners(q).map((c) => `${c.x},${c.y}`).join(' ')

  return (
    <div className="stage">
      <div
        ref={scroller}
        className={`table tool-${tool}`}
        onPointerDown={down}
        onPointerMove={drag}
        onPointerUp={up}
        onPointerCancel={() => ((act.current = null), setGuides([]), setBand(null))}
        onDoubleClick={() => {
          if (tool === 'line') finish(pen && pen.length > 1 ? pen.slice(0, -1) : pen)
          else if (one && kindOf(one) === 'text') document.querySelector<HTMLTextAreaElement>('.cover .words')?.select()
        }}
      >
        <div className="desk" style={{ width: Math.max(room.w, W * k + 96), height: Math.max(room.h, H * k + 88) }}>
          {/* 紙の幅は画素の途中で終わることがある。縁に白い筋が出ないよう、下地も背景の色にする。 */}
          <div className="leaf" style={{ width: W * k, height: H * k, background: ground && /^#/.test(ground.attrs.fill ?? '') ? ground.attrs.fill : undefined }}>
            <svg ref={page} viewBox={`0 0 ${W} ${H}`} width={W * k} height={H * k} role="group" aria-label={t('表紙')}>
              {cover.items.map((n) => (n.tag ? <Item key={n.id} n={n} /> : null))}
            </svg>
            <svg className="marks" viewBox={`0 0 ${W} ${H}`} width={W * k} height={H * k} aria-hidden="true">
              {guides.flatMap((g) => ['guide is-halo', 'guide'].map((c) => (g.axis === 'x' ? <line key={`x${g.at}${c}`} className={c} x1={g.at} x2={g.at} y1={0} y2={H} /> : <line key={`y${g.at}${c}`} className={c} y1={g.at} y2={g.at} x1={0} x2={W} />)))}
              {frames.map(({ id, f }) => (kindOf(store.item(id) ?? node('g')) === 'line' && one ? null : <g key={id}>
                  <polygon className="frame is-halo" points={outline(loose(id, f))} />
                  <polygon className="frame" points={outline(loose(id, f))} />
                </g>))}
              {band && <rect className="band" x={band.x} y={band.y} width={band.w} height={band.h} />}
              {shown && <polyline className="draft" points={shown.map((q) => `${q.x},${q.y}`).join(' ')} stroke={colour} />}
              {shown?.map((q, i) => <circle key={i} className="knob" cx={q.x} cy={q.y} r={3 * s} />)}
              {one && f && kind !== 'line' && tool === 'pick' && (
                <g transform={`translate(${center(f).x} ${center(f).y}) rotate(${f.angle})`}>
                  <line className="stem" x1={0} x2={0} y1={-f.h / 2} y2={-f.h / 2 - 20 * s} />
                  <circle className="grab" cx={0} cy={-f.h / 2 - 22 * s} r={11 * s * WIDE} data-handle="turn" style={{ cursor: 'grab' }} />
                  <circle className="knob" cx={0} cy={-f.h / 2 - 22 * s} r={4.5 * s} />
                  {HANDLES.map(([hx, hy], i) => {
                    if (kind === 'text' && !(hx && hy)) return null
                    const [x, y] = [(hx * f.w) / 2, (hy * f.h) / 2]
                    // 向きに合わせて、矢印の形を選ぶ。
                    const turnBy = Math.round(f.angle / 45)
                    return (
                      <g key={i}>
                        <rect className="grab" x={x - 9 * s * WIDE} y={y - 9 * s * WIDE} width={18 * s * WIDE} height={18 * s * WIDE} data-handle={i} style={{ cursor: CURSORS[(((i + turnBy) % 4) + 4) % 4] }} />
                        <rect className="knob" x={x - 4 * s} y={y - 4 * s} width={8 * s} height={8 * s} rx={1.5 * s} />
                      </g>
                    )
                  })}
                </g>
              )}
              {one && kind === 'line' && tool === 'pick' && points(one).map((q, i) => (
                <g key={i}>
                  <circle className="grab" cx={q.x} cy={q.y} r={10 * s * WIDE} data-handle={`p${i}`} style={{ cursor: 'move' }} />
                  <circle className="knob" cx={q.x} cy={q.y} r={4.5 * s} />
                </g>
              ))}
            </svg>
          </div>
        </div>
      </div>
      {tool === 'line' && TOUCH && pen && (
        <button type="button" className="btn is-main hint-button" onClick={() => finish()}>
          {t('線を確定')}
        </button>
      )}
      {tool === 'line' && !(TOUCH && pen) && <p className="hint">{pen ? t('クリックで点を追加し、Enter で確定します。') : t('ドラッグで直線、クリックを重ねると折れ線を描けます。')}</p>}
      {tool === 'text' && <p className="hint">{t('テキストを配置する位置をクリックしてください。')}</p>}
      <div className="zoom" role="group" aria-label={t('表示倍率')}>
        <button type="button" className="icon is-small" aria-label={t('縮小')} onClick={() => zoomTo(k / 1.25)}>
          −
        </button>
        <button type="button" className="btn is-small num" title={t('全体を表示')} onClick={() => zoomTo(null)}>
          {Math.round((k / (96 / 25.4)) * 100)}%
        </button>
        <button type="button" className="icon is-small" aria-label={t('拡大')} onClick={() => zoomTo(k * 1.25)}>
          <Icon name="plus" />
        </button>
      </div>
    </div>
  )
}

const shapeOf = (tool: Tool, f: Box, colour: string): SvgNode =>
  tool === 'ellipse' ? node('ellipse', { cx: f.x + f.w / 2, cy: f.y + f.h / 2, rx: f.w / 2, ry: f.h / 2, fill: colour }) : node('rect', { x: f.x, y: f.y, width: f.w, height: f.h, fill: colour, 'data-free': '' })
