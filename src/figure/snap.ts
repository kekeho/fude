import type { Rect } from './draw'

/** そろった所に出す線。`gap` は、等しい間隔を示す線。 */
export interface Guide {
  axis: 'x' | 'y'
  /** `axis` が x なら縦の線の x 座標、y なら横の線の y 座標。間隔の線では、線を引く高さ（か左右の位置）。 */
  at: number
  from: number
  to: number
  gap?: boolean
}

const SIZE = { x: 'w', y: 'h' } as const
const OTHER = { x: 'y', y: 'x' } as const
const end = (r: Rect, a: 'x' | 'y') => r[a] + r[SIZE[a]]
const mid = (r: Rect, a: 'x' | 'y') => r[a] + r[SIZE[a]] / 2

/** 間隔をそろえられる位置。両どなりの真ん中か、並びの続き。 */
function evenly(r: Rect, others: Rect[], a: 'x' | 'y'): { at: number; between: [Rect | null, Rect | null][] }[] {
  const b = OTHER[a]
  // 同じ並びにあるもの: 横（縦）に見て重なるものだけを相手にする。
  const row = others.filter((o) => o[b] < end(r, b) && end(o, b) > r[b]).sort((p, q) => p[a] - q[a])
  const [before, after] = [row.filter((o) => mid(o, a) < mid(r, a)), row.filter((o) => mid(o, a) >= mid(r, a))]
  const [l, m] = [before.at(-1), before.at(-2)]
  const [n, k] = after
  const found: { at: number; between: [Rect | null, Rect | null][] }[] = []
  if (l && n && n[a] - end(l, a) >= r[SIZE[a]]) found.push({ at: (end(l, a) + n[a] - r[SIZE[a]]) / 2, between: [[l, null], [null, n]] })
  if (l && m && l[a] - end(m, a) > 0) found.push({ at: end(l, a) + l[a] - end(m, a), between: [[m, l], [l, null]] })
  if (n && k && k[a] - end(n, a) > 0) found.push({ at: n[a] - (k[a] - end(n, a)) - r[SIZE[a]], between: [[null, n], [n, k]] })
  return found
}

/**
 * 動かしている四角を、近くのほかのものの端か中心、または等しい間隔にそろえる。
 * そろう相手のない向きは null を返し、呼ぶ側が格子に合わせる。
 */
export function lineUp(r: Rect, others: Rect[], reach: number): { x: number | null; y: number | null; guides: (at: Rect) => Guide[] } {
  const place = (a: 'x' | 'y'): number | null => {
    let best: { at: number; far: number } | null = null
    const offer = (at: number) => {
      const far = Math.abs(at - r[a])
      if (far <= reach && (!best || far < best.far - 1e-6)) best = { at, far }
    }
    const half = r[SIZE[a]] / 2
    for (const o of others) {
      offer(mid(o, a) - half)
      offer(o[a])
      offer(end(o, a) - 2 * half)
    }
    // 離れたものどうしの端は、触れ合う位置（端と、相手の逆の端）にも合わせる。
    for (const o of others) {
      offer(end(o, a))
      offer(o[a] - 2 * half)
    }
    for (const e of evenly(r, others, a)) offer(e.at)
    return best === null ? null : (best as { at: number }).at
  }
  const [x, y] = [place('x'), place('y')]
  return {
    x,
    y,
    guides: (now) => {
      const out: Guide[] = []
      for (const a of ['x', 'y'] as const) {
        if ((a === 'x' ? x : y) === null) continue
        const b = OTHER[a]
        const near = (p: number, q: number) => Math.abs(p - q) < 0.51
        // 中心でそろっている相手とは、端の線を重ねて出さない。
        const told = new Set<Rect>()
        for (const own of [mid(now, a), now[a], end(now, a)]) {
          // 中心は中心と、端は端とだけそろえる。
          const same = others.filter((o) => (own === mid(now, a) ? near(mid(o, a), own) : near(o[a], own) || near(end(o, a), own)))
          if (!same.some((o) => !told.has(o))) continue
          same.forEach((o) => told.add(o))
          const all = [now, ...same]
          out.push({ axis: a, at: own, from: Math.min(...all.map((o) => o[b])), to: Math.max(...all.map((o) => end(o, b))) })
        }
        for (const e of evenly(now, others, a)) {
          if (!near(e.at, now[a])) continue
          for (const [p, q] of e.between) out.push({ axis: a, gap: true, at: now[b] + now[SIZE[b]] * 0.75, from: end(p ?? now, a), to: (q ?? now)[a] })
        }
      }
      return out
    },
  }
}

/**
 * 大きさを変えるときに、つまみを引いた先 `p` を、近くの端にそろえる。同じ幅（高さ）の相手があれば、それにも合わせる。
 * そろう相手のない向きは null。
 */
export function edgeUp(r: Rect, knob: string, p: { x: number; y: number }, others: Rect[], reach: number): { x: number | null; y: number | null } {
  const place = (a: 'x' | 'y'): number | null => {
    const low = knob.includes(a === 'x' ? 'w' : 'n')
    if (!low && !knob.includes(a === 'x' ? 'e' : 's')) return null
    let best: number | null = null
    const offer = (at: number) => {
      const far = Math.abs(at - p[a])
      if (far <= reach && (best === null || far < Math.abs(best - p[a]) - 1e-6)) best = at
    }
    for (const o of others) [o[a], end(o, a)].forEach(offer)
    for (const o of others) offer(low ? end(r, a) - o[SIZE[a]] : r[a] + o[SIZE[a]])
    return best
  }
  return { x: place('x'), y: place('y') }
}

/** 角のつまみで、縦横の比を保つときの、引いた先。 */
export function inRatio(r: Rect, knob: string, p: { x: number; y: number }): { x: number; y: number } {
  if (knob.length !== 2 || !r.w || !r.h) return p
  const [ax, ay] = [knob.includes('w') ? end(r, 'x') : r.x, knob.includes('n') ? end(r, 'y') : r.y]
  const k = Math.max(16 / Math.min(r.w, r.h), Math.max(Math.abs(p.x - ax) / r.w, Math.abs(p.y - ay) / r.h))
  return { x: ax + (knob.includes('w') ? -1 : 1) * r.w * k, y: ay + (knob.includes('n') ? -1 : 1) * r.h * k }
}
