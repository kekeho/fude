/**
 * 図の中身。分散システムの教科書でよく使う形（プロセスの線、イベント、区間、メッセージ、箱と矢印）を、
 * 座標だけでなく「何と何を結ぶか」で持つ。動かすと、つながったものも付いてくる。
 */
import { FORMS, polygonEdge } from './shapes'

export type Side = 'up' | 'down'
export type Mark = 'dot' | 'ring' | 'cross' | 'none'
export type Shape = 'rect' | 'round' | 'ellipse' | 'diamond' | 'parallelogram' | 'cylinder' | 'document' | 'balloon' | 'person' | 'area' | 'none' | (string & {})
export type Head = 'end' | 'both' | 'none'

interface Base {
  id: string
  label: string
  color?: string
}
/** 時間軸。左から右へ進む。年表にも、プロセスの時間の線にも使う。 */
export interface Process extends Base {
  kind: 'process'
  x: number
  y: number
  w: number
  /** 右端の矢印。 */
  arrow: boolean
}
/** 線の上の出来事。`cross` は停止。 */
export interface Event extends Base {
  kind: 'event'
  on: string
  x: number
  mark: Mark
  side: Side
}
/** 線の上の区間。操作の始まりと終わり。 */
export interface Interval extends Base {
  kind: 'interval'
  on: string
  x: number
  w: number
  side: Side
}
export interface Shaped extends Base {
  kind: 'box'
  shape: Shape
  x: number
  y: number
  w: number
  h: number
  fill?: string
  dash?: boolean
}
export interface End {
  /** つながっているもの。なければ、置いた所。 */
  on?: string
  x: number
  y: number
}
/** 矢印。メッセージも、箱どうしの関係も同じもの。 */
export interface Link extends Base {
  kind: 'link'
  from: End
  to: End
  head: Head
  dash?: boolean
  /** 届かなかったメッセージ。途中で止めて、× を付ける。 */
  lost?: boolean
  /** まっすぐからのふくらみ。 */
  bend?: number
}
export interface Words extends Base {
  kind: 'text'
  x: number
  y: number
  size?: number
  align?: 'start' | 'middle' | 'end'
}
export type Item = Process | Event | Interval | Shaped | Link | Words
export interface Figure {
  v: 1
  items: Item[]
}

export const EMPTY: Figure = { v: 1, items: [] }
export const GRID = 8
export const INK = '#1a1e21'
export const COLORS = [INK, '#1f4e79', '#bf0000', '#2e6b4f', '#8a5a00', '#7a818a'] as const
export const FILLS = ['#eef3f8', '#fbeeee', '#eef6f0', '#fbf4e4', '#f1f2f4'] as const

export const round = (n: number, by = GRID) => Math.round(n / by) * by
export const byId = (f: Figure, id: string | undefined) => (id ? f.items.find((i) => i.id === id) : undefined)
export const newId = (f: Figure) => {
  let n = f.items.length + 1
  while (f.items.some((i) => i.id === `i${n}`)) n++
  return `i${n}`
}

export interface Point {
  x: number
  y: number
}
/** プロセスの線の上の点。 */
export function pointOn(f: Figure, item: Event | Interval): Point {
  const p = byId(f, item.on)
  return { x: item.x, y: p?.kind === 'process' ? p.y : 0 }
}

