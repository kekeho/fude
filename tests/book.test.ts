import { describe, expect, it } from 'vitest'
import { bookParts, sections, isNumbered } from '../src/book'
import type { DraftKind, Note } from '../src/sidecar/types'
import { open } from './helpers'

describe('部と章', () => {
  const files = ['index.qmd', 'a.qmd', 'b.qmd', 'c.qmd', 'm.qmd', 'z.qmd', 'door.qmd']
  it('部の題、扉、付録、部に入っていない章', () => {
    const quarto = `
book:
  chapters:
    - index.qmd
    - part: "1周目：眺める"
      chapters: [a.qmd, {file: b.qmd}]
    - part: door.qmd
      chapters: [c.qmd, なし.qmd, a.qmd]
    - z.qmd
  appendices: [m.qmd]
`
    expect(bookParts(files, quarto)).toEqual([
      { title: '', chapters: ['index.qmd'] },
      { title: '1周目：眺める', chapters: ['a.qmd', 'b.qmd'] },
      { title: '', chapters: ['door.qmd', 'c.qmd'] },
      { title: '', chapters: ['z.qmd'] },
      { title: '付録', chapters: ['m.qmd'] },
    ])
  })
  it('website の sidebar と、読めない設定', () => {
    expect(bookParts(files, 'website:\n  sidebar:\n    contents:\n      - section: 基礎\n        contents: [a.qmd, {href: b.qmd}]\n')).toEqual([{ title: '基礎', chapters: ['a.qmd', 'b.qmd'] }])
    expect(bookParts(files, null)).toEqual([])
    expect(bookParts(files, 'book: [')).toEqual([])
  })
})

describe('節の進み具合', () => {
  const { doc } = open('# 章 {#sec-a}\n\n## 書いた節\n\n本文．\n\n## 覚え書きだけ\n\n## 空の節\n\n::: {.tosecond to="sec-b"}\n案内．\n:::\n\n## 原稿にメモ\n\n::: memo\n甲\n:::\n')
  const ids = Array.from({ length: doc.childCount }, (_, i) => doc.child(i).attrs.bid as string)
  const note = (block: string, kind: DraftKind | undefined, body = 'x'): Note => ({ id: body, block, kind, quote: null, body, created: '' })
  const rows = sections(doc, [note(ids[0], 'plan', '設計'), note(ids[2], 'memo', '本文に付けた覚え書き'), note(ids[3], 'memo', '甲'), note(ids[3], 'todo', '乙'), note(ids[4], undefined, 'ふつうのメモ')])
  it('本文のある節、構想メモのみの節、空の節', () => {
    expect(rows.filter((r) => r.progress).map((r) => [r.text, r.progress, r.notes.map((n) => n.body)])).toEqual([
      ['章', 'planned', ['設計']],
      ['書いた節', 'written', ['本文に付けた覚え書き']],
      ['覚え書きだけ', 'planned', ['甲', '乙']],
      ['空の節', 'blank', []],
      ['原稿にメモ', 'blank', []],
    ])
  })
})

it('番号を付けない本を見分ける', () => {
  expect(isNumbered('number-sections: false\n')).toBe(false)
  expect(isNumbered('book:\n  title: x\n')).toBe(true)
  expect(isNumbered('a: [')).toBe(true)
  expect(isNumbered(null)).toBe(true)
})
