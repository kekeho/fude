import { describe, expect, it } from 'vitest'
import { schema } from '../src/editor/schema'
import { parse } from '../src/qmd/parse'
import { toQmd } from '../src/qmd/serialize'
import { bidsOf, moved, sliceAt } from '../src/transplant'

const TEXT = '# 章\n\n前書き。\n\n## 甲\n\n甲の文。\n\n### 甲の中\n\n![図](../figures/a.svg){#fig-a}\n\n## 乙\n\n乙の文 ![小](../figures/b.png)。\n'
const doc = () => {
  let n = 0
  const id = (j: any): any => ({ ...j, attrs: { ...j.attrs, bid: `b${n++}` }, content: j.content?.map((c: any) => (c.type === 'text' ? c : id(c))) })
  return schema.nodeFromJSON({ type: 'doc', content: parse(TEXT).doc.content!.map(id) })
}
const heading = (d: ReturnType<typeof doc>, text: string) => d.children.find((n) => n.textContent === text)!.attrs.bid as string
const cut = (d: ReturnType<typeof doc>, text: string, rest = false) => {
  const at = sliceAt(d, heading(d, text), rest)!
  return d.slice(at.from, at.to).content
}
const show = (f: ReturnType<typeof moved>) => toQmd(schema.node('doc', null, f)).trim()

describe('節を章の外へ移す', () => {
  it('見出しの下のまとまりを切り出す。章の頭からは切り出せない', () => {
    const d = doc()
    expect(show(cut(d, '甲'))).toMatch(/^## 甲\n[\s\S]*### 甲の中[\s\S]*fig-a\}$/)
    expect(show(cut(d, '甲', true))).toContain('## 乙')
    expect(sliceAt(d, heading(d, '章'))).toBeNull()
    expect(sliceAt(d, 'ない')).toBeNull()
  })
  it('新しい章にすると、その節の中だけ見出しが上がる', () => {
    const got = show(moved(cut(doc(), '甲', true), 'chapters/a.qmd', 'chapters/b.qmd', true))
    expect(got.match(/^#+ .+$/gm)).toEqual(['# 甲', '## 甲の中', '## 乙'])
    // 深い見出しから分けても、章の題は1つだけ
    expect(show(moved(cut(doc(), '甲の中', true), 'chapters/a.qmd', 'chapters/b.qmd', true)).match(/^#+ .+$/gm)).toEqual(['# 甲の中', '## 乙'])
  })
  it('違うフォルダの章へ移すと、画像の場所を直す', () => {
    const got = show(moved(cut(doc(), '甲', true), 'chapters/a.qmd', 'index.qmd'))
    expect(got).toContain('![図](figures/a.svg){#fig-a}')
    expect(got).toContain('![小](figures/b.png)')
  })
  it('段落IDは変わらない', () => {
    const c = cut(doc(), '甲')
    expect(bidsOf(moved(c, 'chapters/a.qmd', 'index.qmd', true))).toEqual(bidsOf(c))
    expect(bidsOf(c).size).toBeGreaterThan(3)
  })
})
