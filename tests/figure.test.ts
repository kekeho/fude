import { describe, expect, it } from 'vitest'
import { boundsOf, fromSvg, toSvg } from '../src/figure/draw'
import { labelRuns, mathRuns, spans, unknownCommands, widthOf } from '../src/figure/label'
import { anchor, copy, cut, graft, hasMessages, lamport, move, pathOf, remove, vector, type Figure, type Link } from '../src/figure/model'
import { FORMS } from '../src/figure/shapes'
import { SYMBOLS } from '../src/figure/symbols'
import { STARTS } from '../src/figure/start'

const show = (tex: string, macros = {}) => mathRuns(tex, macros).map((r) => `${r.shift < 0 ? '_' : r.shift ? '^' : ''}${r.italic ? `*${r.text}*` : r.text}`).join('|')
/** 2つの箱を矢印でつないだ図。 */
const PAIR: Figure = {
  v: 1,
  items: [
    { id: 'c', kind: 'box', shape: 'rect', label: '甲', x: 40, y: 88, w: 120, h: 48 },
    { id: 'l', kind: 'box', shape: 'rect', label: '乙', x: 256, y: 88, w: 112, h: 48 },
    { id: 'r', kind: 'link', from: { on: 'c', x: 0, y: 0 }, to: { on: 'l', x: 0, y: 0 }, label: '', head: 'end' },
  ],
}
const start = (id: string) => STARTS.find((s) => s.id === id)!.make((w) => w)

describe('図の中の数式', () => {
  it('添字、記号、本が決めた命令', () => {
    expect(show('p_1')).toBe('*p*|_1')
    expect(show('x_{i+1}^2')).toBe('*x*|_*i*|_+1|^2')
    expect(show("e \\to e'")).toBe('*e*| → |*e*|^′')
    expect(show('e \\hb f', { '\\hb': '\\rightarrow' })).toBe('*e*| → |*f*')
    expect(show('\\mathrm{ts}(e) \\le 3')).toBe('ts(|*e*|) ≤ 3')
    expect(show('\\text{for all } \\alpha')).toBe('for all |*α*')
  })
  it('壊れた書き方で止まらない', () => {
    for (const s of ['', '_', '^', '{', '}', '\\', 'x_', '\\text', 'a^{b', '\\frac{1}{2}']) expect(() => mathRuns(s)).not.toThrow()
  })
  it('$ の外はそのまま。上付きと下付きのあとは、元の高さに戻す', () => {
    expect(labelRuns('W($x$)1').map((r) => r.text)).toEqual(['W(', 'x', ')1'])
    expect(spans(labelRuns('$p_1$は<'), 16)).toBe('<tspan font-style="italic">p</tspan><tspan font-size="11.2" dy="4">1</tspan><tspan dy="-4">は&lt;</tspan>')
    expect(widthOf(labelRuns('漢字'))).toBe(2)
  })
  it('\\vec, \\hbar, \\dot, \\hat, \\bar, \\frac, \\ce を正しく組み、未知の命令は分かるように残す (#37)', () => {
    expect(mathRuns('\\hbar\\omega').map((r) => r.text).join('')).toBe('ℏω')
    const vecRun = mathRuns('\\vec{F}')
    expect(vecRun[0].text).toBe('F')
    expect(vecRun[0].vec).toBe(true)
    const vecSvg = toSvg({ v: 1, items: [{ id: 'v', kind: 'text', label: '$\\vec{F}$', x: 100, y: 50 }] })
    expect(vecSvg).toContain('<path d="M')
    expect(vecSvg).not.toContain('\u20D7')
    expect(mathRuns('\\dot{x}').map((r) => r.text).join('')).toBe('x\u0307')
    expect(mathRuns('\\hat{n}').map((r) => r.text).join('')).toBe('n\u0302')
    expect(mathRuns('\\bar{x}').map((r) => r.text).join('')).toBe('x\u0304')
    expect(show('\\ce{H2O}')).toBe('H|_2|O')
    const fracRuns = mathRuns('\\frac{mv^2}{r}')
    expect(fracRuns[0].frac).toBeDefined()
    const svg = toSvg({ v: 1, items: [{ id: 't', kind: 'text', label: '$\\frac{mv^2}{r}$', x: 100, y: 50 }] })
    expect(svg).toContain('<line ')
    expect(svg).toContain('>r</tspan>')
    const unk = mathRuns('\\unknowncmd')
    expect(unk[0].unknown).toBe(true)
    expect(unk[0].text).toBe('\\unknowncmd')
    // 書き出し SVG にはエラー色をハードコードせず、編集画面の案内用に関数で検出する。
    expect(spans(unk, 16)).not.toContain('#b42318')
    expect(unknownCommands('$\\unknowncmd + \\vec{F}$')).toEqual(['\\unknowncmd'])
  })
})

