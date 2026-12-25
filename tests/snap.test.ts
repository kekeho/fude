import { describe, expect, it } from 'vitest'
import { edgeUp, inRatio, lineUp } from '../src/figure/snap'

const r = (x: number, y: number, w = 100, h = 40) => ({ x, y, w, h })

describe('動かすときの位置合わせ', () => {
  it('近くのものの端と中心にそろえ、離れていればそろえない', () => {
    const other = [r(300, 200)]
    expect(lineUp(r(50, 203), other, 6)).toMatchObject({ x: null, y: 200 })
    // 高さの違うものは、中心どうしでそろう
    expect(lineUp(r(50, 192, 100, 60), other, 6).y).toBe(190)
    expect(lineUp(r(50, 210), other, 6).y).toBeNull()
  })
  it('並びの間隔をそろえる', () => {
    const row = [r(0, 0), r(140, 0)]
    // 並びの続き: 間隔は 40
    const next = lineUp(r(283, 0), row, 6)
    expect(next.x).toBe(280)
    expect(next.guides(r(280, 0)).filter((g) => g.gap)).toEqual([
      { axis: 'x', gap: true, at: 30, from: 100, to: 140 },
      { axis: 'x', gap: true, at: 30, from: 240, to: 280 },
    ])
    // 両どなりの真ん中
    expect(lineUp(r(197, 0), [r(0, 0), r(400, 0)], 6).x).toBe(200)
  })
  it('そろった線は、相手までの長さで出し、中心と端を混ぜない', () => {
    const g = lineUp(r(300, 0), [r(300, 100, 60), r(350, 300)], 6)
    expect(g.guides(r(300, 0))).toEqual([{ axis: 'x', at: 300, from: 0, to: 140 }])
    // 同じ大きさのものとは、中心の線を1本だけ
    const same = lineUp(r(300, 0), [r(300, 100)], 6)
    expect(same.guides(r(300, 0))).toEqual([{ axis: 'x', at: 350, from: 0, to: 140 }])
  })
  it('入る幅のないすき間では、真ん中に寄せない', () => {
    expect(lineUp(r(110, 0), [r(0, 0), r(150, 0)], 2).x).toBeNull()
  })
  it('大きさを変えるとき、ほかの端と、同じ幅にそろえる', () => {
    const other = [r(300, 200, 90, 40)]
    expect(edgeUp(r(0, 0), 'e', { x: 296, y: 9 }, other, 6)).toEqual({ x: 300, y: null })
    // 幅 90 の相手に合わせる
    expect(edgeUp(r(0, 0), 'se', { x: 93, y: 100 }, other, 6)).toEqual({ x: 90, y: null })
    expect(edgeUp(r(500, 0), 'w', { x: 490, y: 0 }, other, 6).x).toBeNull()
    expect(edgeUp(r(500, 0), 'w', { x: 512, y: 0 }, other, 6).x).toBe(510)
  })
  it('比を保って大きさを変える', () => {
    expect(inRatio(r(0, 0, 100, 50), 'se', { x: 200, y: 60 })).toEqual({ x: 200, y: 100 })
    expect(inRatio(r(0, 0, 100, 50), 'nw', { x: -100, y: 0 })).toEqual({ x: -100, y: -50 })
    expect(inRatio(r(0, 0, 100, 50), 'e', { x: 7, y: 9 })).toEqual({ x: 7, y: 9 })
  })
})
