import type { Rect } from '../sidecar/types'

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

const round = (n: number) => Math.round(n * 10000) / 10000
const clamp = (n: number) => Math.max(0, Math.min(1, n))

/** 画面の上の四角を、ページに対する割合にする。 */
export function toRect(box: Box, page: Box): Rect {
  const x0 = clamp((box.left - page.left) / page.width)
  const y0 = clamp((box.top - page.top) / page.height)
  const x1 = clamp((box.left + box.width - page.left) / page.width)
  const y1 = clamp((box.top + box.height - page.top) / page.height)
  return [round(x0), round(y0), round(x1 - x0), round(y1 - y0)]
}

export const between = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  left: Math.min(a.x, b.x),
  top: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})

/** 文字ごとに細かく分かれた四角を、行ごとにまとめる。 */
export function mergeLines(rects: Rect[]): Rect[] {
  const out: Rect[] = []
  for (const r of [...rects].filter(([, , w, h]) => w > 0.0005 && h > 0.0005).sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const last = out.findLast((o) => {
      const overlap = Math.min(o[1] + o[3], r[1] + r[3]) - Math.max(o[1], r[1])
      return overlap > 0.5 * Math.min(o[3], r[3]) && r[0] <= o[0] + o[2] + 0.03 && r[0] + r[2] >= o[0] - 0.03
    })
    if (!last) {
      out.push([...r])
      continue
    }
    const right = Math.max(last[0] + last[2], r[0] + r[2])
    const bottom = Math.max(last[1] + last[3], r[1] + r[3])
    last[0] = Math.min(last[0], r[0])
    last[1] = Math.min(last[1], r[1])
    last[2] = right - last[0]
    last[3] = bottom - last[1]
  }
  return out.map((r) => r.map(round) as Rect)
}