const centerOf = (b: Shaped): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
/** 箱の中心から `to` へ向かう線が、縁と交わる所。 */
function edgeOf(b: Shaped, to: Point): Point {
  const c = centerOf(b)
  const [dx, dy] = [to.x - c.x, to.y - c.y]
  if (!dx && !dy) return c
  const form = FORMS[b.shape]
  if (Array.isArray(form?.edge)) {
    const k = polygonEdge(form.edge, b.w, b.h, dx, dy)
    return { x: c.x + dx * k, y: c.y + dy * k }
  }
  if (b.shape === 'ellipse' || form?.edge === 'ellipse') {
    const k = 1 / Math.hypot(dx / (b.w / 2), dy / (b.h / 2))
    return { x: c.x + dx * k, y: c.y + dy * k }
  }
  if (b.shape === 'diamond') {
    const k = 1 / (Math.abs(dx) / (b.w / 2) + Math.abs(dy) / (b.h / 2))
    return { x: c.x + dx * k, y: c.y + dy * k }
  }
  const k = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity)
  return { x: c.x + dx * k, y: c.y + dy * k }
}
/** 矢印の端が、いま指している点（縁に寄せる前）。 */
export function anchor(f: Figure, end: End): Point {
  const on = byId(f, end.on)
  if (on?.kind === 'event') return pointOn(f, on)
  if (on?.kind === 'box') return centerOf(on)
  return end
}

export interface Path {
  from: Point
  to: Point
  /** 曲げるときの、引っぱる点。 */
  via: Point | null
  mid: Point
}
/** 矢印の両端と真ん中。箱の縁や、イベントの点の手前で止める。 */
export function pathOf(f: Figure, l: Link): Path {
  const [a, b] = [anchor(f, l.from), anchor(f, l.to)]
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const len = Math.hypot(dx, dy) || 1
  const bend = l.bend ?? 0
  const via = bend ? { x: (a.x + b.x) / 2 + (dy / len) * bend, y: (a.y + b.y) / 2 - (dx / len) * bend } : null
  const trim = (end: End, p: Point, toward: Point, arrow: boolean): Point => {
    const on = byId(f, end.on)
    if (on?.kind === 'box') return edgeOf(on, toward)
    const gap = arrow && on?.kind === 'event' && on.mark !== 'none' ? 5 : 0
    const d = Math.hypot(toward.x - p.x, toward.y - p.y) || 1
    return { x: p.x + ((toward.x - p.x) / d) * gap, y: p.y + ((toward.y - p.y) / d) * gap }
  }
  const from = trim(l.from, a, via ?? b, l.head === 'both')
  let to = trim(l.to, b, via ?? a, l.head !== 'none')
  if (l.lost && !via) to = { x: from.x + (to.x - from.x) * 0.6, y: from.y + (to.y - from.y) * 0.6 }
  const mid = via ? { x: (from.x + 2 * via.x + to.x) / 4, y: (from.y + 2 * via.y + to.y) / 4 } : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
  return { from, to, via, mid }
}

// ───── 変える ─────

export const patch = (f: Figure, id: string, change: Partial<Item>): Figure => ({ ...f, items: f.items.map((i) => (i.id === id ? ({ ...i, ...change } as Item) : i)) })

/** 消す。乗っているものと、つながっている矢印も一緒に消える。 */
export function remove(f: Figure, ids: Iterable<string>): Figure {
  const gone = new Set(ids)
  for (const i of f.items) if ((i.kind === 'event' || i.kind === 'interval') && gone.has(i.on)) gone.add(i.id)
  for (const i of f.items) if (i.kind === 'link' && ((i.from.on && gone.has(i.from.on)) || (i.to.on && gone.has(i.to.on)))) gone.add(i.id)
  return { ...f, items: f.items.filter((i) => !gone.has(i.id)) }
}

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n))
/** 選んだものを動かす。線の上のものは、線に沿って動く。 */
export function move(f: Figure, ids: ReadonlySet<string>, dx: number, dy: number): Figure {
  const items = f.items.map((i): Item => {
    if (!ids.has(i.id)) {
      // 線ごと動かすと、乗っているものも同じだけ動く。
      if ((i.kind === 'event' || i.kind === 'interval') && ids.has(i.on)) return { ...i, x: i.x + dx }
      return i
    }
    switch (i.kind) {
      case 'event':
      case 'interval': {
        if (ids.has(i.on)) return { ...i, x: i.x + dx }
        const p = byId(f, i.on) as Process
        const w = i.kind === 'interval' ? i.w : 0
        return { ...i, x: clamp(i.x + dx, p.x, p.x + p.w - w) }
      }
      case 'link': {
        const shift = (e: End): End => (e.on ? e : { ...e, x: e.x + dx, y: e.y + dy })
        return { ...i, from: shift(i.from), to: shift(i.to) }
      }
      default:
        return { ...i, x: i.x + dx, y: i.y + dy }
    }
  })
  return { ...f, items }
}

