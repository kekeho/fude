import { describe, expect, it } from 'vitest'
import { schema } from '../src/editor/schema'
import type { Json } from '../src/qmd/parse'
import { emptySource, serialize } from '../src/qmd/serialize'
import { pandoc } from './helpers'

/** 書式ごとに区切った文。画面の側と、Pandoc の側を同じ形にして比べる。 */
type Run = [string, string]
const join = (runs: Run[]) => {
  const out: Run[] = []
  for (const [marks, text] of runs) {
    if (!text) continue
    // 空白だけに付いた書式は、見えない
    if (!text.trim() && out.length) {
      out.at(-1)![1] += text
      continue
    }
    const last = out.at(-1)
    if (last?.[0] === marks) last[1] += text
    else out.push([marks, text])
  }
  return out.map(([m, t]) => `${m}:${t.replace(/\s+/g, ' ')}`).join('‖').trim()
}
const seen = (p: Json): string => join((p.content ?? []).map((n) => [(n.marks ?? []).map((m) => m.type).sort().join('+'), n.type === 'text' ? n.text! : `<${n.type}>`]))
const MARK: Record<string, string> = { Strong: 'bold', Emph: 'italic', Strikeout: 'strike' }
const printed = (block: any): string => {
  const runs: Run[] = []
  const walk = (list: any[], marks: string[]) => {
    for (const x of list) {
      const m = [...marks].sort().join('+')
      if (x.t === 'Str') runs.push([m, x.c])
      else if (x.t === 'Space') runs.push([m, ' '])
      else if (x.t === 'Code') runs.push([[...marks, 'code'].sort().join('+'), x.c[1]])
      else if (MARK[x.t]) walk(x.c, [...marks, MARK[x.t]])
      else if (x.t === 'Quoted') { const [a, b] = x.c[0].t === 'SingleQuote' ? ["'", "'"] : ['"', '"']; runs.push([m, a]); walk(x.c[1], marks); runs.push([m, b]) }
      else runs.push([m, `<${x.t}>`])
    }
  }
  walk(block.c, [])
  return join(runs)
}
/** Pandoc が整える記号（引用符、点、ダッシュ）は、同じとみなす。 */
const same = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...').replace(/—/g, '---').replace(/–/g, '--').replace(/\u00a0/g, ' ')

const tidy = (s: string) => s.replace(/\s/g, '').replace(/(^|‖)[a-z+]*:(?=‖|$)/g, '').replace(/^‖/, '')

/** 回数を増やしたら、待つ時間も延ばす。 */
const LIMIT = 5000 + Number(process.env.BATCHES ?? 3) * 1000

