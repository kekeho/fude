import { describe, expect, it } from 'vitest'
import { bookParts } from '../src/book'
import { appendChapter, canArrange, chapterLabel, chapterPath, insertChapter, isListed, lastBeside, moveChapter, removeChapter, shiftChapter } from '../src/chapters'

const BOOK = `# 並びの注釈
project:
  type: book
book:
  title: 本
  chapters:
    - index.qmd
    # 同じ主題の1周目と2周目
    - part: "1周目：一望する"
      chapters:
        - a/intro.qmd
        - a/time.qmd   # 図が多い
    - part: 2周目
      chapters:
        - b/time.qmd
  appendices:
    - x/math.qmd
    - x/terms.qmd
bibliography: refs.bib
`
const FILES = ['index.qmd', 'a/intro.qmd', 'a/time.qmd', 'b/time.qmd', 'x/math.qmd', 'x/terms.qmd', 'a/new.qmd']
const order = (q: string) => bookParts(FILES, q).map((p) => `${p.title}: ${p.chapters.join(' ')}`)
const changed = (a: string, b: string) => {
  const [x, y] = [a.split('\n'), b.split('\n')]
  return { gone: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) }
}

describe('章の並び', () => {
  it('章を足すと、1行だけ増える', () => {
    const q = insertChapter(BOOK, 'a/new.qmd', 'a/intro.qmd', 'after')
    expect(order(q)[1]).toBe('1周目：一望する: a/intro.qmd a/new.qmd a/time.qmd')
    expect(changed(BOOK, q)).toEqual({ gone: [], added: ['        - a/new.qmd'] })
    expect(isListed(q, 'a/new.qmd')).toBe(true)
  })
  it('部をまたいで動かす。注釈も付いてくる', () => {
    const q = moveChapter(BOOK, 'a/time.qmd', 'b/time.qmd', 'before')
    expect(order(q).slice(1, 3)).toEqual(['1周目：一望する: a/intro.qmd', '2周目: a/time.qmd b/time.qmd'])
    expect(q).toContain('        - a/time.qmd   # 図が多い\n        - b/time.qmd\n')
    expect(q).toContain('    # 同じ主題の1周目と2周目\n')
    // 元に戻すと、1文字も違わない。
    expect(moveChapter(q, 'a/time.qmd', 'a/intro.qmd', 'after')).toBe(BOOK)
  })
  it('付録との間も動かせる', () => {
    const q = moveChapter(BOOK, 'x/terms.qmd', 'b/time.qmd', 'after')
    expect(order(q).slice(2)).toEqual(['2周目: b/time.qmd x/terms.qmd', '付録: x/math.qmd'])
  })
  it('1つずつ動かす。部の端では、隣の部へ移る', () => {
    const down = shiftChapter(BOOK, 'a/intro.qmd', 1)
    expect(order(down)[1]).toBe('1周目：一望する: a/time.qmd a/intro.qmd')
    const next = shiftChapter(down, 'a/intro.qmd', 1)
    expect(order(next).slice(1, 3)).toEqual(['1周目：一望する: a/time.qmd', '2周目: a/intro.qmd b/time.qmd'])
    expect(shiftChapter(next, 'a/intro.qmd', -1)).toBe(down)
    expect(shiftChapter(BOOK, 'a/intro.qmd', -1)).toBe(BOOK)
    expect(shiftChapter(BOOK, 'x/terms.qmd', 1)).toBe(BOOK)
  })
  it('目次にない章を足す場所', () => {
    expect([lastBeside(BOOK, 'a/new.qmd'), lastBeside(BOOK, 'z/new.qmd')]).toEqual(['a/time.qmd', 'x/terms.qmd'])
  })
  it('目次から外す', () => {
    const q = removeChapter(BOOK, 'a/time.qmd')
    expect(order(q)[1]).toBe('1周目：一望する: a/intro.qmd')
    expect(changed(BOOK, q).added).toEqual([])
  })
  it('部が空になる動きと、最初のページは断る', () => {
    expect(() => removeChapter(BOOK, 'b/time.qmd')).toThrow()
    expect(() => moveChapter(BOOK, 'index.qmd', 'a/time.qmd', 'after')).toThrow()
    expect(() => insertChapter(BOOK, 'a/new.qmd', 'index.qmd', 'before')).toThrow()
    expect(() => insertChapter(BOOK, 'a/time.qmd', 'a/intro.qmd', 'after')).toThrow()
  })
  it('最後の行に改行がなくても、CRLF でも書ける', () => {
    const q = 'book:\n  chapters:\n    - index.qmd\n    - a/time.qmd'
    expect(insertChapter(q, 'a/new.qmd', 'a/time.qmd', 'after')).toBe(`${q}\n    - a/new.qmd`)
    expect(moveChapter(`${q}\n    - b/time.qmd`, 'b/time.qmd', 'index.qmd', 'after')).toBe('book:\n  chapters:\n    - index.qmd\n    - b/time.qmd\n    - a/time.qmd\n')
    const win = q.replaceAll('\n', '\r\n') + '\r\n'
    expect(insertChapter(win, 'a/new.qmd', 'a/time.qmd', 'after')).toBe(`${win}    - a/new.qmd\r\n`)
  })
  it('1行に並べた書き方や、本でない設定には触らない', () => {
    expect(canArrange('book:\n  chapters: [index.qmd, a.qmd]\n')).toBe(false)
    expect([null, '', 'project:\n  type: website\n', 'a: [', 'book: x\n'].map(canArrange)).toEqual([false, false, false, false, false])
  })
  it('新しい章の場所とラベルは、隣の章に合わせる', () => {
    expect(chapterPath('chapters/cycle1/time.qmd', 'clock')).toBe('chapters/cycle1/clock.qmd')
    expect(chapterPath('index.qmd', 'clock.qmd')).toBe('chapters/clock.qmd')
    expect(chapterLabel('clock', 'sec-c1-time', 'time')).toBe('sec-c1-clock')
    expect(chapterLabel('clock', 'sec-intro', 'time')).toBe('sec-clock')
    expect(chapterLabel('clock', null, 'time')).toBe('sec-clock')
  })
})

describe('本の終わりに足す', () => {
  const yml = 'book:\n  chapters:\n    - index.qmd\n    - part: 部\n      chapters:\n        - a.qmd # 注\nformat: html\n'
  it('部の中には入れず、付録があればその後ろに置く', () => {
    expect(appendChapter(yml, 'z.qmd')).toBe(yml.replace('# 注\n', '# 注\n    - z.qmd\n'))
    const more = yml.replace('format', '  appendices:\n    - b.qmd\nformat')
    expect(appendChapter(more, 'z.qmd')).toBe(more.replace('- b.qmd\n', '- b.qmd\n    - z.qmd\n'))
    expect(() => appendChapter(yml, 'a.qmd')).toThrow()
    expect(() => appendChapter('book:\n  chapters: [a.qmd]\n', 'z.qmd')).toThrow()
  })
})