/** 同じものをもう1つずつ。つながりは、一緒に写したものどうしで結び直す。 */
export function copy(f: Figure, ids: ReadonlySet<string>, dx = 16, dy = 16): { figure: Figure; ids: string[] } {
  const map = new Map<string, string>()
  let next = f
  const whole = new Set(ids)
  for (const i of f.items) if ((i.kind === 'event' || i.kind === 'interval') && ids.has(i.on)) whole.add(i.id)
  for (const i of f.items) {
    if (!whole.has(i.id)) continue
    const id = newId(next)
    map.set(i.id, id)
    next = { ...next, items: [...next.items, { ...i, id } as Item] }
  }
  const items = next.items.map((i): Item => {
    if (![...map.values()].includes(i.id)) return i
    if (i.kind === 'event' || i.kind === 'interval') return map.has(i.on) ? { ...i, on: map.get(i.on)! } : { ...i, x: i.x + dx }
    if (i.kind !== 'link') return i.kind === 'process' ? { ...i, y: i.y + 48 } : { ...i, x: i.x + dx, y: i.y + dy }
    const end = (e: End): End => (e.on && map.has(e.on) ? { ...e, on: map.get(e.on) } : e.on ? { x: anchor(f, e).x + dx, y: anchor(f, e).y + dy } : { ...e, x: e.x + dx, y: e.y + dy })
    return { ...i, from: end(i.from), to: end(i.to) }
  })
  return { figure: { ...next, items }, ids: [...map.values()] }
}

/** ほかの図へ持っていける形で切り出す。乗っているものも一緒に。相手を連れていかない矢印の端は、いまの場所に置く。 */
export function cut(f: Figure, ids: ReadonlySet<string>): Item[] {
  const whole = new Set(ids)
  for (const i of f.items) if ((i.kind === 'event' || i.kind === 'interval') && ids.has(i.on)) whole.add(i.id)
  const free = (e: End): End => (e.on && !whole.has(e.on) ? { ...anchor(f, e) } : e)
  return f.items
    .filter((i) => whole.has(i.id) && ((i.kind !== 'event' && i.kind !== 'interval') || whole.has(i.on)))
    .map((i) => (i.kind === 'link' ? { ...i, from: point(free(i.from)), to: point(free(i.to)) } : i))
}
const point = (e: End): End => ({ ...(e.on && { on: e.on }), x: e.x, y: e.y })
/** 切り出したものを、番号を振り直して加える。 */
export function graft(f: Figure, part: Item[], dx = 0, dy = 0): { figure: Figure; ids: string[] } {
  const map = new Map<string, string>()
  let next = f
  for (const i of part) {
    const id = newId(next)
    map.set(i.id, id)
    next = { ...next, items: [...next.items, { ...i, id } as Item] }
  }
  const ids = [...map.values()]
  const mine = new Set(ids)
  const end = (e: End): End => (e.on ? { ...e, on: map.get(e.on)! } : e)
  const items = next.items.map((i): Item => (!mine.has(i.id) ? i : i.kind === 'event' || i.kind === 'interval' ? { ...i, on: map.get(i.on)! } : i.kind === 'link' ? { ...i, from: end(i.from), to: end(i.to) } : i))
  return { figure: move({ ...next, items }, mine, dx, dy), ids }
}

