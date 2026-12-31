export type PortSide = 'n' | 'e' | 's' | 'w'
export type ResizeDir = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** 2つの矩形間の最適な接続点と3次ベジェ曲線を計算する。 */
export function edgeCurve(a: Box, b: Box): { d: string; mid: { x: number; y: number } } {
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

export function portPoint(box: Box, side: PortSide) {
  if (side === 'n') return { x: box.x + box.w / 2, y: box.y }
  if (side === 's') return { x: box.x + box.w / 2, y: box.y + box.h }
  if (side === 'e') return { x: box.x + box.w, y: box.y + box.h / 2 }
  return { x: box.x, y: box.y + box.h / 2 }
}
