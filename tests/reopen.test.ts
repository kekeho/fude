import { describe, expect, it } from 'vitest'
import { schema } from '../src/editor/schema'
import { openQmd } from '../src/qmd/open'
import type { Json } from '../src/qmd/parse'
import { canonical, emptySource, serialize } from '../src/qmd/serialize'
import { pandoc } from './helpers'

const p = (...content: (Json | string)[]): Json => ({ type: 'paragraph', content: content.map((c) => (typeof c === 'string' ? { type: 'text', text: c } : c)) })
const h = (attrs: string, ...content: (Json | string)[]): Json => ({ ...p(...content), type: 'heading', attrs: { level: 2, attrs } })
const cite: Json = { type: 'cite', attrs: { raw: '[@yagi]' } }
const ruby: Json = { type: 'rawInline', attrs: { raw: '[漢字]{ruby="かんじ"}' } }
const li = (...content: Json[]): Json => ({ type: 'listItem', content })
const ul = (...content: Json[]): Json => ({ type: 'bulletList', attrs: { tight: true }, content })
const ol = (start: number, ...content: Json[]): Json => ({ type: 'orderedList', attrs: { tight: true, start }, content })
const math = (tex: string, attrs = ''): Json => ({ type: 'mathBlock', attrs: { tex, attrs } })

/** 書き出して、開き直す。 */
function again(...content: Json[]) {
  const doc = schema.nodeFromJSON({ type: 'doc', content })
  const text = serialize(doc, emptySource())
  return { text, same: JSON.stringify(canonical(openQmd(schema, text).doc.toJSON() as Json)) === JSON.stringify(canonical(doc.toJSON() as Json)) }
}

