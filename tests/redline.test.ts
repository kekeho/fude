import { describe, expect, it } from 'vitest'
import { flatten } from '../src/editor/flatten'
import { eachBlock, newId } from '../src/editor/ids'
import { schema } from '../src/editor/schema'
import { parse } from '../src/qmd/parse'
import { redline } from '../src/review/redline'
import { findQuote } from '../src/sidecar/match'

const chapter = (path: string, qmd: string) => {
  const { doc } = parse(qmd)
  eachBlock(doc, (b) => void ((b.attrs ??= {}).bid = newId()))
  return { path, doc: schema.nodeFromJSON(doc) }
}
const A = 'author="編集者" date="2026-12-01T10:00:00Z"'
const ins = (s: string) => `[${s}]{.insertion ${A}}`
const del = (s: string) => `[${s}]{.deletion ${A}}`
const on = (id: number, body: string, s: string) => `[${body}]{.comment-start id="${id}" ${A}}${s}[]{.comment-end id="${id}"}`

/** 提案をすべて反映したときの、段落の文。 */
function applied(book: ReturnType<typeof chapter>[], got: NonNullable<ReturnType<typeof redline>>) {
  const texts = new Map<string, string>()
  for (const { doc } of book) doc.descendants((n, pos) => void (n.isTextblock && texts.set(n.attrs.bid, flatten(n, pos).text)))
  for (const { finding: f } of got.findings) {
    const now = texts.get(f.block)!
    const at = findQuote(now, f.quote!)!
    texts.set(f.block, now.slice(0, at.from) + f.suggestion! + now.slice(at.to))
  }
  return [...texts.values()]
}

