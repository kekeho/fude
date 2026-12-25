/** 表紙の模様。種と数から、いつも同じ形を描く。 */
import { node, num, withAttrs, type SvgNode } from './svg'

export type MotifKind = 'spacetime' | 'ring' | 'log' | 'net'
export const MOTIFS: { id: MotifKind; name: string; count: string; range: [number, number] }[] = [
  { id: 'spacetime', name: '交わる線', count: '線の数', range: [2, 16] },
  { id: 'ring', name: 'リング', count: '点の数', range: [3, 48] },
  { id: 'log', name: 'マス目', count: '段の数', range: [2, 24] },
  { id: 'net', name: 'メッシュ', count: '点の数', range: [4, 80] },
]
export interface Motif {
  kind: MotifKind
  count: number
  /** 1から10。 */
  density: number
  seed: number
  w: number
  h: number
}

/** 決まった種から、0以上1未満の数を順に出す。 */
function dice(seed: number) {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const segment = (x1: number, y1: number, x2: number, y2: number) => `M${num(x1)} ${num(y1)}L${num(x2)} ${num(y2)}`
const disc = (x: number, y: number, r: number) => `M${num(x - r)} ${num(y)}a${num(r)} ${num(r)} 0 1 0 ${num(2 * r)} 0a${num(r)} ${num(r)} 0 1 0 ${num(-2 * r)} 0Z`
const cell = (x: number, y: number, w: number, h: number) => `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h${num(-w)}Z`

function draw({ kind, count, density, seed, w, h }: Motif): { main: string; faint: string; solid: string } {
  const roll = dice(seed)
  let [main, faint, solid] = ['', '', '']
  if (kind === 'spacetime') {
    // 縦がプロセスの時間、斜めがメッセージ。どのメッセージも、送ったあとに届く。
    const x = (i: number) => (count === 1 ? w / 2 : (w * i) / (count - 1))
    const r = Math.min(w / count, h / 20) * 0.1
    for (let i = 0; i < count; i++) main += segment(x(i), 0, x(i), h)
    const rows = 3 + density * 2
    for (let i = 0; i < count; i++) {
      let y = (h / rows) * (0.3 + roll())
      while (y < h * 0.98) {
        const reach = 1 + Math.floor(roll() * Math.min(3, count - 1))
        const to = i + (roll() < 0.5 ? -reach : reach)
        const later = y + (h / rows) * (0.5 + roll()) * reach
        if (to >= 0 && to < count && later < h) {
          faint += segment(x(i), y, x(to), later)
          solid += disc(x(i), y, r) + disc(x(to), later, r)
        }
        y += (h / rows) * (0.7 + roll() * 1.3)
      }
    }
  } else if (kind === 'ring') {
    const [cx, cy, R] = [w / 2, h / 2, Math.min(w, h) / 2]
    const r = Math.min(R * 0.045, (Math.PI * R) / count / 1.6)
    const k = 1 - r / R
    const at = Array.from({ length: count }, (_, i) => {
      const a = (2 * Math.PI * (i + (roll() - 0.5) * 0.5)) / count - Math.PI / 2
      return [cx + (w / 2) * k * Math.cos(a), cy + (h / 2) * k * Math.sin(a)]
    })
    const [rx, ry] = [(w / 2) * k, (h / 2) * k]
    main += `M${num(cx - rx)} ${num(cy)}a${num(rx)} ${num(ry)} 0 1 0 ${num(2 * rx)} 0a${num(rx)} ${num(ry)} 0 1 0 ${num(-2 * rx)} 0Z`
    for (const [x, y] of at) solid += disc(x, y, r)
    const chance = density / 12
    for (let i = 0; i < count; i++) for (let j = i + 2; j < count; j++) if (roll() < chance * (8 / (count + 4))) faint += segment(at[i][0], at[i][1], at[j][0], at[j][1])
  } else if (kind === 'log') {
    // 行が複製。塗ったところまでが確定した記録で、その先はまだ届いただけの記録。
    const pitch = h / count
    const wide = w / Math.round(6 + density * 2.2)
    const gap = Math.min(pitch, wide) * 0.14
    const cells = Math.round(w / wide)
    const firm = Math.floor(cells * 0.35)
    for (let i = 0; i < count; i++) {
      const done = firm + Math.floor(roll() * cells * 0.4)
      const got = Math.min(cells, done + 1 + Math.floor(roll() * cells * 0.3))
      for (let j = 0; j < got; j++) {
        const box = cell(j * wide + gap / 2, i * pitch + gap / 2, wide - gap, pitch - gap)
        if (j < done) solid += box
        else main += box
      }
    }
  } else {
    const at: [number, number][] = []
    const near = Math.sqrt((w * h) / count) * 0.62
    for (let i = 0; i < count * 30 && at.length < count; i++) {
      const p: [number, number] = [roll() * w, roll() * h]
      if (at.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > near)) at.push(p)
    }
    const links = 1 + Math.round(density / 3)
    const seen = new Set<string>()
    at.forEach((p, i) => {
      const order = at.map((q, j) => [Math.hypot(p[0] - q[0], p[1] - q[1]), j]).sort((a, b) => a[0] - b[0]).slice(1, links + 1)
      for (const [, j] of order) {
        const key = [i, j].sort((a, b) => a - b).join()
        if (!seen.has(key)) (seen.add(key), (faint += segment(p[0], p[1], at[j][0], at[j][1])))
      }
      solid += disc(p[0], p[1], near * (0.05 + roll() * 0.09))
    })
  }
  return { main, faint, solid }
}

export function motifOf(n: SvgNode): Motif {
  const v = (name: string, or: number) => Number(n.attrs[name] ?? or) || or
  return { kind: (n.attrs['data-motif'] as MotifKind) || 'spacetime', count: v('data-count', 6), density: v('data-density', 5), seed: v('data-seed', 1), w: v('data-w', 100), h: v('data-h', 100) }
}

/** 色と線の太さは、まとまりの属性から受け継ぐ。 */
export function withMotif(n: SvgNode, change: Partial<Motif>): SvgNode {
  const m = { ...motifOf(n), ...change }
  const { main, faint, solid } = draw(m)
  const next = withAttrs(n, { 'data-motif': m.kind, 'data-count': m.count, 'data-density': m.density, 'data-seed': m.seed, 'data-w': m.w, 'data-h': m.h })
  return {
    ...next,
    children: [
      ...(faint ? [node('path', { d: faint, fill: 'none', opacity: 0.6 })] : []),
      ...(main ? [node('path', { d: main, fill: 'none' })] : []),
      ...(solid ? [node('path', { d: solid, stroke: 'none' })] : []),
    ],
  }
}
export const makeMotif = (at: { x: number; y: number }, color: string, width: number, m: Motif, attrs: Record<string, string | number> = {}) =>
  withMotif(node('g', { fill: color, stroke: color, 'stroke-width': width, transform: `translate(${num(at.x)} ${num(at.y)})`, ...attrs }), m)
