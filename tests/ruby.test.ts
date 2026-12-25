import { describe, expect, it } from 'vitest'
import { flatten } from '../src/editor/flatten'
import { findIn } from '../src/editor/find'
import { schema } from '../src/editor/schema'
import { lengthOf } from '../src/progress'
import { parse } from '../src/qmd/parse'
import { AOZORA, fromAozora, glossOf, ownGloss, readAozora, usesGloss, writeGloss } from '../src/qmd/ruby'
import { toQmd } from '../src/qmd/serialize'
import { writeFootnote } from '../src/ui/GlossField'

const doc = (qmd: string) => schema.nodeFromJSON(parse(qmd).doc)
const TEXT = '[吾輩]{ruby="わがはい"}は猫である。[名前]{.kenten}はまだ無い。\n'

describe('ルビと圏点', () => {
  it('原稿の書き方を読み、同じ形で書く', () => {
    expect(glossOf('[吾輩]{ruby="わがはい"}')).toEqual({ base: '吾輩', reading: 'わがはい' })
    expect(glossOf('[名前]{.kenten}')).toEqual({ base: '名前', reading: null })
    expect(toQmd(doc(TEXT)).trim()).toBe(TEXT.trim())
    for (const g of [{ base: 'a*b_[c]', reading: 'よみ' }, { base: '数&量', reading: '' }, { base: '点', reading: null }]) {
      expect(glossOf(writeGloss(g))).toEqual(g)
      const d = doc(`前${writeGloss(g)}後\n`)
      expect(d.firstChild!.child(1).type.name).toBe('rawInline')
    }
    // 読みに入れられない文字は落とす
    expect(writeGloss({ base: '字', reading: 'あ"}い' })).toBe('[字]{ruby="あい"}')
    // ほかの属性が付いたものや、中に書式のあるものは、ソースのまま
    expect(glossOf('[**太字**]{ruby="x"}')).toBeNull()
    expect(glossOf('[x]{.smallcaps}')).toBeNull()
  })
  it('前後の文字とつなげて探せ、字数にも入る', () => {
    const d = doc(TEXT)
    expect(findIn(d, '吾輩は猫')).toHaveLength(1)
    expect(findIn(d, '名前はまだ')).toHaveLength(1)
    // ルビの付いた言葉は、まとめて置き換えない
    expect(findIn(d, '吾輩')[0].plain).toBe(false)
    expect(lengthOf(d)).toBe('吾輩は猫である。名前はまだ無い。'.length)
    expect(flatten(d.firstChild!, 0).text).toBe(TEXT.trim())
  })
  it('投稿サイトや青空文庫の書き方から移す', () => {
    expect(fromAozora('｜異世界《アナザーワールド》で漢字《かんじ》と《《強調》》。')).toBe('[異世界]{ruby="アナザーワールド"}で[漢字]{ruby="かんじ"}と[強調]{.kenten}。')
    // 書名などの括弧は、そのまま
    expect(fromAozora('映画《羅生門》と論文《時間の理論》')).toBe('映画《羅生門》と論文《時間の理論》')
    expect(readAozora(AOZORA.exec('｜X《エックス》')!)).toEqual({ base: 'X', reading: 'エックス' })
  })
  it('コードの中は変えない', () => {
    const code = '`漢字《かんじ》`と打つ。\n\n```\n｜親《おや》\n```\n\n~~~\n漢《かん》\n~~~\n'
    expect(fromAozora(code)).toBe(code)
    expect(fromAozora(`${code}\n漢字《かんじ》と\`\`a\`漢《かん》\`\`と漢《かん》`)).toBe(`${code}\n[漢字]{ruby="かんじ"}と\`\`a\`漢《かん》\`\`と[漢]{ruby="かん"}`)
    expect(fromAozora('')).toBe('')
  })
  it('フィルターが要る原稿かを見分ける', () => {
    expect(usesGloss(TEXT)).toBe(true)
    expect(usesGloss('[a](b){.kenten2} と {.kenten}')).toBe(false)
  })
})

it('ルビ用のフィルターを、書名の Ruby と間違えない', () => {
  expect(ownGloss('book:\n  title: はじめての Ruby\nfilters:\n  - _filters/ja-pdf.lua\n')).toBe(false)
  expect(ownGloss('filters:\n  - tools/furigana.lua\n')).toBe(true)
  expect(ownGloss('format:\n  html:\n    filters: [ruby]\n')).toBe(true)
  expect(ownGloss('filters:\n  - path: my-ruby.lua\n    at: pre-ast\n')).toBe(true)
  expect(ownGloss('format: html\n')).toBe(false)
})

it('脚注の中の、数の合わない括弧は打ち消す', () => {
  expect(writeFootnote('[@key, p. 3] を参照')).toBe('^[[@key, p. 3] を参照]')
  expect(writeFootnote('半開き [1')).toBe('^[半開き \\[1]')
})
