import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { listedChapters as chapterFiles } from '../src/chapters'
import { trimSize, wire } from '../src/cover/wiring'
import { folderName, newBook, papersOf, type Plan } from '../src/newbook'

const plan = (more: Partial<Plan> = {}): Plan => ({ title: '夜の図書館', author: '山田 花子', kind: 'story', lang: 'ja', vertical: true, paper: 'bunko', ...more })

describe('新しい本', () => {
  it('どの組み合わせでも、章のそろった、読める設定になる', () => {
    for (const lang of ['ja', 'en'] as const)
      for (const kind of ['story', 'practical'] as const)
        for (const vertical of [true, false])
          for (const paper of papersOf(lang)) {
            const files = newBook(plan({ lang, kind, vertical, paper: paper.id }))
            const y = parse(files['_quarto.yml'])
            expect(y.book.title).toBe('夜の図書館')
            for (const f of chapterFiles(files['_quarto.yml'])) expect(files[f], f).toMatch(/^# .+\n$/)
            for (const f of [...(y.filters ?? []).filter((x: string) => x !== 'quarto'), ...(y.bibliography ? [y.bibliography] : []), ...(y.format.epub.css ? [y.format.epub.css] : [])]) expect(files, f).toHaveProperty([f])
            expect(files['_quarto.yml'].includes('tate')).toBe(lang === 'ja' && kind === 'story' && vertical)
            // ルビや表紙の設定を、あとから足せる
            expect(trimSize(files['_quarto.yml'])).toEqual({ width: paper.width, height: paper.height })
            expect(parse(wire(files['_quarto.yml']))['metadata-files']).toHaveLength(1)
          }
  })
  it('書名に記号や引用符があっても、設定が壊れない', () => {
    const title = 'C: "入門" #1 {draft} [@x]'
    expect(parse(newBook(plan({ title }))['_quarto.yml']).book.title).toBe(title)
  })
  it('論文ひな形は単一原稿と文献・設定一式を生成する', () => {
    for (const lang of ['ja', 'en'] as const) {
      const files = newBook(plan({ lang, kind: 'paper', vertical: false, paper: '' }))
      const y = parse(files['_quarto.yml'])
      expect(y.book).toBeUndefined()
      expect(y['number-sections']).toBe(true)
      expect(y.bibliography).toBe('bib/references.bib')
      expect(files['bib/references.bib']).toBe('')
      expect(files['paper.qmd']).toContain('title: 夜の図書館')
      expect(files['paper.qmd']).toContain('name: 山田 花子')
      expect(files['paper.qmd']).toContain(lang === 'ja' ? '# はじめに {#sec-intro}' : '# Introduction {#sec-intro}')
    }
  })
  it('フォルダの名前にできない文字を除く', () => {
    expect(folderName('  ../夜の/図書館: 1  ')).toBe('夜の 図書館 1')
    expect(folderName('///')).toBe('')
    expect(folderName('あ'.repeat(99))).toHaveLength(60)
  })
})