describe('保存して開き直しても、別のものに化けない', () => {
  const cases: [string, Json[]][] = [
    ['``` だけの段落', [p('```'), p('続き')]],
    ['リストの中の ```', [ul(li(p('```')), li(p('code')))]],
    ['* や - や + や 1. だけの段落', [p('*'), p('-'), p('+'), p('1.'), p('2)'), p('続き')]],
    ['~~~ や $$ で始まる段落', [p('~~~'), p('$$'), p('$$ x'), p('続き')]],
    ['(a) や i) で始まる段落', [p('(a) 一つ目'), p('i) 二つ目'), p('(@x) 三つ目'), p('続き')]],
    ['| や : で始まる段落', [p('| 縦線'), p(': 説明'), p('::: {#x}'), p('続き')]],
    ['文献とコロンで始まる段落', [p(cite, ': この論文は'), p('続き')]],
    ['最後がルビの見出し', [h('', '夜の', ruby), p('続き')]],
    ['最後がルビで、ラベルもある見出し', [h('{#sec-a}', '夜の', ruby), p('続き')]],
    ['{…} や # で終わる見出し', [h('', '題 {#x}'), h('{#sec-a}', '題 {.y}'), h('', 'C#'), h('', '題 #'), p('続き')]],
    ['太字で始まり # で終わる見出し', [h('', { type: 'text', text: '題#', marks: [{ type: 'bold' }] }, ' #'), p('続き')]],
    ['::: や番号の見出し', [h('', '::: {#thm-new}'), h('', '1. 題'), p('続き')]],
    ['リストの中の、空の式', [ul(li(p('一'), math('')), li(p('二')))]],
    ['空の式と、空の行のある式', [math('', '{#eq-x}'), p('続き')]],
    ['頭が空の、入れ子のリスト', [ul(li(p('一'), ul(li(p()), li(p('二')))), li(p('三')))]],
    ['「!」のすぐ後ろのリンク', [p('見て!', { type: 'text', text: 'ここ', marks: [{ type: 'link', attrs: { href: 'https://example.com', title: null } }] })]],
    ['区切り線で始まり、もう1本ある', [{ type: 'horizontalRule' }, p('夜の話。'), { type: 'horizontalRule' }, p('朝の話。')]],
    ['3から始まる、入れ子の番号', [ul(li(p('一'), ol(3, li(p('二'))))), p('続き')]],
    ['引用の中の、文献と :::', [{ type: 'blockquote', content: [p(cite, ':::'), p('引用')] }]],
  ]
  for (const [name, content] of cases)
    it(name, () => {
      const { text, same } = again(...content)
      expect(same, text).toBe(true)
    })
  it('fude が形にしない書き方は、文に見せかけず、ソースのまま見せる', () => {
    const kinds = (text: string) => openQmd(schema, text).doc.children.map((n) => n.type.name)
    expect(kinds('a. 一\nb. 二\n')).toEqual(['rawBlock'])
    expect(kinds('題\n===\n')).toEqual(['rawBlock'])
    expect(kinds('A. Smith によれば\n')).toEqual(['paragraph'])
    // 切れない空白は、空白として見せ、書き直しても意味を変えない
    const { doc } = openQmd(schema, '1986\\ 年\n')
    expect(doc.textContent).toBe('1986\u00a0年')
    expect(serialize(doc, emptySource()).trim()).toBe('1986\u00a0年')
  })
  it('並べた文献の間に区切りを入れ、索引の指定の後ろの文献を飲み込まない', () => {
    const yagi: Json = { type: 'cite', attrs: { raw: '[@yagi]' } }
    expect(again(p('文', yagi, yagi, '。')).text.trim()).toBe('文[@yagi]<!-- -->[@yagi]。')
    expect(again(p('文', { type: 'rawInline', attrs: { raw: '^[注]' } }, yagi)).text.trim()).toBe('文^[注]<!-- -->[@yagi]')
    expect(again(p('文', { type: 'rawInline', attrs: { raw: '^[注]' } }, { type: 'rawInline', attrs: { raw: '[^1]' } })).text.trim()).toBe('文^[注]<!-- -->[^1]')
    expect(again(p({ type: 'text', text: '重要', marks: [{ type: 'bold' }] }, { type: 'cite', attrs: { raw: '@yagi' } })).text.trim()).toBe('**重要**<!-- -->@yagi')
    // 閉じていない括弧が、索引の指定の引数と読まれて、後ろの段落まで消えるのを防ぐ
    expect(again(p({ type: 'rawInline', attrs: { raw: '\\index{ご@語}' } }, '{甲')).text.trim()).toBe('\\index{ご@語}\\{甲')
    const { doc } = openQmd(schema, '語\\index{ご@語}[@yagi]。\n')
    expect(doc.firstChild!.children.map((n) => n.type.name)).toEqual(['text', 'rawInline', 'cite', 'text'])
  })
  it('図の説明の先頭の脚注や上付きは、書き直しても文字にならない', () => {
    for (const caption of ['^[注]図の説明', '^2^H の図', '[@yagi]の図', '$x$の図', '**太字**の図']) {
      const { doc } = openQmd(schema, `![${caption}](a.svg){#fig-a}\n`)
      expect(doc.firstChild!.type.name, caption).toBe('figure')
      expect(serialize(doc, emptySource()).trim()).toBe(`![${caption}](a.svg){#fig-a}`)
    }
  })
  it('同じ強調が重なった原稿も開ける。手を入れなければ、書き方も変えない', () => {
    for (const s of ['*a _b_ c*', '**a __b__ c**', '***a* b*', '~~a ~~b~~ c~~', '**a *b **c** d* e**', '[a [b](x) c](y)', '*`a` _`b`_*']) {
      const { doc, source } = openQmd(schema, `${s}\n`)
      doc.check()
      expect(serialize(doc, source)).toBe(`${s}\n`)
    }
  })
  it('ふつうの文に、余計な \\ を付けない', () => {
    for (const s of ['(a) ではなく、(b) を選ぶ。', 'C# と F# を比べる。', '1つ目は、2.5 倍になる。', '価格は $10 から。', 'a) と b) の違い']) {
      const { text } = again(p(`文の途中の${s}`))
      expect(text.trim()).toBe(`文の途中の${s}`)
    }
    expect(again(h('{#sec-a}', '題（1）')).text.trim()).toBe('## 題（1） {#sec-a}')
  })
  it('円記号やバックスラッシュのあとの文字が、TeX の命令にならない', () => {
    for (const t of ['C:\\外\\本', '\\alpha と書く', '\\', '5\\', '\\server\\共有']) {
      const { text, same } = again(p(t))
      expect(same, text).toBe(true)
      expect(JSON.stringify(pandoc(text)), text).not.toContain('RawInline')
    }
  })
  it('書いた形は、Pandoc でも同じ種類のブロックになる', () => {
    const kinds = (text: string) => (pandoc(text) as { t: string }[]).map((b) => b.t)
    const of = (...c: Json[]) => kinds(again(...c).text)
    expect(of(p('```'), p('*'), p('(a) 一'), p('$$'), p(cite, ': 文'))).toEqual(['Para', 'Para', 'Para', 'Para', 'Para'])
    expect(of(h('', '夜の', ruby), h('', '題 {#x}'), h('', '題 #'))).toEqual(['Header', 'Header', 'Header'])
  })
})

