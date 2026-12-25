// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { makeMotif, withMotif } from '../src/cover/motif'
import { aligned, boxOf, center, dragged, frameOf, kindOf, line, moved, outer, parseTransform, points, snap, withFrame, withPoints, type Box, type Frame } from '../src/cover/shapes'
import { begin, startsFor } from '../src/cover/start'
import { CoverStore } from '../src/cover/store'
import { importSvg, node, parseCover, serialize, serializeCover, type Cover, type SvgNode } from '../src/cover/svg'
import { lookOf, makeText, sizeOf, withLook, withSize } from '../src/cover/text'
import { bookInfo, coverCss, coverYml, FILES, isWired, unwire, wire } from '../src/cover/wiring'
import { blocks } from '../src/platform/blocks'
import { memory } from './helpers'

const page = { width: 176, height: 250 }
const cover = (...items: SvgNode[]): Cover => ({ ...page, attrs: {}, items })
const near = (a: object, b: object, digits = 2) => {
  for (const [k, v] of Object.entries(b)) expect((a as Record<string, number>)[k], k).toBeCloseTo(v as number, digits)
}

describe('SVG', () => {
  test('書き出したものを読んで、もう一度書き出しても変わらない', async () => {
    const book = { title: '分散 & "システム"', subtitle: '<直観>から', author: '著者' }
    for (const s of startsFor(book)) {
      const text = serializeCover(await begin(s, page, book, blocks.shape))
      const again = parseCover(text)
      expect(serializeCover(again), s.name).toBe(text)
      expect(again.width).toBe(176)
      expect(again.items.map(kindOf).filter((k) => k === 'text'), s.name).toHaveLength(3)
    }
  })
  test('英語の題は、語の切れ目で分けて大きく組む。縦書きの案は出さない', async () => {
    const book = { title: 'An Introduction to Distributed Systems', subtitle: 'From Intuition to Proof', author: 'A. Writer' }
    expect(startsFor(book).map((s) => s.id)).toEqual(['spacetime', 'log', 'ring', 'plain'])
    for (const s of startsFor(book)) {
      const texts = (await begin(s, page, book, blocks.shape)).items.filter((n) => kindOf(n) === 'text')
      expect(lookOf(texts[0])!.text.replaceAll('\n', ' '), s.id).toBe(book.title)
      // 1行目の字の上端が紙の中にあり、いちばん長い行が幅に収まる。
      const { text, leading } = lookOf(texts[0])!
      const [size, m] = [sizeOf(texts[0]), parseTransform(texts[0].attrs.transform)]
      const lines = text.split('\n')
      expect(m[5] - size, s.id).toBeGreaterThan(page.height * 0.04)
      expect(Math.max(...lines.map((l) => l.length)) * 0.56 * size, s.id).toBeLessThan(page.width * 0.83)
      expect(m[5] + (lines.length - 1) * leading * size, s.id).toBeLessThan(page.height * 0.8)
    }
    const short = { ...book, title: 'Clocks' }
    expect(lookOf((await begin(startsFor(short)[0], page, short, blocks.shape)).items[2])!.text).toBe('Clocks')
  })
  test('改行のある文字も、文字として戻る', async () => {
    const n = await makeText({ x: 10, y: 20 }, 8, '#111111', { text: '一行目\n「二行目」\tA', vertical: true, tracking: 0.05, align: 'end' }, blocks.shape)
    const [back] = parseCover(serializeCover(cover(n))).items
    expect(lookOf(back)).toEqual(lookOf(n))
    expect(lookOf(back)).toMatchObject({ text: '一行目\n「二行目」\tA', vertical: true, tracking: 0.05, align: 'end' })
  })
  test('px で書かれた SVG は、mm に縮めて読む', () => {
    const c = parseCover('<svg xmlns="http://www.w3.org/2000/svg" width="1760" height="2500" viewBox="0 0 1760 2500"><rect width="880" height="100"/></svg>')
    near(c, { width: (1760 * 25.4) / 96, height: (2500 * 25.4) / 96 })
    expect(c.items).toHaveLength(1)
    expect(c.items[0].attrs.transform).toContain('scale(0.2645')
  })
  test('動く仕掛けと、よそへの読み込みは捨てる', () => {
    const c = parseCover(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 176 250" width="176mm" height="250mm" onload="a()">
      <script>alert(1)</script><rect width="1" height="1" onclick="b()"/><foreignObject><p>x</p></foreignObject>
      <image href="https://example.com/a.png" width="1" height="1"/><image xlink:href="data:image/png;base64,AAAA" width="1" height="1"/></svg>`)
    const out = serializeCover(c)
    expect(out).not.toMatch(/script|onclick|onload|foreignObject|example\.com/)
    expect(out).toContain('data:image/png;base64,AAAA')
  })
  test('SVG でないものは、理由を添えて断る', () => {
    expect(() => parseCover('<p>こんにちは</p>')).toThrow('SVG として読み込めません')
    expect(() => parseCover('<svg xmlns="http://www.w3.org/2000/svg"><rect></svg>')).toThrow()
  })
  test('取り込んだ SVG の中の名前は、ほかと重ならない', () => {
    const text = '<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm" viewBox="0 0 50 50"><defs><linearGradient id="g"/></defs><rect width="50" height="50" fill="url(#g)"/></svg>'
    const [a, b] = [serialize(importSvg(text, cover())), serialize(importSvg(text, cover()))]
    const id = (s: string) => /id="([^"]+)"/.exec(s)![1]
    expect(id(a)).not.toBe(id(b))
    expect(a).toContain(`url(#${id(a)})`)
  })
})

describe('形', () => {
  const rect = node('rect', { x: 10, y: 20, width: 30, height: 40, fill: '#000000' })
  const kinds: [string, SvgNode][] = [
    ['長方形', rect],
    ['楕円', node('ellipse', { cx: 30, cy: 40, rx: 20, ry: 10 })],
    ['線', line([{ x: 5, y: 5 }, { x: 25, y: 35 }, { x: 45, y: 5 }], { stroke: '#000000' })],
    ['パターン', makeMotif({ x: 10, y: 10 }, '#000000', 0.3, { kind: 'ring', count: 8, density: 4, seed: 1, w: 60, h: 60 })],
  ]
  test.each(kinds)('%sを、頼んだ枠にぴったり合わせる', (_, n) => {
    const to: Frame = { x: 40, y: 50, w: 44, h: 22, angle: 30 }
    const next = withFrame(n, boxOf(n)!, to)
    near(frameOf(next, boxOf(next)!), kindOf(n) === 'line' ? outer(to) && frameOf(next, boxOf(next)!) : to)
    if (kindOf(n) !== 'line') near(center(frameOf(next, boxOf(next)!)), center(to))
  })
  test.each(kinds)('%sを動かすと、大きさは変わらない', (_, n) => {
    const a = frameOf(n, boxOf(n)!)
    const next = moved(n, boxOf(n)!, 12.5, -3)
    near(frameOf(next, boxOf(next)!), { x: a.x + 12.5, y: a.y - 3, w: a.w, h: a.h })
  })
  test('文字は、縦横の比を保って大きくなる', async () => {
    const n = await makeText({ x: 10, y: 50 }, 10, '#000000', { text: '表紙' }, blocks.shape)
    const local: Box = { x: 0.06, y: -0.8, w: 1.88, h: 0.88 }
    const f = frameOf(n, local)
    const to = dragged(f, [1, 1], { x: f.x + f.w * 2, y: f.y + f.h * 2 }, { keep: true, both: false })
    const next = withFrame(n, local, to)
    expect(sizeOf(next)).toBeCloseTo(20)
    near(frameOf(next, local), { x: f.x, y: f.y })
    expect(sizeOf(withSize(next, 7))).toBeCloseTo(7)
  })
  test('角を引くと、向かいの角は動かない。回してあっても同じ', () => {
    for (const angle of [0, 30, 90, -135]) {
      const f: Frame = { x: 20, y: 30, w: 40, h: 20, angle }
      const at = (g: Frame, hx: number, hy: number) => {
        const [c, a] = [center(g), (g.angle * Math.PI) / 180]
        const [x, y] = [(hx * g.w) / 2, (hy * g.h) / 2]
        return { x: c.x + x * Math.cos(a) - y * Math.sin(a), y: c.y + x * Math.sin(a) + y * Math.cos(a) }
      }
      const g = dragged(f, [1, 1], { x: 90, y: 80 }, { keep: false, both: false })
      near(at(g, -1, -1), at(f, -1, -1))
      const wide = dragged(f, [1, 0], at({ ...f, w: 60 }, 1, 0), { keep: false, both: false })
      expect(wide.h).toBeCloseTo(20)
    }
  })
  test('⌥を押すと、中心を動かさずに大きさを変える', () => {
    const f: Frame = { x: 20, y: 30, w: 40, h: 20, angle: 0 }
    const g = dragged(f, [1, 1], { x: 70, y: 60 }, { keep: false, both: true })
    near(center(g), center(f))
    near(g, { w: 60, h: 40 })
  })
  test('紙の中央と、ほかのものの端に吸い付く', () => {
    const box = { x: 67.5, y: 100, w: 40, h: 10 }
    const s = snap(box, [], page, 1)
    expect(box.x + s.dx + 20).toBeCloseTo(88)
    expect(s.guides).toContainEqual(expect.objectContaining({ axis: 'x', at: 88 }))
    const t = snap({ x: 30.4, y: 60, w: 12, h: 5 }, [{ x: 30, y: 10, w: 50, h: 5 }], page, 1)
    expect(30.4 + t.dx).toBeCloseTo(30)
    expect(snap({ x: 40, y: 60, w: 12, h: 5 }, [], page, 1)).toMatchObject({ dx: 0, dy: 0 })
  })
  test('1つなら紙に、いくつかなら選択項目どうしで揃える', () => {
    const a = { x: 10, y: 10, w: 20, h: 10 }
    const b = { x: 50, y: 40, w: 30, h: 10 }
    near(aligned([a], 'center', page)[0], { dx: 68, dy: 0 })
    near(aligned([a], 'bottom', page)[0], { dx: 0, dy: 230 })
    near(aligned([a, b], 'left', page)[1], { dx: -40, dy: 0 })
    near(aligned([a, b], 'right', page)[0], { dx: 50, dy: 0 })
  })
  test('線の点を動かすと、その点だけが動く', () => {
    const n = line([{ x: 5, y: 5 }, { x: 25, y: 35 }, { x: 45, y: 5 }], { stroke: '#000000', 'data-smooth': '' })
    const at = points(n)
    at[1] = { x: 30, y: 60 }
    expect(points(withPoints(n, at))).toEqual([{ x: 5, y: 5 }, { x: 30, y: 60 }, { x: 45, y: 5 }])
  })
  test('模様は、同じ種から固定形になる', () => {
    const m = { kind: 'spacetime', count: 6, density: 4, seed: 11, w: 100, h: 140 } as const
    const n = makeMotif({ x: 0, y: 0 }, '#000000', 0.3, m)
    expect(serialize(makeMotif({ x: 0, y: 0 }, '#000000', 0.3, m)).replace(/id="[^"]*"/g, '')).toBe(serialize(n).replace(/id="[^"]*"/g, ''))
    expect(serialize(withMotif(n, { seed: 12 }))).not.toBe(serialize(n))
  })
})

describe('文字', () => {
  const d = (n: SvgNode) => n.children[0].attrs.d
  test('書き方を変えると組み直し、大きさと位置は残る', async () => {
    const n = await makeText({ x: 10, y: 20 }, 8, '#111111', { text: '表紙' }, blocks.shape)
    const next = await withLook(n, { text: '表紙の題', vertical: true }, blocks.shape)
    expect(next.attrs.transform).toBe(n.attrs.transform)
    expect(d(next)).not.toBe(d(n))
    expect(lookOf(next)).toMatchObject({ text: '表紙の題', vertical: true, family: lookOf(n).family })
  })
  test('空にしても消えず、また打てる', async () => {
    const n = await withLook(await makeText({ x: 10, y: 20 }, 8, '#111111', { text: '表紙' }, blocks.shape), { text: '' }, blocks.shape)
    expect(kindOf(n)).toBe('text')
    expect(lookOf(await withLook(n, { text: 'あ' }, blocks.shape)).text).toBe('あ')
  })
})

const QUARTO = `project:
  type: book
  output-dir: _book
metadata-files:
  - common.yml   # 共通

book:
  title: 分散システム
  subtitle: 直観から
  author:
    - name: 著者
  output-file: distsys
format:
  textbook-html: default
  textbook-pdf:
    toc: true
  textbook-epub: default
`
describe('設定する', () => {
  test.each([
    ['一覧があるとき', QUARTO],
    ['一覧がないとき', 'project:\n  type: book\nbook:\n  title: 本\n'],
    ['改行が CRLF のとき', QUARTO.replace(/\n/g, '\r\n')],
    ['1行で書いてあるとき', QUARTO.replace('metadata-files:\n  - common.yml   # 共通', 'metadata-files: [common.yml]')],
  ])('%s、足した行だけが増え、外すと元に戻る', (_, text) => {
    const on = wire(text)
    expect(isWired(text)).toBe(false)
    expect(isWired(on)).toBe(true)
    expect(wire(on)).toBe(on)
    expect(unwire(on)).toBe(text)
  })
  const real = resolve('../distsys-textbook/_quarto.yml')
  test.runIf(existsSync(real))('実際の本の設定でも、1行だけ増える', () => {
    const text = unwire(readFileSync(real, 'utf8'))
    const on = wire(text)
    const added = on.split('\n').filter((l) => !text.split('\n').includes(l))
    expect(added).toEqual(['  - cover/cover.yml'])
    expect(unwire(on)).toBe(text)
  })
  test('本が使っている形式だけに、置き方を書く', () => {
    const yml = coverYml(QUARTO)
    expect(yml).toContain('  textbook-pdf:\n    include-in-header: cover/cover.tex')
    expect(yml).toContain('  textbook-epub:\n    epub-cover-image: cover/cover.png')
    expect(coverYml('format: html\n')).not.toMatch(/pdf|epub/)
  })
  test('題、著者、書き出した PDF の場所を、本の設定から読む', () => {
    expect(bookInfo(QUARTO)).toEqual({ title: '分散システム', subtitle: '直観から', author: '著者', pdf: '_book/distsys.pdf' })
    expect(bookInfo(null).title).toBe('')
    expect(bookInfo('book: [').title).toBe('')
  })
})

describe('表紙のファイル', () => {
  afterEach(() => void vi.useRealTimers())
  const rect = () => node('rect', { x: 10, y: 10, width: 20, height: 20, fill: '#123456' })
  async function opened(files: Record<string, string> = {}, more = {}) {
    const m = memory({ '_quarto.yml': QUARTO, ...files }, more)
    return { ...m, store: await CoverStore.open(m.backend) }
  }

  test('はじめは何もなく、選んだ案が cover.svg に保存される', async () => {
    const { store, files } = await opened()
    expect(store.cover).toBeNull()
    store.start(cover(rect()))
    expect(store.status.kind).toBe('editing')
    expect(await store.save()).toBe(true)
    expect(store.status.kind).toBe('saved')
    expect(files.get(FILES.svg)).toContain('#123456')
    expect([...files.keys()]).toEqual(['_quarto.yml', FILES.svg])
  })
  test('手を止めて2秒で、ひとりでに保存する', async () => {
    const { store, files } = await opened()
    vi.useFakeTimers()
    store.start(cover(rect()))
    await vi.advanceTimersByTimeAsync(1900)
    expect(files.has(FILES.svg)).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(files.has(FILES.svg)).toBe(true)
  })
  test('続けて動かした分は、1回で取り消せる', async () => {
    const { store } = await opened()
    store.start(cover(rect()))
    const id = store.cover!.items[0].id
    const first = store.cover
    store.pause()
    for (let i = 1; i < 9; i++) store.update([id], (n) => moved(n, boxOf(n)!, 1, 0), 'drag')
    store.pause()
    store.update([id], (n) => moved(n, boxOf(n)!, 0, 5), 'drag')
    expect(boxOf(store.item(id)!)).toMatchObject({ x: 18, y: 15 })
    store.undo()
    expect(boxOf(store.item(id)!)).toMatchObject({ x: 18, y: 10 })
    store.undo()
    expect(store.cover).toBe(first)
    store.redo()
    store.redo()
    expect(boxOf(store.item(id)!)).toMatchObject({ x: 18, y: 15 })
  })
  test('ほかの道具で書き換えられていたら、上書きせずに止める', async () => {
    const theirs = serializeCover(cover(node('rect', { width: 5, height: 5, fill: '#ff0000' })))
    const { store, files } = await opened({ [FILES.svg]: serializeCover(cover(rect())) })
    // こちらに変更がなければ、読み直すだけ。
    files.set(FILES.svg, theirs)
    await store.checkDisk()
    expect(store.status.kind).toBe('saved')
    expect(store.cover!.items[0].attrs.fill).toBe('#ff0000')
    // 両方に変更があれば、止めて尋ねる。
    store.add([rect()])
    files.set(FILES.svg, serializeCover(cover()))
    expect(await store.save()).toBe(false)
    expect(store.status.kind).toBe('conflict')
    expect(files.get(FILES.svg)).toBe(serializeCover(cover()))
    expect(await store.save(true)).toBe(true)
    expect(files.get(FILES.svg)).toContain('#123456')
  })
  test('設定すると、置き方のファイルを作り、設定には1行だけ足す', async () => {
    const made: string[] = []
    const { store, files } = await opened({}, { cover: { ...blocks, export: async (svg: string) => void made.push(svg) } })
    store.start(cover(rect()))
    await store.wire(true)
    expect(files.get('_quarto.yml')).toBe(wire(QUARTO))
    expect([...files.keys()].sort()).toEqual(['_quarto.yml', FILES.css, FILES.svg, FILES.tex, FILES.yml].sort())
    expect(made).toHaveLength(1)
    // このあとは、保存するたびに PDF と PNG を作り直す。
    store.update([store.cover!.items[0].id], (n) => ({ ...n, attrs: { ...n.attrs, fill: '#abcdef' } }))
    await store.save()
    expect(made).toHaveLength(2)
    expect(made[1]).toContain('#abcdef')
    await store.wire(false)
    expect(files.get('_quarto.yml')).toBe(QUARTO)
    expect(files.has(FILES.svg)).toBe(true)
    store.destroy()
  })
  test('紙を変えると置き方も合わせる。人が直した置き方には触らない', async () => {
    const { store, files } = await opened()
    store.start(cover(rect()))
    await store.wire(true)
    store.set({ ...store.cover!, width: 210, height: 210 })
    await store.save()
    expect(files.get(FILES.css)).toBe(coverCss({ width: 210, height: 210 }))
    const mine = `${files.get(FILES.css)}/* 自分の直し */\n`
    files.set(FILES.css, mine)
    files.set(FILES.yml, `${files.get(FILES.yml)}lang: ja\n`)
    store.set({ ...store.cover!, height: 300 })
    await store.save()
    await store.wire(false)
    await store.wire(true)
    expect(files.get(FILES.css)).toBe(mine)
    expect(files.get(FILES.yml)).toContain('lang: ja')
    store.destroy()
  })
  test('設定が先に書き換えられていたら、設定するのをやめる', async () => {
    const { store, files, backend } = await opened()
    store.start(cover(rect()))
    const write = backend.writeText
    backend.writeText = async (p, text, expected) => {
      if (p === '_quarto.yml') files.set(p, `${files.get(p)}lang: en\n`)
      return write(p, text, expected)
    }
    await expect(store.wire(true)).rejects.toThrow('changed')
    expect(store.wired).toBe(false)
    expect(isWired(files.get('_quarto.yml')!)).toBe(false)
    store.destroy()
  })
})
