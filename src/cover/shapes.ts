/** 位置と大きさ。どの形も「傾いた枠」として扱う。 */
import { node, num, withAttrs, type SvgNode } from './svg'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
/** `angle`（度）だけ、中心のまわりに回っている。 */
export interface Frame extends Box {
  angle: number
}
export type Matrix = readonly [number, number, number, number, number, number]
export interface Point {
  x: number
  y: number
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
export const times = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
]
export const apply = (m: Matrix, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] })
const shift = (x: number, y: number): Matrix => [1, 0, 0, 1, x, y]
const scale = (x: number, y: number): Matrix => [x, 0, 0, y, 0, 0]
const RAD = Math.PI / 180
const turn = (deg: number): Matrix => {
  // 直角は、端数を出さない。
  const [c, s] = deg % 90 === 0 ? [[1, 0], [0, 1], [-1, 0], [0, -1]][(((deg / 90) % 4) + 4) % 4] : [Math.cos(deg * RAD), Math.sin(deg * RAD)]
  return [c, s, -s, c, 0, 0]
}

export function parseTransform(s: string | undefined): Matrix {
  let m = IDENTITY
  for (const [, name, args] of (s ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = args.trim().split(/[\s,]+/).map(Number)
    if (n.some((v) => !Number.isFinite(v))) continue
    if (name === 'matrix' && n.length === 6) m = times(m, n as unknown as Matrix)
    else if (name === 'translate') m = times(m, shift(n[0], n[1] ?? 0))
    else if (name === 'scale') m = times(m, scale(n[0], n[1] ?? n[0]))
    else if (name === 'rotate') m = times(m, n.length > 1 ? times(times(shift(n[1], n[2]), turn(n[0])), shift(-n[1], -n[2])) : turn(n[0]))
    else if (name === 'skewX') m = times(m, [1, 0, Math.tan(n[0] * RAD), 1, 0, 0])
    else if (name === 'skewY') m = times(m, [1, Math.tan(n[0] * RAD), 0, 1, 0, 0])
  }
  return m
}
const fine = (v: number) => String(Math.round(v * 1e6) / 1e6 || 0)
export const matrixText = (m: Matrix) =>
  m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 ? (num(m[4]) === '0' && num(m[5]) === '0' ? undefined : `translate(${num(m[4])} ${num(m[5])})`) : `matrix(${m.slice(0, 4).map(fine).join(' ')} ${num(m[4])} ${num(m[5])})`

export const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
export const corners = (f: Frame): Point[] => {
  const c = center(f)
  const m = times(shift(c.x, c.y), turn(f.angle))
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => apply(m, { x: (x * f.w) / 2, y: (y * f.h) / 2 }))
}
export const around = (points: Point[]): Box => {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)]
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
export const outer = (f: Frame): Box => (f.angle ? around(corners(f)) : { x: f.x, y: f.y, w: f.w, h: f.h })
export const union = (boxes: Box[]): Box => around(boxes.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]))

/** 何として扱うか。知らないものは `other` で、動かす、伸ばす、回すだけができる。 */
export type Kind = 'text' | 'rect' | 'ellipse' | 'line' | 'image' | 'motif' | 'group' | 'other'
export function kindOf(n: SvgNode): Kind {
  if (n.attrs['data-text'] !== undefined) return 'text'
  if (n.attrs['data-points'] !== undefined) return 'line'
  if (n.attrs['data-motif'] !== undefined) return 'motif'
  if (n.tag === 'rect' || n.tag === 'image') return n.tag
  if (n.tag === 'ellipse' || n.tag === 'circle') return 'ellipse'
  return n.tag === 'g' ? 'group' : 'other'
}
export const KIND_NAMES: Record<Kind, string> = { text: '文字', rect: '長方形', ellipse: '楕円', line: '線', image: '画像', motif: 'パターン', group: 'グループ', other: '図形' }

const value = (n: SvgNode, name: string) => Number.parseFloat(n.attrs[name] ?? '0') || 0

/** 画面で測らなくても分かる、変形する前の枠。 */
export function boxOf(n: SvgNode): Box | null {
  switch (kindOf(n)) {
    case 'rect':
    case 'image':
      return { x: value(n, 'x'), y: value(n, 'y'), w: value(n, 'width'), h: value(n, 'height') }
    case 'ellipse': {
      const [rx, ry] = n.tag === 'circle' ? [value(n, 'r'), value(n, 'r')] : [value(n, 'rx'), value(n, 'ry')]
      return { x: value(n, 'cx') - rx, y: value(n, 'cy') - ry, w: rx * 2, h: ry * 2 }
    }
    case 'line':
      return around(points(n))
    case 'motif':
      return { x: 0, y: 0, w: value(n, 'data-w'), h: value(n, 'data-h') }
    default:
      return null
  }
}

