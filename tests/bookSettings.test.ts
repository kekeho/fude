import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { editBook, readBook, Uneditable } from '../src/bookSettings'
import { newBook, papersOf } from '../src/newbook'

const made = (lang: 'ja' | 'en', kind: 'story' | 'practical', vertical = true) => newBook({ title: '題', author: '', kind, lang, vertical, paper: '' })['_quarto.yml']

describe('本の設定を変える', () => {
  it('ひな形の本では、どの項目も変えられ、元の値に戻せる', () => {
    for (const lang of ['ja', 'en'] as const)
      for (const kind of ['story', 'practical'] as const)
        for (const paper of papersOf(lang)) {
          const before = made(lang, kind)
          const now = readBook(before)
          const change = { title: '新: "題" #1', subtitle: '副題', author: '著者', numbered: !now.numbered, csl: '_styles/numeric.csl', paper: { width: paper.width, height: paper.height }, vertical: now.vertical === null ? null : !now.vertical }
          const after = editBook(before, change)
          expect(readBook(after)).toEqual({ ...change, locked: [] })
          const back = editBook(after, now)
          expect(parse(back)).toEqual({ ...parse(before), book: { ...parse(before).book, subtitle: '', author: '' }, ...(now.vertical === false && { format: { ...parse(before).format, epub: parse(back).format.epub } }) })
        }
  })
  it('注釈と、ほかの行の書き方を残す', () => {
    const text = '# 本の設定\nbook:\n  title: 古い題 # 仮題\n  chapters: [a.qmd,   b.qmd]\n\nformat:\n  html: default\n'
    expect(editBook(text, { title: '新しい題', author: '著者' })).toBe('# 本の設定\nbook:\n  title: 新しい題 # 仮題\n  author: 著者\n  chapters: [a.qmd,   b.qmd]\n\nformat:\n  html: default\n')
    expect(editBook(text, { numbered: false })).toBe(`${text}number-sections: false\n`)
    expect(editBook(text, {})).toBe(text)
  })
  it('書名のない本にも足せる', () => {
    expect(editBook('book:\n  chapters:\n    - a.qmd\n', { title: '題' })).toBe('book:\n  title: 題\n  chapters:\n    - a.qmd\n')
    expect(editBook('book:\n  title:\n  chapters:\n    - a.qmd\n', { title: '題' })).toBe('book:\n  title: 題\n  chapters:\n    - a.qmd\n')
  })
  it('書き方が分からないものは、変えずに断る', () => {
    const many = 'book:\n  title: 題\n  author:\n    - name: 甲\n    - name: 乙\n'
    expect(readBook(many).locked).toEqual(['author'])
    expect(() => editBook(many, { author: '丙' })).toThrow(Uneditable)
    expect(editBook(many, { title: '新' })).toContain('- name: 乙')
    expect(() => editBook('book: [', { title: '新' })).toThrow()
    expect(() => editBook('book:\n  title: |\n    長い\n    題\n', { title: '新' })).toThrow(Uneditable)
    // 判型の書き方が分からない本では、判型を変えない
    expect(readBook('book:\n  title: 題\n').paper).toBeNull()
  })
  it('見本の本でも変えられる', () => {
    const text = readFileSync('sample/_quarto.yml', 'utf8')
    expect(editBook(editBook(text, { title: '別の題' }), { title: readBook(text).title })).toBe(text)
  })
})