describe('Word の赤入れを、いまの原稿への提案にする', () => {
  const book = () => [chapter('a.qmd', '# 時計\n\n鐘が三つ鳴った。栞は**ゆっくり**顔を上げた。\n\n鐘が三つ鳴った。誰もいない。[@yagi]によれば、違う。\n'), chapter('b.qmd', '# 庭\n\n[栞]{ruby="しおり"}は庭に出た。\n\n- 梅\n- 桜\n')]

  it('直す、足す、消すを、それぞれの場所の提案にする', () => {
    const b = book()
    const got = redline(`# 時計\n\n${ins('朝、')}鐘が${del('三つ')}${ins('四つ')}鳴った。栞は**ゆっくり**${ins('と')}顔を上げた。\n\n鐘が三つ鳴った。${del('誰もいない。')}[1]によれば、違う${ins('らしい')}。\n\n# 庭\n\n｜栞《しおり》は${ins('｜裏《うら》')}庭に出た。\n\n- 梅${ins('の木')}\n- 桜`, b)!
    expect(got.fits).toBe(true)
    expect(got.notes).toEqual([])
    expect(applied(b, got)).toEqual(['時計', '朝、鐘が四つ鳴った。栞はゆっくりと顔を上げた。', '鐘が三つ鳴った。[@yagi]によれば、違うらしい。', '庭', '[栞]{ruby="しおり"}は[裏]{ruby="うら"}庭に出た。', '梅の木', '桜'])
    expect(got.findings.every((x) => x.finding.by === 'word' && x.finding.category === '編集者')).toBe(true)
  })
  it('コメントは、付いていた文のメモになる', () => {
    const got = redline(`鐘が三つ鳴った。誰も${on(1, '本当に？', 'いない')}。[1]によれば、違う。`, book())!
    expect(got.findings).toEqual([])
    expect(got.notes).toMatchObject([{ path: 'a.qmd', body: '編集者: 本当に？', place: { quote: { exact: 'いない' } } }])
  })
  it('段落の追加や、見つからない変更は、捨てずにメモにする', () => {
    const got = redline(`鐘が三つ鳴った。栞は**ゆっくり**顔を上げた。\n\n${ins('新しい段落。')}\n\n本にない段落の${del('古い')}${ins('新しい')}言葉。`, book())!
    expect(got.findings).toEqual([])
    expect(got.notes.map((n) => n.body)).toEqual(['編集者: 追加: 「新しい段落。」', '編集者: 変更: 「古い」→「新しい」（もとの文: 「本にない段落の古い言葉。」）'])
    // 直前の段落に付く
    expect(got.notes.every((n) => n.path === 'a.qmd')).toBe(true)
  })
  it('もう反映してある変更は、繰り返さない', () => {
    const b = [chapter('a.qmd', '栞は庭に出て、鐘を聞いた。\n')]
    const got = redline(`栞は庭に${del('出た。')}${ins('出て、')}鐘を聞いた。`, b)!
    expect(got).toMatchObject({ findings: [], notes: [] })
  })
  it('渡したあとに原稿のほうも直していても、残っている所には付く', () => {
    const b = [chapter('a.qmd', '栞は夕方の庭に出た。鐘が鳴り、鳥が飛んだ。\n')]
    const got = redline(`栞は庭に出た。鐘が${del('鳴り')}${ins('鳴って')}、鳥が${ins('一羽')}飛んだ。`, b)!
    expect(applied(b, got)).toEqual(['栞は夕方の庭に出た。鐘が鳴って、鳥が一羽飛んだ。'])
  })
  it('英語では、引用符の形が違っても見つかり、語の途中で切らない', () => {
    const b = [chapter('a.qmd', '"It\'s late," she said, and the bell rang.\n')]
    const got = redline(`“It’s late,” she said${ins(' quietly')}, and the bell ${del('rang')}${ins('tolled')}.`, b)!
    expect(got.findings.map((x) => [x.finding.quote!.exact, x.finding.suggestion])).toEqual([['said', 'said quietly'], ['rang', 'tolled']])
  })
  it('語の間の空白を失わず、書き出しで付いた番号にも惑わされない', () => {
    const b = [chapter('a.qmd', '## Four questions\n\nIt suggests something small to try.\n')]
    const got = redline(`## 1.2 ${del('Fo')}${ins('Your fo')}ur questions\n\nIt suggests something ${ins('very ')}small to try${ins(' now')}.`, b)!
    expect(applied(b, got)).toEqual(['Your four questions', 'It suggests something very small to try now.'])
  })
  it('Pandoc が印の外に出した空白を、二重にしない', () => {
    const b = [chapter('a.qmd', 'The quick brown fox jumps.\n\nIt was a very old house.\n\nShe ran home.\n')]
    const got = redline(`The ${del('quick')} ${ins('fast')} brown fox ${ins('gladly')} ${del('jumps')}${ins('leaps')}.\n\nIt was a ${del('very')} old house.\n\nShe ${ins('quietly')} ran home.`, b)!
    expect(applied(b, got)).toEqual(['The fast brown fox gladly leaps.', 'It was a old house.', 'She quietly ran home.'])
    expect(got.findings).toHaveLength(4)
  })
  it('別の原稿なら、そうと分かる。印のない原稿は、赤入れとみなさない', () => {
    expect(redline(`まったく別の話の${del('一行目')}で、似た文はどこにもない。\n\nこれも${ins('違う')}話。`, book())!.fits).toBe(false)
    expect(redline('鐘が三つ鳴った。[下線]{.underline}', book())).toBeNull()
  })
  it('図の入った表は HTML で来る。キャプションへの赤入れも、題への赤入れも落とさない', () => {
    const b = [chapter('a.qmd', '# 時計\n\n![三つの鐘と & 庭](bell.svg){#fig-bell}\n\n庭に出た。\n')]
    const H = 'data-author="編集者" data-date=""'
    const got = redline(`---\nsubtitle: "鐘の[本]{.insertion ${A.replace(/"/g, '\\"')}}"\ntitle: 夜\n---\n\n# 時計\n\n<table>\n<tr>\n<td><p><img src="x.png" /></p>\n<p>図 1.1: 三つの<span class="deletion" ${H}>鐘</span><span class="insertion" ${H}>時計</span>と &amp; 庭</p></td>\n</tr>\n</table>\n\n庭に出た。`, b)!
    expect(applied(b, got)).toEqual(['時計', '三つの時計と & 庭', '庭に出た。'])
    expect(got.notes.map((n) => n.body)).toEqual(['編集者: 追加: 「本」（もとの文: 「鐘の」）'])
  })
  it('似た言い回しの別の文には付けず、メモにする', () => {
    const got = redline(`鐘が三つ${ins('ほど')}鳴り、栞は顔を伏せた。`, book())!
    expect(got.findings).toEqual([])
    expect(got.notes).toHaveLength(1)
  })
  it('HTML のタグを持ち込まず、アドレスのリンクは落とさない', () => {
    const b = [chapter('a.qmd', '![三つの鐘と庭の図](bell.svg)\n\n詳しくは <https://example.com/a> を見る。\n')]
    const got = redline(`<td><p>三つの鐘と<span class="insertion" data-author="A"><strong onclick="x()">古い</strong>&lt;b&gt;</span>庭の図</p></td>\n\n詳しくは <https://example.com/a> を${ins('<https://example.com/b> と')}見る。`, b)!
    expect(got.findings.map((x) => x.finding.suggestion)).toEqual(['つの鐘と古い\\<b\\>', expect.stringContaining('<https://example.com/b> と')])
  })
  it('元の原稿は変えない', () => {
    const b = book()
    const before = JSON.stringify(b.map((x) => x.doc.toJSON()))
    redline(`鐘が${del('三つ')}鳴った。`, b)
    expect(JSON.stringify(b.map((x) => x.doc.toJSON()))).toBe(before)
  })
  it('無作為な赤入れでも、反映すれば直したとおりになり、できない分はメモに残る', () => {
    let seed = 20261225
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
    const JA = '鐘 が 鳴る 庭 に 出た 栞 は 朝 の 光 を 見て 静かに 本 と 頁 も 雨 から 窓 へ 遠い 夜'.split(' ')
    const EN = 'the bell rang and she turned a quiet page while rain fell over old gardens near dawn'.split(' ')
    let [placed, noted] = [0, 0]
    for (let round = 0; round < 150; round++) {
      const en = round % 2 === 1
      const [bank, gap] = en ? [EN, ' '] : [JA, '']
      const word = () => bank[rnd(bank.length)]
      const paragraphs = Array.from({ length: 6 }, () => Array.from({ length: 12 + rnd(20) }, word))
      const b = [chapter('a.qmd', `${paragraphs.map((p) => p.join(gap)).join('\n\n')}\n`)]
      const wants: string[] = []
      let edits = 0
      const marked = paragraphs.map((p) => {
        const out: string[] = []
        const want: string[] = []
        let calm = 3
        for (const w of p) {
          const how = calm-- > 0 ? 9 : rnd(12)
          if (how > 2) (out.push(w), want.push(w))
          else {
            const add = `${word()}${en ? 'er' : '々'}`
            edits++
            calm = 3
            if (how === 0) out.push(del(w) + (en ? ' ' : '') + ins(add))
            else if (how === 1) out.push(del(w))
            else out.push(ins(add), w)
            if (how !== 1) want.push(add)
            if (how === 2) want.push(w)
          }
        }
        wants.push(want.join(gap))
        return out.join(gap)
      })
      if (!edits) continue
      const got = redline(marked.join('\n\n'), b)!
      expect(got.findings.length + got.notes.length).toBe(edits)
      placed += got.findings.length
      noted += got.notes.length
      const texts = applied(b, got).map((x) => x.trim())
      if (!got.notes.length) expect(texts).toEqual(wants)
    }
    // ほとんどは、その場所に付く
    expect(placed / (placed + noted)).toBeGreaterThan(0.97)
  })
  it('長い本でも、待たせない', () => {
    let seed = 5
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
    const W = '鐘 が 鳴る 庭 に 出た 栞 は 朝 の 光 を 見て 静かに 本 と 頁 も 雨 から 窓 へ 遠い 夜 図書館 階段 声 影 地図 鍵'.split(' ')
    const paragraphs = Array.from({ length: 1500 }, () => Array.from({ length: 90 }, () => W[rnd(W.length)]).join(''))
    // 書き出すと文献の書き方が変わるので、どの段落も、まったく同じではない
    const b = Array.from({ length: 15 }, (_, i) => chapter(`c${i}.qmd`, paragraphs.slice(i * 100, i * 100 + 100).map((p) => `${p}[@k1]`).join('\n\n')))
    const text = paragraphs.map((p, i) => (i % 10 ? `${p}[1]` : `${p.slice(0, 60)}${ins('追加')}${p.slice(60)}[1]`)).join('\n\n')
    const start = performance.now()
    const got = redline(text, b)!
    // 手元では 0.2 秒ほど。索引で絞らないと 8 秒かかる
    expect(performance.now() - start).toBeLessThan(3000)
    expect(got.findings).toHaveLength(150)
  })
})
