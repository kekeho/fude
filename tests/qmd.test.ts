import { describe, expect, test } from 'vitest'
import { EditorState } from '@tiptap/pm/state'
import type { Node } from '@tiptap/pm/model'
import type { Json } from '../src/qmd/parse'
import { emptySource, faithful, FORMS, inlineToQmd, serialize } from '../src/qmd/serialize'
import { open, pandoc, rewrite, sample } from './helpers'

const files = ['index.qmd', 'chapters/time.qmd', 'chapters/consensus.qmd']

describe('開いて保存しただけなら1バイトも変わらない', () => {
  test.each(files)('%s', (name) => {
    const text = sample(name)
    const { doc, source, lossless } = open(text)
    expect(serialize(doc, source)).toBe(text)
    expect(lossless).toBe(true)
    expect(faithful(doc, text)).toBe(true)
  })

  test.each([
    ['空のファイル', ''],
    ['改行だけ', '\n\n'],
    ['末尾に改行がない', '本文'],
    ['空行が多い', '\n\n一。\n\n\n\n二。\n\n\n'],
    ['CRLF', '# 見出し\r\n\r\n本文\r\n続き\r\n'],
    ['文書情報だけ', '---\ntitle: a\n---\n'],
    ['行末の空白', '一  \n二   \n\n\t\n三\n'],
    ['入れ子の囲み', ':::: {.a}\n\n::: {.b}\n中\n:::\n\n後\n::::\n'],
    ['閉じていない囲み', '::: {.a}\n中\n'],
    ['空の囲み', '::: {.a}\n:::\n\n後\n'],
    ['表とキャプション', '| a | b |\n|---|---|\n| 1 | 2 |\n\n: 表 {#tbl-a}\n'],
    ['脚注の定義', '本文[^1]。\n\n[^1]: 脚注の中身。\n\n    続き。\n'],
    ['リンクの定義', '[a][b]\n\n[b]: https://example.com\n'],
    ['HTML', '<!-- 注 -->\n\n<div>\n\n中\n\n</div>\n'],
    ['字下げのコード', '前\n\n    code\n    code\n\n後\n'],
    ['段落の中の別行立て数式', '式は\n$$\nx\n$$ {#eq-a}\nである。\n'],
    ['生の TeX', '\\begin{align}\na &= b\n\\end{align}\n'],
    ['区切り線と文書情報もどき', '本文\n\n---\n\n本文\n'],
    ['定義リスト', '語\n:   説明\n'],
    ['引用と箇条書き', '> 引用\n> 続き\n>\n> - a\n> - b\n\n1) x\n2) y\n'],
  ])('%s', (_, text) => {
    const { doc, source, lossless } = open(text)
    expect(serialize(doc, source)).toBe(text)
    expect(lossless).toBe(true)
  })
})

describe('全部を書き出し直しても、pandoc の読みは変わらない', () => {
  test.each(files)('%s', (name) => {
    const text = sample(name)
    expect(pandoc(rewrite(text))).toEqual(pandoc(text))
  })

  test.each([
    ['仮名に挟まれた太字', '語の**強調。**です。「**括弧**」も，**2つ**続く．'],
    ['斜体と太字', '*a* **b** ***c*** と*斜*体'],
    ['下線を含む語', 'snake_case と x_i_j'],
    ['ドル記号', '値は$5と$6で，$x$ドルは\\$5．'],
    ['引用', '定理は[@thm-a]より．[@a; @b, p. 3]と，@c と，[-@d]．'],
    ['引用にならない @', 'mail@example.com と 仮名@thm-a'],
    ['コード', '`a` と `` a`b `` と**`c`**'],
    ['リンク', '[文**字**](https://example.com/a_(b)) と [題](x.html "題名")'],
    ['添字', 'H~2~O と x^2^'],
    ['脚注', '文^[脚注の*中身*]と'],
    ['属性つき', '[語]{.smallcaps} と `x`{.r}'],
    ['生の TeX', '前。\\index{よみ@語}後'],
    ['逃がした記号', '\\*星\\* と \\_下線\\_ と 1\\. と \\@a'],
    ['行頭の記号', '\\# 見出しではない\n\n\\- 箇条書きではない\n\n1\\. 番号ではない'],
    ['全角の字下げ', '　一段落目．\n\n　二段落目．'],
    ['画像だけの段落', '![説明 $x$ と **太字**](a.svg){#fig-a width=50%}'],
    ['段落の中の画像', '前 ![x](a.svg) 後'],
    ['間を空けた箇条書き', '- a\n\n- b\n\n  続き\n\n    - c'],
    ['番号つき', '3. a\n4. b\n   1. c\n'],
    ['強制改行', '一\\\n二'],
    ['英語の段落', 'One sentence. Two sentences.\nThree e.g. four.'],
    ['コードの中のフェンス', '````\n```\nx\n```\n````'],
    ['見出しの属性', '# a {#sec-a .unnumbered}\n\n## b {-}\n\n### c $x$'],
    ['取り消し線', '~~消す~~と残す'],
    ['ショートコード', '前{{< video a.mp4 >}}後'],
    ['句点で終わる太字のあと', '**重要．**次の文．\n二文目．'],
  ])('%s', (_, text) => {
    expect(pandoc(rewrite(text))).toEqual(pandoc(text))
  })
})