/** `local` は、変形する前の枠。斜めに歪んだものは、まっすぐな枠で囲む。 */
export function frameOf(n: SvgNode, local: Box): Frame {
  const m = parseTransform(n.attrs.transform)
  const skew = Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-4 * (Math.abs(m[0] * m[3]) + Math.abs(m[1] * m[2])) || m[0] * m[3] - m[1] * m[2] <= 0
  if (skew) {
    const at = [{ x: local.x, y: local.y }, { x: local.x + local.w, y: local.y }, { x: local.x + local.w, y: local.y + local.h }, { x: local.x, y: local.y + local.h }]
    return { ...around(at.map((p) => apply(m, p))), angle: 0 }
  }
  const c = apply(m, center(local))
  const [w, h] = [local.w * Math.hypot(m[0], m[1]), local.h * Math.hypot(m[2], m[3])]
  return { x: c.x - w / 2, y: c.y - h / 2, w, h, angle: Math.round((Math.atan2(m[1], m[0]) / RAD) * 1000) / 1000 || 0 }
}

/** 枠を `to` に合わせる。四角と丸は寸法そのものを、ほかは変形を書き換える。 */
export function withFrame(n: SvgNode, local: Box, to: Frame): SvgNode {
  const from = frameOf(n, local)
  const c = center(to)
  const kind = kindOf(n)
  const spin = to.angle ? `rotate(${num(to.angle)} ${num(c.x)} ${num(c.y)})` : undefined
  if (kind === 'rect' || kind === 'image') return withAttrs(n, { x: to.x, y: to.y, width: to.w, height: to.h, transform: spin })
  if (kind === 'ellipse') return { ...withAttrs({ ...n, tag: 'ellipse' }, { r: undefined, cx: c.x, cy: c.y, rx: to.w / 2, ry: to.h / 2, transform: spin }) }
  if (kind === 'line') {
    const [kx, ky] = [from.w ? to.w / from.w : 1, from.h ? to.h / from.h : 1]
    const [m, was] = [times(shift(c.x, c.y), turn(to.angle - from.angle)), center(from)]
    const own = parseTransform(n.attrs.transform)
    return withPoints(withAttrs(n, { transform: undefined }), points(n).map((p) => apply(own, p)).map((p) => apply(m, { x: (p.x - was.x) * kx, y: (p.y - was.y) * ky })))
  }
  if (kind === 'motif') return withAttrs(n, { 'data-w': to.w, 'data-h': to.h, transform: placed(apply(times(shift(c.x, c.y), turn(to.angle)), { x: -to.w / 2, y: -to.h / 2 }), to.angle) })
  const now = parseTransform(n.attrs.transform)
  const [kx, ky] = [from.w ? to.w / from.w : 1, from.h ? to.h / from.h : 1]
  const was = center(from)
  // いまの変形の前に掛ける：いまの枠の向きで伸ばし、新しい向きと位置へ。
  const m = times(times(times(times(shift(c.x, c.y), turn(to.angle)), scale(kx, ky)), turn(-from.angle)), shift(-was.x, -was.y))
  return withAttrs(n, { transform: matrixText(times(m, now)) })
}
export const placed = (p: Point, angle: number) => `translate(${num(p.x)} ${num(p.y)})${angle ? ` rotate(${num(angle)})` : ''}`

export const moved = (n: SvgNode, local: Box, dx: number, dy: number): SvgNode => {
  const f = frameOf(n, local)
  return withFrame(n, local, { ...f, x: f.x + dx, y: f.y + dy })
}

// ───── 線 ─────
export const points = (n: SvgNode): Point[] =>
  (n.attrs['data-points'] ?? '').trim().split(/\s+/).filter(Boolean).map((p) => {
    const [x, y] = p.split(',').map(Number)
    return { x, y }
  })