describe('図の形', () => {
  it('書き出した SVG から、もとの図を取り出せる', () => {
    for (const s of STARTS) {
      const f = s.make((w) => `${w}<&">`)
      const svg = toSvg(f)
      expect(fromSvg(svg)).toEqual(f)
      expect(svg).not.toContain('undefined')
      expect(svg).not.toContain('NaN')
    }
    expect(fromSvg('<svg viewBox="0 0 1 1"/>')).toBeNull()
    expect(fromSvg('<svg data-fude="{broken"/>')).toBeNull()
  })
  it('紙の大きさは、文字まで含めた中身に合わせる', () => {
    const f = start('spacetime')
    const b = boundsOf(f)!
    const [x, y, w, h] = /viewBox="([^"]*)"/.exec(toSvg(f))![1].split(' ').map(Number)
    expect(x).toBeLessThan(b.x)
    expect(y).toBeLessThan(b.y)
    expect(x + w).toBeGreaterThan(b.x + b.w)
    expect(y + h).toBeGreaterThan(b.y + b.h)
    expect(b.x).toBeLessThan(38)
  })
  it('矢印は、箱の縁とイベントの手前で止まる', () => {
    const f = PAIR
    const link = f.items.find((i) => i.id === 'r') as Link
    expect(pathOf(f, link)).toMatchObject({ from: { x: 160, y: 112 }, to: { x: 256, y: 112 } })
    const s = start('spacetime')
    const m = pathOf(s, s.items.find((i) => i.id === 'm1') as Link)
    expect(Math.hypot(m.to.x - 232, m.to.y - 112)).toBeCloseTo(5)
  })
})

describe('いろいろな形', () => {
  it('どの形も、数字の抜けのない SVG になる', () => {
    for (const shape of ['rect', 'round', 'ellipse', 'diamond', 'parallelogram', 'cylinder', 'document', 'balloon', 'person', 'area', 'none'] as const) {
      const svg = toSvg({ v: 1, items: [{ id: 'b', kind: 'box', shape, label: '名', x: 0, y: 0, w: 96, h: 64, fill: '#eef3f8' }] })
      expect(svg).not.toMatch(/NaN|undefined/)
      expect(svg).toContain('>名</text>')
    }
  })
  it('表の形も、大きさを変えて、数字の抜けなく描ける', () => {
    for (const [id, form] of Object.entries(FORMS)) {
      const f: Figure = { v: 1, items: [{ id: 'b', kind: 'box', shape: id, label: '名', x: -13, y: 7.5, w: 61, h: 97 }, { id: 'l', kind: 'link', from: { on: 'b', x: 0, y: 0 }, to: { x: 300, y: 260 }, label: '', head: 'end' }] }
      const svg = toSvg(f)
      expect(svg, id).not.toMatch(/NaN|undefined|Infinity|e-\d/)
      expect(form.paths.join(''), id).toMatch(/^[MLHVCQZ\d. -]+$/)
      expect(fromSvg(svg), id).toEqual(f)
    }
  })
  it('引き出しの記号は、どれも描ける形で、重なりがない', () => {
    const ids = SYMBOLS.slice(0, -1).flatMap((g) => g.items.map((i) => i.id))
    expect(new Set(ids).size).toBe(ids.length)
    expect(Object.keys(FORMS).filter((id) => !ids.includes(id))).toEqual([])
  })
  it('細工した図から、画面に余計なものを差し込ませない', () => {
    const evil = '"><img src=x onerror=alert(1)>'
    const forge = (items: unknown[]) => `<svg data-fude="${JSON.stringify({ v: 1, items }).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"></svg>`
    const box = { id: 'b', kind: 'box', shape: 'rect', label: '', x: 0, y: 0, w: 96, h: 64 }
    const f = fromSvg(forge([
      { ...box, color: evil, fill: evil }, { ...box, id: 'c', shape: 'constructor' }, { ...box, id: 'd', w: evil }, { ...box, id: 'e', x: null },
      { id: 't', kind: 'text', label: evil, x: 0, y: 0, align: evil, size: evil }, { id: 'l', kind: 'link', from: { on: 'b' }, to: { x: 9, y: 9 }, label: '', head: evil, color: evil },
      { id: 'm', kind: 'link', from: evil, to: null, label: '' }, null, 7, { id: 5, kind: 'box' }, { ...box, id: 'z', kind: 'toString' },
    ]))!
    expect(f.items.map((i) => i.id)).toEqual(['b', 'c', 't', 'l'])
    expect(f.items[1]).toMatchObject({ shape: 'rect' })
    expect(toSvg(f)).not.toMatch(/<img|NaN|undefined/)
  })
  it('知らない形は、四角として開く', () => {
    const svg = toSvg({ v: 1, items: [{ id: 'b', kind: 'box', shape: 'rect', label: '', x: 0, y: 0, w: 96, h: 64 }] }).replace('rect&quot;', 'later&quot;')
    expect(fromSvg(svg)?.items[0]).toMatchObject({ shape: 'rect' })
  })
  it('ひし形につないだ矢印は、斜めの辺で止まる', () => {
    const f: Figure = { v: 1, items: [{ id: 'd', kind: 'box', shape: 'diamond', label: '', x: 0, y: 0, w: 100, h: 100 }, { id: 'l', kind: 'link', from: { on: 'd', x: 0, y: 0 }, to: { x: 150, y: 150 }, label: '', head: 'end' }] }
    expect(pathOf(f, f.items[1] as Link).from).toEqual({ x: 75, y: 75 })
  })
  it('論理クロックを出すのは、時間軸のあいだに矢印がある図だけ', () => {
    expect(STARTS.filter((s) => hasMessages(s.make((w) => w))).map((s) => s.id)).toEqual(['spacetime'])
  })
})