describe('編集', () => {
  const edit = (text: string, find: string, replacement: string) => {
    const { doc, source } = open(text)
    let at = -1
    doc.descendants((n, pos) => {
      if (at < 0 && n.isText && n.text!.includes(find)) at = pos + n.text!.indexOf(find)
    })
    expect(at).toBeGreaterThan(-1)
    const state = EditorState.create({ doc })
    const next = state.tr.insertText(replacement, at, at + find.length).doc
    const out = serialize(next, source)
    expect(faithful(next, out)).toBe(true)
    return out
  }

  test('直した段落の行だけが変わる', () => {
    const text = sample('chapters/time.qmd')
    const out = edit(text, '少しずつ離れていく', 'しだいに離れていく')
    expect(out).toBe(text.replace('少しずつ離れていく', 'しだいに離れていく'))
  })

  test('囲みの中を直しても、同じ囲みのほかの行は変わらない', () => {
    const text = sample('chapters/time.qmd')
    expect(edit(text, '必ず増える', 'かならず増える')).toBe(text.replace('必ず増える', 'かならず増える'))
    expect(edit(text, 'あるメッセージ', 'あるひとつのメッセージ')).toBe(text.replace('あるメッセージ', 'あるひとつのメッセージ'))
  })

  test('文末の索引の指定と脚注は前の文に付け、次の文とは行を分ける', () => {
    const index = '一文目．\\index{いち@一}\n二文目．\n'
    expect(edit(index, '二文目．', '二文目．三文目．')).toBe('一文目．\\index{いち@一}\n二文目．\n三文目．\n')
    const note = '一文目．[^a]\n二文目．\n\n[^a]: 注．\n'
    expect(edit(note, '二文目．', '二文目．三文目．')).toBe('一文目．[^a]\n二文目．\n三文目．\n\n[^a]: 注．\n')
    // 文の頭の数式や読みは、次の文のもの
    expect(edit('一文目．\n$x$は二文目．\n', '二文目．', '二文目．三文目．')).toBe('一文目．\n$x$は二文目．\n三文目．\n')
  })
  test('一文一行の段落に足した文も、行を分ける', () => {
    const out = edit('一文目．\n二文目．\n', '二文目．', '二文目．三文目．')
    expect(out).toBe('一文目．\n二文目．\n三文目．\n')
  })

  test('一行の段落は一行のまま', () => {
    const out = edit('一文目．二文目．\n', '二文目．', '二文目．三文目．')
    expect(out).toBe('一文目．二文目．三文目．\n')
  })

  test('打ち込んだ記号は、書式に化けないように逃がす', () => {
    expect(edit('あ\n', 'あ', '*重要* と $x$')).toBe('\\*重要\\* と \\$x\\$\n')
    expect(edit('あ\n', 'あ', '# 見出し')).toBe('\\# 見出し\n')
    expect(edit('あ\n', 'あ', 'snake_case は 5 * 3')).toBe('snake_case は 5 * 3\n')
  })

  test('角括弧のない参照の直後に仮名を足したら、効く形に直す', () => {
    const { doc, source } = open('，@thm-a より\n')
    const state = EditorState.create({ doc })
    // 「，」参照「 より」の空白を消す
    const next = state.tr.delete(3, 4).doc
    expect(serialize(next, source)).toBe('，[@thm-a]より\n')
  })

  test.each([
    ['', '本文\n'],
    ['---\ntitle: a\n---\n', '---\ntitle: a\n---\n\n本文\n'],
  ])('本文のないファイルに書き始める %#', (text, want) => {
    const { doc, source } = open(text)
    const state = EditorState.create({ doc })
    expect(serialize(state.tr.insertText('本文', doc.content.size - 1).doc, source)).toBe(want)
  })

  test('段落の削除と挿入で、ほかの空行は動かない', () => {
    const text = '一\n\n\n二\n\n三\n'
    const { doc, source } = open(text)
    const state = EditorState.create({ doc })
    expect(serialize(state.tr.delete(3, 6).doc, source)).toBe('一\n\n三\n')
  })

  test('空の段落は書き出さない', () => {
    const { doc, source } = open('一\n\n二\n\n- 甲\n- 乙\n')
    const p = doc.type.schema.nodes.paragraph
    const { tr } = EditorState.create({ doc })
    const next = tr.insert(3, [p.create(), p.create()]).insert(tr.doc.content.size, p.create()).doc
    const out = serialize(next, source)
    expect(out).toBe('一\n\n二\n\n- 甲\n- 乙\n')
    expect(faithful(next, out)).toBe(true)
  })

  test('空の項目と、空の囲みは残る', () => {
    const { doc, source } = open('- 甲\n- 乙\n\n::: {#thm-a}\n中\n:::\n')
    const { tr } = EditorState.create({ doc })
    doc.descendants((n, pos) => {
      if (n.isText && /[乙中]/.test(n.text!)) tr.delete(tr.mapping.map(pos), tr.mapping.map(pos + 1))
    })
    const out = serialize(tr.doc, source)
    expect(open(out).doc.toString()).toBe(tr.doc.toString())
    expect(faithful(tr.doc, out)).toBe(true)
    expect(open(out).doc.childCount).toBe(2)
  })
})