/** 点をまっすぐ、またはなめらかに結ぶ。 */
export function pathOf(at: Point[], smooth: boolean, closed: boolean): string {
  const p = (q: Point) => `${num(q.x)} ${num(q.y)}`
  if (at.length < 2) return at.length ? `M${p(at[0])}` : ''
  if (!smooth || at.length < 3) return `M${at.map(p).join('L')}${closed ? 'Z' : ''}`
  const n = at.length
  const get = (i: number) => (closed ? at[(i + n) % n] : at[Math.max(0, Math.min(n - 1, i))])
  let d = `M${p(at[0])}`
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, e] = [get(i - 1), get(i), get(i + 1), get(i + 2)]
    d += `C${p({ x: b.x + (c.x - a.x) / 6, y: b.y + (c.y - a.y) / 6 })} ${p({ x: c.x - (e.x - b.x) / 6, y: c.y - (e.y - b.y) / 6 })} ${p(c)}`
  }
  return closed ? `${d}Z` : d
}
const flag = (n: SvgNode, name: string) => n.attrs[name] !== undefined
export const withPoints = (n: SvgNode, at: Point[]): SvgNode =>
  withAttrs(n, { 'data-points': at.map((p) => `${num(p.x)},${num(p.y)}`).join(' '), d: pathOf(at, flag(n, 'data-smooth'), flag(n, 'data-closed')) })
/** なめらかさや、閉じるかどうかを変える。 */
export const withLine = (n: SvgNode, attrs: Record<string, string | undefined>) => {
  const next = withAttrs(n, attrs)
  return withPoints(next, points(next))
}
export const line = (at: Point[], attrs: Record<string, string | number | undefined>): SvgNode => withPoints(node('path', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...attrs }), at)

// ───── 吸い付く ─────
export interface Guide {
  axis: 'x' | 'y'
  at: number
}
/** 紙の端と中央、ほかのものの端と中央に、`reach` より近ければ合わせる。 */
export function snap(box: Box, others: Box[], page: { width: number; height: number }, reach: number): { dx: number; dy: number; guides: Guide[] } {
  const all = [{ x: 0, y: 0, w: page.width, h: page.height }, ...others]
  const fit = (axis: 'x' | 'y') => {
    const [at, size] = axis === 'x' ? (['x', 'w'] as const) : (['y', 'h'] as const)
    const own = [0, 0.5, 1].map((k) => box[at] + box[size] * k)
    let best: { by: number; at: number } | null = null
    for (const o of all)
      for (const k of [0.5, 0, 1])
        for (const v of own) {
          const by = o[at] + o[size] * k - v
          if (Math.abs(by) < reach && (!best || Math.abs(by) < Math.abs(best.by) - 1e-9)) best = { by, at: v + by }
        }
    return best
  }
  const [x, y] = [fit('x'), fit('y')]
  return { dx: x?.by ?? 0, dy: y?.by ?? 0, guides: [...(x ? [{ axis: 'x' as const, at: x.at }] : []), ...(y ? [{ axis: 'y' as const, at: y.at }] : [])] }
}

export type Side = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
/** 揃えるために動かす量。1つだけなら紙に、いくつかあれば全体の枠に揃える。 */
export function aligned(boxes: Box[], side: Side, page: { width: number; height: number }): { dx: number; dy: number }[] {
  const to = boxes.length > 1 ? union(boxes) : { x: 0, y: 0, w: page.width, h: page.height }
  return boxes.map((b) => {
    switch (side) {
      case 'left': return { dx: to.x - b.x, dy: 0 }
      case 'center': return { dx: to.x + to.w / 2 - b.x - b.w / 2, dy: 0 }
      case 'right': return { dx: to.x + to.w - b.x - b.w, dy: 0 }
      case 'top': return { dx: 0, dy: to.y - b.y }
      case 'middle': return { dx: 0, dy: to.y + to.h / 2 - b.y - b.h / 2 }
      case 'bottom': return { dx: 0, dy: to.y + to.h - b.y - b.h }
    }
  })
}

/** 枠の `handle`（-1, 0, 1 の組）を `p` まで引いたときの枠。反対側は動かない。 */
export function dragged(f: Frame, handle: readonly [number, number], p: Point, { keep, both }: { keep: boolean; both: boolean }): Frame {
  const c = center(f)
  const inner = apply(turn(-f.angle), { x: p.x - c.x, y: p.y - c.y })
  const [hx, hy] = handle
  const k = both ? 2 : 1
  let w = hx ? Math.max(0.5, both ? Math.abs(inner.x) * 2 : inner.x * hx + f.w / 2) : f.w
  let h = hy ? Math.max(0.5, both ? Math.abs(inner.y) * 2 : inner.y * hy + f.h / 2) : f.h
  if (keep && f.w && f.h) {
    const r = !hx ? h / f.h : !hy ? w / f.w : Math.max(w / f.w, h / f.h)
    ;[w, h] = [f.w * r, f.h * r]
  }
  const by = k === 2 ? { x: 0, y: 0 } : apply(turn(f.angle), { x: (hx * (w - f.w)) / 2, y: (hy * (h - f.h)) / 2 })
  return { x: c.x + by.x - w / 2, y: c.y + by.y - h / 2, w, h, angle: f.angle }
}