/** 重なりの順を変える。 */
export function raise(f: Figure, ids: ReadonlySet<string>, front: boolean): Figure {
  const [mine, rest] = [f.items.filter((i) => ids.has(i.id)), f.items.filter((i) => !ids.has(i.id))]
  return { ...f, items: front ? [...rest, ...mine] : [...mine, ...rest] }
}

// ───── 論理クロック ─────

/** 時間軸のあいだに矢印がある図か。そうでなければ、論理クロックの操作は出さない。 */
export function hasMessages(f: Figure): boolean {
  const line = (e: End) => {
    const on = byId(f, e.on)
    return on?.kind === 'event' ? on.on : undefined
  }
  return f.items.some((i) => i.kind === 'link' && line(i.from) !== undefined && line(i.to) !== undefined && line(i.from) !== line(i.to))
}

/** イベントの因果の順。輪になっていて並べられなければ null。 */
function causal(f: Figure): { events: Event[]; before: Map<string, string[]>; lines: string[] } | null {
  const lines = f.items.filter((i): i is Process => i.kind === 'process').sort((a, b) => a.y - b.y).map((p) => p.id)
  const events = f.items.filter((i): i is Event => i.kind === 'event' && i.mark !== 'cross' && lines.includes(i.on))
  const before = new Map<string, string[]>(events.map((e) => [e.id, []]))
  for (const line of lines) {
    const on = events.filter((e) => e.on === line).sort((a, b) => a.x - b.x)
    on.slice(1).forEach((e, i) => before.get(e.id)!.push(on[i].id))
  }
  for (const l of f.items) if (l.kind === 'link' && !l.lost && l.head !== 'none' && before.has(l.from.on ?? '') && before.has(l.to.on ?? '')) before.get(l.to.on!)!.push(l.from.on!)
  const done: Event[] = []
  const left = [...events].sort((a, b) => a.x - b.x)
  while (left.length) {
    const at = left.findIndex((e) => before.get(e.id)!.every((b) => done.some((d) => d.id === b)))
    if (at < 0) return null
    done.push(...left.splice(at, 1))
  }
  return { events: done, before, lines }
}
/** ラベルを、矢印の来ない側に置く。両側に来るときは、いまのまま。 */
function clearSide(f: Figure, e: Event): Side {
  const y = pointOn(f, e).y
  const others = f.items.flatMap((l) => (l.kind !== 'link' ? [] : l.from.on === e.id ? [anchor(f, l.to).y] : l.to.on === e.id ? [anchor(f, l.from).y] : []))
  const [above, below] = [others.some((o) => o < y), others.some((o) => o > y)]
  return above === below ? e.side : above ? 'down' : 'up'
}
const labelled = (f: Figure, label: (id: string) => string | undefined): Figure => ({
  ...f,
  items: f.items.map((i) => {
    const text = label(i.id)
    return i.kind === 'event' && text !== undefined ? { ...i, label: text, side: clearSide(f, i) } : i
  }),
})
/** Lamport クロックの番号を、イベントのラベルにする。 */
export function lamport(f: Figure): Figure | null {
  const c = causal(f)
  if (!c) return null
  const at = new Map<string, number>()
  for (const e of c.events) at.set(e.id, 1 + Math.max(0, ...c.before.get(e.id)!.map((b) => at.get(b)!)))
  return labelled(f, (id) => at.get(id)?.toString())
}
/** ベクタークロックの値を、イベントのラベルにする。 */
export function vector(f: Figure): Figure | null {
  const c = causal(f)
  if (!c) return null
  const at = new Map<string, number[]>()
  for (const e of c.events) {
    const v = c.lines.map((_, k) => Math.max(0, ...c.before.get(e.id)!.map((b) => at.get(b)![k])))
    v[c.lines.indexOf(e.on)]++
    at.set(e.id, v)
  }
  return labelled(f, (id) => at.has(id) ? `(${at.get(id)!.join(',')})` : undefined)
}