describe('でたらめに編集しても、書き出しは編集中の文書と同じ意味になる', () => {
  const PIECES = ['文．', 'word', ' ', '*', '**', '_', '`', '$', '$x$', '[', ']', '(a)', '@thm-a', '#', '# ', '- ', '1. ', '\\', '<b>', '|', ':', '::: ', '~', '^', '「語」', 'a b', '．', '!', '&amp;', 'http://a.b', '\'', '…']
  /** 形が変わるいちばん小さいブロックを取り出す。 */
  const worst = (doc: Node, step: number) => {
    let hit: Node = doc
    doc.forEach((n) => {
      const alone = doc.type.create(null, [n])
      if (!faithful(alone, serialize(alone, emptySource()))) hit = n
    })
    const qmd = serialize(hit === doc ? doc : doc.type.create(null, [hit]), emptySource())
    return { step, node: hit === doc ? '（ブロックの組み合わせ）' : hit.toString().slice(0, 400), qmd: qmd.slice(0, 300), again: open(qmd).doc.toString().slice(0, 400) }
  }
  const run = (seed: number, text: string) => {
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const { doc, source } = open(text)
    let state = EditorState.create({ doc })
    for (let step = 0; step < 12; step++) {
      const spots: number[] = []
      state.doc.descendants((n, pos) => {
        if (n.isTextblock && n.type.name !== 'codeBlock') for (let i = 0; i <= n.content.size; i++) spots.push(pos + 1 + i)
        return !n.isTextblock
      })
      const at = spots[random(spots.length)]
      const $at = state.doc.resolve(at)
      const { tr } = state
      const kind = random(10)
      if (kind < 5) tr.insertText(PIECES[random(PIECES.length)], at)
      else if (kind < 7) tr.delete(at, Math.min($at.end(), at + 1 + random(12)))
      else if (kind < 9) {
        const to = Math.min($at.end(), at + 1 + random(6))
        if (to > at) tr.addMark(at, to, state.schema.marks[['bold', 'italic', 'strike', 'code'][random(4)]].create())
      } else if ($at.parent.type.name === 'paragraph') tr.split(at)
      state = state.apply(tr)
      const out = serialize(state.doc, source)
      if (!faithful(state.doc, out)) return worst(state.doc, step)
    }
    last.push(state.doc)
    return null
  }
  const last: Node[] = []
  test.each(['chapters/time.qmd', 'chapters/consensus.qmd'])('%s', (name) => {
    const text = sample(name)
    const failed = []
    for (let seed = 1; seed <= 200; seed++) {
      const r = run(seed * 7919, text)
      if (r) failed.push({ seed, ...r })
    }
    expect(failed.length, JSON.stringify(failed.slice(0, 8), null, 1)).toBe(0)
  })
  test('素直な書き方と用心深い書き方を、pandoc が同じに読む', () => {
    const pairs = new Map<string, string>()
    for (const doc of last)
      doc.descendants((n) => {
        if (n.type.name !== 'paragraph' || !n.content.size) return
        const content = (n.toJSON() as Json).content!
        pairs.set(inlineToQmd(content), inlineToQmd(content, false, undefined, FORMS.slice(-1)))
      })
    const sep = '\n\n---\n\n'
    const read = (list: string[]) => pandoc(list.join(sep)) as unknown[]
    const plain = read([...pairs.keys()])
    const careful = read([...pairs.values()])
    const key = (block: any) => (block?.c ?? []).filter((x: any) => x.c?.[1] !== '<!-- -->').map((x: any) => JSON.stringify(x))
    const wrong = plain.flatMap((p, i) => {
      const [a, b] = [key(p), key(careful[i])]
      const at = a.findIndex((x: string, k: number) => x !== b[k])
      return at < 0 && a.length === b.length ? [] : [{ plain: a.slice(Math.max(0, at), at + 3), careful: b.slice(Math.max(0, at), at + 3) }]
    })
    expect(pairs.size).toBeGreaterThan(300)
    expect(wrong.length, JSON.stringify(wrong.slice(0, 12), null, 1).slice(0, 5000)).toBe(0)
  })
})
