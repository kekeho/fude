import { parse as yaml } from 'yaml'
import { describe, expect, it } from 'vitest'
import { editBook, readBook } from '../src/bookSettings'
import { insertChapter, listedChapters, moveChapter } from '../src/chapters'
import { schema } from '../src/editor/schema'
import { fromSvg, toSvg } from '../src/figure/draw'
import { move, remove, type Figure, type Item } from '../src/figure/model'
import { FORMS } from '../src/figure/shapes'
import { draftsOf } from '../src/intake'
import { newBook, papersOf } from '../src/newbook'
import { parse } from '../src/qmd/parse'
import { glossOf, writeGloss } from '../src/qmd/ruby'
import { toQmd } from '../src/qmd/serialize'

/** 種を決めたでたらめ。落ちたら、同じ種でやり直せる。 */
function dice(seed: number) {
  const next = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const int = (n: number) => Math.floor(next() * n)
  const of = <T,>(list: readonly T[]): T => list[int(list.length)]
  return { int, of, some: (n: number, list: readonly string[]) => Array.from({ length: 1 + int(n) }, () => of(list)).join('') }
}
const ODD = ['あ', '漢字', 'A', ' ', '　', '"', "'", ':', '#', '*', '_', '[', ']', '{', '}', '$', '\\', '`', '@', '<', '>', '|', '～', '「', '」', '。', '-', '1.', '%', '&', '~', '^', '!', '=', '／']

describe('でたらめな入力でも壊れない', () => {
  it('本の設定: 書名と著者に何を入れても、読み直すと同じで、ほかは変わらない', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const d = dice(seed)
      const lang = d.of(['ja', 'en'] as const)
      const text = newBook({ title: '題', author: d.int(2) ? '著者' : '', kind: d.of(['story', 'practical'] as const), lang, vertical: !!d.int(2), paper: d.of(papersOf(lang)).id })['_quarto.yml']
      const want = { title: d.some(8, ODD).trim() || '題', author: d.some(6, ODD).trim(), subtitle: d.some(6, ODD).trim(), numbered: !!d.int(2) }
      const after = editBook(text, want)
      expect(readBook(after), `seed ${seed}`).toMatchObject(want)
      expect(listedChapters(after)).toEqual(listedChapters(text))
      expect(yaml(after).format.pdf).toEqual(yaml(text).format.pdf)
    }
  })
  it('章を足して動かしても、設定のほかの行は残る', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const d = dice(seed)
      let text = newBook({ title: '題', author: '', kind: 'story', lang: 'ja', vertical: true, paper: 'a5' })['_quarto.yml']
      for (let n = 2; n < 8; n++) text = insertChapter(text, `chapters/c${n}.qmd`, d.of(listedChapters(text)), 'after')
      const names = [...listedChapters(text)].sort()
      for (let i = 0; i < 6; i++) {
        const [a, b] = [d.of(listedChapters(text)), d.of(listedChapters(text))]
        if (a === b || /^index/.test(a)) continue
        text = moveChapter(text, a, b, 'after')
      }
      expect([...listedChapters(text)].sort(), `seed ${seed}`).toEqual(names)
      expect(yaml(text).format.pdf.classoption).toContain('tate')
    }
  })
  it('取り込み: どんなテキストでも、文字を落とさず、書いたものを読み直すと同じ文書になる', () => {
    const words = [...ODD.filter((x) => x.trim()), '第一章', '\n', '\n\n', '＊\n', '彼は言った', '《かんじ》']
    const bare = (s: string) => s.replace(/[\s\u3000]/g, '')
    for (let seed = 1; seed <= 400; seed++) {
      const text = dice(seed).some(40, words)
      const drafts = draftsOf({ name: '名', kind: 'text', text }, true)
      for (const x of drafts) {
        const doc = schema.nodeFromJSON(parse(x.qmd).doc)
        expect(toQmd(doc).trimEnd(), `seed ${seed}: ${JSON.stringify(text)}`).toBe(x.qmd.trimEnd())
      }
      // ルビの括弧と、場面の印、足した題を除いて、もとの文字がそろっている
      const got = drafts.flatMap((x) => {
        const out: string[] = []
        schema.nodeFromJSON(parse(x.qmd).doc).descendants((n) => {
          if (n.isText) out.push(n.text!)
          else if (n.type.name === 'rawInline') out.push(glossOf(n.attrs.raw)!.base, glossOf(n.attrs.raw)!.reading ?? '')
          else if (n.type.name === 'horizontalRule') out.push('')
        })
        return out
      })
      const letters = (s: string) => [...bare(s)].filter((c) => /[\p{L}\p{N}]/u.test(c) && c !== '名').sort().join('')
      expect(letters(got.join('')), `seed ${seed}: ${JSON.stringify(text)}`).toBe(letters(text))
    }
  })
  it('ルビ: どんな文字でも、書いて読むと戻る', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const d = dice(seed)
      const base = d.some(5, ODD).replace(/\s+/g, ' ').trim()
      if (!base) continue
      const reading = d.int(3) ? d.some(4, ['か', 'な', 'カ', 'ー', '・', 'a']) : null
      expect(glossOf(writeGloss({ base, reading })), `seed ${seed} ${base}`).toEqual({ base, reading })
    }
  })
  it('図: 動かしても消しても、SVG に数字の抜けがなく、開き直すと同じ', () => {
    const shapes = ['rect', 'round', 'ellipse', 'diamond', 'cylinder', 'balloon', 'person', 'area', 'none', ...Object.keys(FORMS)]
    for (let seed = 1; seed <= 200; seed++) {
      const d = dice(seed)
      const items: Item[] = Array.from({ length: 2 + d.int(6) }, (_, n) => ({ id: `b${n}`, kind: 'box', shape: d.of(shapes), label: d.some(4, ODD), x: d.int(600) - 100, y: d.int(400) - 100, w: 16 + d.int(200), h: 16 + d.int(200) }))
      for (let n = 0; n < 4; n++) {
        const [a, b] = [d.of(items.slice(0, 2)).id, d.of(items.slice(0, 2)).id]
        items.push({ id: `l${n}`, kind: 'link', from: a === b ? { x: d.int(300), y: d.int(300) } : { on: a, x: 0, y: 0 }, to: { on: b, x: 0, y: 0 }, label: '', head: 'end', ...(d.int(2) && { bend: d.int(200) - 100 }) } as Item)
      }
      let f: Figure = { v: 1, items }
      f = move(f, new Set([d.of(items).id]), d.int(200) - 100, d.int(200) - 100)
      if (d.int(2)) f = remove(f, [d.of(items).id])
      const svg = toSvg(f)
      expect(svg, `seed ${seed}`).not.toMatch(/NaN|undefined|Infinity/)
      expect(fromSvg(svg), `seed ${seed}`).toEqual(JSON.parse(JSON.stringify(f)))
      for (const i of f.items) if (i.kind === 'link') for (const e of [i.from, i.to]) if (e.on) expect(f.items.some((x) => x.id === e.on), `seed ${seed}`).toBe(true)
    }
  })
})