describe('コピーと貼り付け', () => {
  it('ほかの図へ貼っても、つながりが付いてくる', () => {
    const { figure, ids } = graft({ v: 1, items: PAIR.items }, cut(PAIR, new Set(['c', 'l', 'r'])), 16, 16)
    expect(figure.items).toHaveLength(6)
    const link = figure.items.find((i) => i.id === ids[2]) as Link
    expect([link.from.on, link.to.on]).toEqual([ids[0], ids[1]])
    expect(new Set(figure.items.map((i) => i.id)).size).toBe(6)
  })
  it('相手を連れていかない矢印は、いまの場所を指したままにする', () => {
    const [link] = cut(PAIR, new Set(['r'])) as Link[]
    expect(link.from).toEqual({ x: 100, y: 112 })
    expect(toSvg(graft({ v: 1, items: [] }, [link]).figure)).not.toMatch(/NaN|undefined/)
  })
  it('線を写すと、乗っている出来事も一緒に', () => {
    const f = start('spacetime')
    const { figure } = graft({ v: 1, items: [] }, cut(f, new Set(['p1'])))
    expect(figure.items.map((i) => i.kind).sort()).toEqual(['event', 'process'])
    expect(cut(f, new Set(['a']))).toEqual([])
  })
})

describe('図を変える', () => {
  it('線を動かすとイベントも矢印も付いてくる。イベントは線の上だけを動く', () => {
    const f = move(start('spacetime'), new Set(['p1']), 16, -8)
    const a = f.items.find((i) => i.id === 'a')!
    expect(a).toMatchObject({ x: 160 })
    expect(anchor(f, (f.items.find((i) => i.id === 'm1') as Link).from)).toEqual({ x: 160, y: 40 })
    expect(move(f, new Set(['a']), -9999, 50).items.find((i) => i.id === 'a')).toMatchObject({ x: 64 })
  })
  it('線を消すと、乗っているものと、つながった矢印も消える', () => {
    expect(remove(start('spacetime'), ['p1']).items.map((i) => i.id)).toEqual(['p2', 'p3', 'b', 'c', 'd', 'm2'])
  })
  it('写すと、写したものどうしが結ばれる', () => {
    const { figure, ids } = copy(PAIR, new Set(['c', 'l', 'r']))
    expect(ids).toHaveLength(3)
    const link = figure.items.find((i) => i.id === ids[2]) as Link
    expect([link.from.on, link.to.on]).toEqual([ids[0], ids[1]])
    expect(new Set(figure.items.map((i) => i.id)).size).toBe(figure.items.length)
  })
})

describe('論理クロック', () => {
  const labels = (f: Figure | null) => f && Object.fromEntries(f.items.filter((i) => i.kind === 'event').map((i) => [i.id, i.label]))
  it('番号とベクターを、因果の順から決める', () => {
    const f = start('spacetime')
    expect(labels(lamport(f))).toEqual({ a: '1', b: '2', c: '3', d: '4' })
    expect(labels(vector(f))).toEqual({ a: '(1,0,0)', b: '(1,1,0)', c: '(1,2,0)', d: '(1,2,1)' })
  })
  it('ラベルは、矢印の来ない側に置く', () => {
    const side = Object.fromEntries(lamport(start('spacetime'))!.items.flatMap((i) => (i.kind === 'event' ? [[i.id, i.side]] : [])))
    expect(side).toEqual({ a: 'up', b: 'down', c: 'up', d: 'down' })
  })
  it('届かなかったメッセージは数えない。因果が輪になる図では、番号を付けない', () => {
    const f = start('spacetime')
    const lost = { ...f, items: f.items.map((i) => (i.id === 'm1' ? { ...i, lost: true } : i)) } as Figure
    expect(labels(lamport(lost))).toEqual({ a: '1', b: '1', c: '2', d: '3' })
    const loop = { ...f, items: [...f.items, { id: 'z', kind: 'link', from: { on: 'd', x: 0, y: 0 }, to: { on: 'b', x: 0, y: 0 }, label: '', head: 'end' }] } as Figure
    expect(lamport(loop)).toBeNull()
    expect(vector(loop)).toBeNull()
  })
})