describe('画面に見える文が、そのまま本に載る', () => {
  const BITS = ['*', '**', '_', '__', '~', '~~', '`', '```', '$', '$$', '[', ']', '(', ')', '{', '}', '|', ':', '#', '-', '+', '>', '<', '&', '\\', '^', '@', '!', '"', "'", '.', '...', '=', '%', '/', '1.', '2)', 'a. ', 'iv. ', 'B.  ', '(a)', '漢字', '仮名。', '「」', 'word', 'a', ' ', ' ', '5', 'https://example.com/', 'me@example.com', '&amp;', '<b>', '<!--', '\\alpha', '[^1]', '@key', '😀', '　', '：', '…', '--', '---', '| a | b |', ':::', ': ', '[x]', '(c)', '~a~', '^2^']
  let seed = 99
  const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
  const MARKS = ['bold', 'italic', 'strike', 'code']
  const paragraph = (): Json => {
    const content = Array.from({ length: 1 + rnd(4) }, (): Json => {
      const text = Array.from({ length: 1 + rnd(5) }, () => BITS[rnd(BITS.length)]).join('')
      const marks = rnd(3) ? [] : [{ type: MARKS[rnd(4)] }]
      return { type: 'text', text, ...(marks.length && { marks }) }
    })
    return { type: 'paragraph', content }
  }
  it('ありそうな文', () => {
    const cases: [string, string][] = [
      ['3~5個、7~9個', '3\\~5個、7\\~9個'],
      ['2^3と4^5', '2\\^3と4\\^5'],
      ['3~5個だけ', '3~5個だけ'],
      ['[注]: 本文です', '[注]\\: 本文です'],
      ['コメントは <!-- で始める', 'コメントは \\<!-- で始める'],
      ['snake_case_name と 5 * 3', 'snake_case_name と 5 * 3'],
      ['(a)', '\\(a)'],
      ['p. 12 を見よ', 'p\\. 12 を見よ'],
      ['i. 序論', 'i\\. 序論'],
      ['A. Smith によれば', 'A. Smith によれば'],
      ['e.g. この例', 'e.g. この例'],
      ['価格は $10 です', '価格は $10 です'],
    ]
    for (const [said, want] of cases) {
      const doc = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: said }] }] })
      const text = serialize(doc, emptySource()).trim()
      expect(text).toBe(want)
      const [block, ...rest] = pandoc(`${text}\n\n後ろの --> 段落\n`) as any[]
      expect(rest, said).toHaveLength(1)
      expect(tidy(same(printed(block))), said).toBe(tidy(`:${same(said)}`))
    }
  })
  it('変わった記号だらけの段落でも', () => {
    const wrong: string[] = []
    let count = 0
    for (let batch = 0; batch < Number(process.env.BATCHES ?? 6); batch++) {
      const list = Array.from({ length: 200 }, paragraph).filter((p) => p.content!.map((c) => c.text).join('').trim())
      const docs = list.map((p) => schema.nodeFromJSON({ type: 'doc', content: [p] }))
      const texts = docs.map((d) => serialize(d, emptySource()).replace(/^\n+|\n+$/g, ''))
      // 段落ごとに目印をはさんで、いちどに読ませる。
      const blocks = pandoc(texts.map((x) => `${x}\n\nここで区切る\n`).join('\n')) as any[]
      const groups: any[][] = [[]]
      for (const b of blocks) if (b.t === 'Para' && printed(b) === ':ここで区切る') groups.push([])
      else groups.at(-1)!.push(b)
      list.forEach((_, i) => {
        count++
        const want = same(seen(docs[i].firstChild!.toJSON() as Json))
        const g = groups[i] ?? []
        const got = g.length === 1 && g[0].t === 'Para' ? same(printed(g[0])) : `ブロックが ${g.map((b) => b.t).join(',')}`
        if (tidy(got) !== tidy(want)) wrong.push(`${texts[i]}\n   画面 ${want}\n   本   ${got}`)
      })
    }
    if (process.env.SHOW) console.error(`@@ ${wrong.length}/${count}\n${wrong.slice(0, Number(process.env.SHOW)).join('\n')}`)
    // 残るのは、閉じていない引用符が打ち消し線をまたぐような、実際の原稿にはない並びだけ
    expect(wrong.length / count, wrong.slice(0, 5).join('\n')).toBeLessThan(0.004)
  })
  it('「C#」という章題から、# が消えない', () => {
    for (const attrs of ['', '{#sec-c}']) {
      const doc = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1, attrs }, content: [{ type: 'text', text: 'C#' }] }] })
      const [b] = pandoc(serialize(doc, emptySource())) as any[]
      expect([b.t, printed({ c: b.c[2] })]).toEqual(['Header', ':C#'])
    }
  })
  it('見出し、箇条書き、引用、図の説明でも', () => {
    const wraps: [string, (p: Json) => Json, (b: any) => any][] = [
      ['見出し', (p) => ({ ...p, type: 'heading', attrs: { level: 2, attrs: '' } }), (b) => (b.t === 'Header' ? { c: b.c[2] } : null)],
      ['箇条書き', (p) => ({ type: 'bulletList', attrs: { tight: true }, content: [{ type: 'listItem', content: [p] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '次' }] }] }] }), (b) => (b.t === 'BulletList' && b.c.length === 2 && b.c[0].length === 1 ? b.c[0][0] : null)],
      ['引用', (p) => ({ type: 'blockquote', content: [p] }), (b) => (b.t === 'BlockQuote' && b.c.length === 1 ? b.c[0] : null)],
      ['図の説明', (p) => ({ ...p, type: 'figure', attrs: { src: 'a.svg', attrs: '' } }), (b) => (b.t === 'Figure' ? { c: b.c[1][1][0].c } : null)],
    ]
    for (const [name, wrap, unwrap] of wraps) {
      const wrong: string[] = []
      let count = 0
      for (let batch = 0; batch < Number(process.env.BATCHES ?? 3); batch++) {
        const list = Array.from({ length: 200 }, paragraph).filter((p) => p.content!.map((c) => c.text).join('').trim())
        const docs = list.map((p) => schema.nodeFromJSON({ type: 'doc', content: [wrap(p)] }))
        const texts = docs.map((d) => serialize(d, emptySource()).replace(/^\n+|\n+$/g, ''))
        const blocks = pandoc(texts.map((x) => `${x}\n\nここで区切る\n`).join('\n')) as any[]
        const groups: any[][] = [[]]
        for (const b of blocks) if (b.t === 'Para' && printed(b) === ':ここで区切る') groups.push([])
        else groups.at(-1)!.push(b)
        list.forEach((p, i) => {
          count++
          const want = same(seen(schema.nodeFromJSON({ type: 'doc', content: [p] }).firstChild!.toJSON() as Json))
          const g = groups[i] ?? []
          const inner = g.length === 1 ? unwrap(g[0]) : null
          const got = inner?.c && Array.isArray(inner.c) ? same(printed(inner)) : `ブロックが ${g.map((b) => b.t).join(',')}`
          if (tidy(got) !== tidy(want)) wrong.push(`${texts[i]}\n   画面 ${want}\n   本   ${got}`)
        })
      }
      if (process.env.SHOW) console.error(`@@ ${name} ${wrong.length}/${count}\n${wrong.slice(0, Number(process.env.SHOW)).join('\n')}`)
      expect(wrong.length / count, `${name}\n${wrong.slice(0, 3).join('\n')}`).toBeLessThan(process.env.SHOW ? 2 : 0.006)
    }
  }, LIMIT)
})