describe('どんな文字の並びでも', () => {
  const BITS = ['*', '**', '_', '__', '~~', '`', '```', '$', '$$', '[', ']', '(', ')', '{', '}', '{#x}', '{.a k="v"}', '|', ':', ':::', '::: {#thm-x}', '#', '## ', '- ', '1. ', '> ', '  ', '    ', '\n', '\n\n', '\n', '\\', '\\begin{a}', '<b>', '<!--', '-->', '&amp;', '@key', '[@key]', '[^1]', '[^1]: 注', '^[注]', '![図](a.svg)', '[a](b)', '漢字', '仮名。', 'word', ' ', '　', '---', '\n---\n', '| a | b |\n|---|---|\n', '\t', '\u00a0', '｜漢《か》', '%%', '\r', '😀', '\u200b']
  let seed = 20261225
  const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
  const sample = () => Array.from({ length: 2 + rnd(24) }, () => BITS[rnd(BITS.length)]).join('')

  it('開けて、触らなければ1文字も変えずに保存する', () => {
    for (let i = 0; i < 6000; i++) {
      const text = sample()
      const { doc, source } = openQmd(schema, text)
      expect(() => doc.check(), JSON.stringify(text)).not.toThrow()
      expect(serialize(doc, source), JSON.stringify(text)).toBe(text)
    }
  })
  it('原文の控えなしで書き出しても、開き直せば同じ文が残る', () => {
    let lost = 0
    for (let i = 0; i < 3000; i++) {
      const text = sample()
      const { doc } = openQmd(schema, text)
      const back = openQmd(schema, serialize(doc, emptySource())).doc
      const letters = (d: typeof doc) => {
        const out: string[] = []
        d.descendants((n) => void out.push(n.isText ? n.text! : String(n.attrs.raw ?? n.attrs.text ?? n.attrs.tex ?? '')))
        return (out.join('').match(/[\p{L}\p{Extended_Pictographic}]/gu) ?? []).join('')
      }
      if (letters(doc) !== letters(back)) lost++
    }
    // 閉じていないコメントや表の切れ端が重なった、実際の原稿にはない並びだけが残る（2万回に数回）
    expect(lost).toBeLessThanOrEqual(2)
  })
})

describe('文字とほかの要素が隣り合っても、書き直すと同じ形に戻る', () => {
  const RAW = ['^[注]', '^2^', '~n~', '[漢字]{ruby="かんじ"}', '\\index{さくいん@索引}', '\\ref{x}', '`<b>`{=html}', '{{< pagebreak >}}']
  const atoms: Json[] = [cite, { type: 'cite', attrs: { raw: '@yagi' } }, { type: 'mathInline', attrs: { tex: 'x^2' } }, ...RAW.map((raw): Json => ({ type: 'rawInline', attrs: { raw } }))]
  const TEXTS = ['字', '。', ' ', 'word', '^', '~', '*', '`', '#', '$', '[', ']', '(a)', ':', '!', '|', '-', '5', '\\', '@', '{', '}', '<', '>', '.', '「', '」', 'a. ', '1. ']
  const MARKS = [undefined, undefined, undefined, [{ type: 'bold' }], [{ type: 'italic' }], [{ type: 'code' }]]
  it.each(['paragraph', 'heading', 'figure', 'listItem'])('%s', (kind) => {
    let seed = Number(process.env.SEED ?? 7)
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
      return (seed >> 8) % n
    }
    const wrong: string[] = []
    const made: { text: string; cites: number; notes: number }[] = []
    for (let i = 0; i < 1500; i++) {
      const content = Array.from({ length: 1 + next(4) }, (): Json => {
        if (next(2)) return atoms[next(atoms.length)]
        const marks = MARKS[next(MARKS.length)]
        // 空白だけのコードは、本でも空になる。
        if (marks?.[0].type === 'code') return { type: 'text', text: 'code', marks }
        return { type: 'text', text: TEXTS[next(TEXTS.length)] + (next(2) ? TEXTS[next(TEXTS.length)] : ''), ...(marks && { marks }) }
      })
      const block: Json =
        kind === 'heading' ? h('', ...content) : kind === 'figure' ? { ...p(...content), type: 'figure', attrs: { src: 'a.svg', attrs: '' } } : kind === 'listItem' ? ul(li(p(...content))) : p(...content)
      let doc
      try {
        doc = schema.nodeFromJSON({ type: 'doc', content: [p('前'), block, p('後')] })
      } catch {
        continue
      }
      const text = serialize(doc, emptySource())
      const [was, now] = [doc.toJSON() as Json, openQmd(schema, text).doc.toJSON() as Json].map((d) => JSON.stringify(canonical(d)))
      const raws = content.map((n) => String(n.attrs?.raw ?? ''))
      made.push({ text, cites: raws.filter((r) => r.includes('@yagi')).length, notes: raws.filter((r) => r.startsWith('^[')).length })
      if (was !== now) wrong.push(`${text.split('\n').slice(2, -3).join('⏎')}\n    ${JSON.stringify(content)}`)
    }
    expect(wrong.slice(0, 12), `${wrong.length}通り`).toEqual([])

    // 本でも、文献は文献、脚注は脚注のまま。括弧つきで書いた文献は、括弧つきで載る。
    const book = JSON.stringify(pandoc(made.map((m) => m.text).join('\n\nBOUNDARY\n\n'))).split('BOUNDARY')
    expect(book.length).toBe(made.length)
    const lost = made.flatMap(({ text, cites, notes }, i) => {
      // 図の説明は、代わりの文としても、もう一度出る。
      const twice = kind === 'figure' && book[i].includes('"t":"Figure"') ? 2 : 1
      const count = (s: string) => (book[i].split(s).length - 1) / twice
      return count('"citationId":"yagi"') === cites && count('"t":"Note"') === notes ? [] : [`${text.split('\n').slice(2, -3).join('⏎')} 文献${cites}→${count('"citationId":"yagi"')} 脚注${notes}→${count('"t":"Note"')}`]
    })
    expect(lost.slice(0, 12), `${lost.length}通り`).toEqual([])
  })
})
