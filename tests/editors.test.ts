// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { FORMS } from '../src/figure/shapes'
import { newId, type Figure, type Item } from '../src/figure/model'
import { FigureStore } from '../src/figure/store'
import { STARTS } from '../src/figure/start'
import { makeMotif, withMotif, type MotifKind } from '../src/cover/motif'
import { boxOf, frameOf, line, moved, withFrame } from '../src/cover/shapes'
import { begin, startsFor } from '../src/cover/start'
import { CoverStore } from '../src/cover/store'
import { node, parseCover, serializeCover } from '../src/cover/svg'
import { FILES } from '../src/cover/wiring'
import { blocks } from '../src/platform/blocks'
import { memory } from './helpers'

/** 種が同じなら同じ順になる乱数。 */
const dice = (seed: number) => {
  let s = seed * 7919 + 13
  const int = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
  return { int, of: <T,>(list: readonly T[]): T => list[int(list.length)] }
}
const WORDS = ['鐘', '<b>&"', '$x_1$', '一行目\n二行目', '', ' 端 ', "it's", '😀', '\\frac', '{}']
const plain = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

describe('描くものを、でたらめな順で動かす', () => {
  it('図: どう動かしても、保存したものを開き直すと同じで、すべて取り消せば初めに戻る', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      const d = dice(seed)
      const { backend, files } = memory({})
      const s = FigureStore.fresh(backend, {}, `f${seed}`)
      s.set(d.of(STARTS).make((w) => w))
      await s.create('試し')
      const start = plain(s.figure)
      let steps = 0
      const change = (run: () => void) => {
        const before = s.figure
        s.pause()
        run()
        if (s.figure !== before) steps++
      }
      const pick = () => s.choose(s.figure.items.filter(() => d.int(3) === 0).map((i) => i.id))
      const ops: (() => void)[] = [
        () => change(() => s.add([{ id: newId(s.figure), kind: 'box', shape: d.of(['rect', 'diamond', ...Object.keys(FORMS)]), label: d.of(WORDS), x: d.int(500), y: d.int(400), w: 24 + d.int(160), h: 24 + d.int(120) } as Item])),
        () => {
          const boxes = s.figure.items.filter((i) => i.kind === 'box')
          if (boxes.length > 1) change(() => s.add([{ id: newId(s.figure), kind: 'link', from: { on: boxes[0].id, x: 0, y: 0 }, to: { on: boxes.at(-1)!.id, x: 0, y: 0 }, label: d.of(WORDS), head: 'end' } as Item]))
        },
        () => (pick(), change(() => s.nudge(d.int(80) - 40, d.int(80) - 40))),
        () => (pick(), change(() => s.duplicate())),
        () => (pick(), change(() => s.raise(d.int(2) === 0))),
        () => (pick(), change(() => s.drop())),
        () => (pick(), s.take(), change(() => s.paste())),
        () => { const i = s.figure.items[d.int(s.figure.items.length || 1)]; if (i) change(() => s.patch(i.id, { label: d.of(WORDS) } as Partial<Item>)) },
        () => { if (steps > 0) (s.undo(), steps--) },
      ]
      for (let n = 0; n < 60; n++) {
        d.of(ops)()
        if (n % 10 === 9) {
          expect(await s.save(), `種 ${seed}`).toBe(true)
          expect(files.get('figures/試し.svg'), `種 ${seed}`).not.toMatch(/NaN|undefined|Infinity/)
          const again = await FigureStore.open(backend, 'figures/試し.svg', {}, 'x')
          expect(plain(again!.figure), `種 ${seed}`).toEqual(plain(s.figure))
          const ids = new Set(s.figure.items.map((i) => i.id))
          expect(ids.size, `種 ${seed}: 同じIDが2つ`).toBe(s.figure.items.length)
          for (const i of s.figure.items) if (i.kind === 'link') for (const e of [i.from, i.to]) if (e.on) expect(ids.has(e.on), `種 ${seed}: 線の先がない`).toBe(true)
        }
      }
      for (; steps > 0; steps--) s.undo()
      expect(plain(s.figure as Figure), `種 ${seed}`).toEqual(start)
      s.discard()
    }
  })

  it('表紙: どう動かしても、保存したものを開き直すと同じで、すべて取り消せば初めに戻る', async () => {
    const book = { title: '夜の図書館', subtitle: '副題', author: '著者' }
    for (let seed = 1; seed <= 40; seed++) {
      const d = dice(seed)
      const { backend, files } = memory({ '_quarto.yml': 'book:\n  title: 夜の図書館\n' })
      const s = await CoverStore.open(backend)
      s.start(await begin(d.of(startsFor(book)), { width: 176, height: 250 }, book, blocks.shape))
      const start = serializeCover(s.cover!)
      const first = s.canUndo
      let steps = 0
      const change = (run: () => void) => {
        const before = s.cover
        s.pause()
        run()
        if (s.cover !== before) steps++
      }
      const some = () => s.cover!.items.filter(() => d.int(3) === 0).map((n) => n.id)
      const ops: (() => void)[] = [
        () => change(() => s.add([node(d.of(['rect', 'ellipse']), { width: 20, height: 30, rx: 5, ry: 8, cx: d.int(100), cy: d.int(100), x: d.int(100), y: d.int(200), fill: '#1f4e79' })])),
        () => change(() => s.add([line([{ x: d.int(100), y: d.int(100) }, { x: d.int(170), y: d.int(240) }], { stroke: '#111111', 'stroke-width': 1 })])),
        () => change(() => s.add([makeMotif({ x: d.int(80), y: d.int(80) }, '#333333', 0.4, { kind: d.of<MotifKind>(['spacetime', 'ring', 'log', 'net']), seed: d.int(99), count: 3 + d.int(4) } as never)])),
        () => change(() => s.update(some(), (n) => { const b = boxOf(n); return b ? moved(n, b, d.int(40) - 20, d.int(40) - 20) : n })),
        () => change(() => s.update(some(), (n) => { const b = boxOf(n); return b && b.w > 1 && b.h > 1 ? withFrame(n, b, { ...frameOf(n, b), w: 10 + d.int(100), h: 10 + d.int(100), angle: d.int(8) * 45 }) : n })),
        () => change(() => s.update(s.cover!.items.filter((n) => n.attrs['data-motif'] ?? n.attrs['data-fude-motif']).map((n) => n.id), (n) => withMotif(n, { seed: d.int(99) } as never))),
        () => { const n = s.cover!.items[d.int(s.cover!.items.length || 1)]; if (n) change(() => s.order(n.id, d.int(6))) },
        () => change(() => s.remove(some().slice(0, 1))),
        () => { if (steps > 0) (s.undo(), steps--) },
      ]
      for (let n = 0; n < 50; n++) {
        d.of(ops)()
        if (n % 10 === 9) {
          expect(await s.save(), `種 ${seed}`).toBe(true)
          const text = files.get(FILES.svg)!
          expect(text, `種 ${seed}`).not.toMatch(/NaN|undefined|Infinity/)
          expect(serializeCover(parseCover(text)), `種 ${seed}`).toBe(text)
          expect(parseCover(text).items, `種 ${seed}`).toHaveLength(s.cover!.items.length)
        }
      }
      for (; steps > 0; steps--) s.undo()
      expect(serializeCover(s.cover!), `種 ${seed}`).toBe(start)
      expect(s.canUndo).toBe(first)
      s.destroy()
    }
  })
})
