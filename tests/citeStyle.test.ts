import { afterEach, describe, expect, it } from 'vitest'
import { editBook, readBook } from '../src/bookSettings'
import { citeText, refs } from '../src/editor/render'
import { schema } from '../src/editor/schema'
import { newBook } from '../src/newbook'
import { citeNumbersOf, detectCiteStyle, formatNumericList, NUMERIC_CSL, NUMERIC_CSL_PATH, SUPERSCRIPT_CSL, SUPERSCRIPT_CSL_PATH } from '../src/qmd/citeStyle'
import { openQmd } from '../src/qmd/open'

afterEach(() => {
  refs.update({ labels: new Map(), bib: [], citeStyle: 'author-year', citeNumbers: new Map() })
})

describe('引用形式と番号式表示 (#51)', () => {
  it('CSL の内容とパスから引用形式を判定する', () => {
    expect(detectCiteStyle(NUMERIC_CSL, NUMERIC_CSL_PATH)).toBe('numeric')
    expect(detectCiteStyle(SUPERSCRIPT_CSL, SUPERSCRIPT_CSL_PATH)).toBe('superscript')
    expect(detectCiteStyle('<style><info><category citation-format="author-date"/></info></style>', 'apa.csl')).toBe('author-year')
    expect(detectCiteStyle(null, 'styles/ieee.csl')).toBe('numeric')
    expect(detectCiteStyle(null, 'styles/nature.csl')).toBe('superscript')
    expect(detectCiteStyle(null, null)).toBe('author-year')
  })

  it('連続した番号を範囲表記にまとめる', () => {
    expect(formatNumericList([1])).toBe('1')
    expect(formatNumericList([1, 2])).toBe('1, 2')
    expect(formatNumericList([1, 2, 3])).toBe('1–3')
    expect(formatNumericList([5, 1, 3, 2, 7, 8, 9])).toBe('1–3, 5, 7–9')
  })

  it('原稿の初出順に文献番号を振り、相互参照は含めない', () => {
    const d1 = openQmd(schema, 'See [@b; @fig-x] and [@a].\n').doc
    const d2 = openQmd(schema, 'Again [@a; @c].\n').doc
    const nums = citeNumbersOf([d1, d2])
    expect([...nums.entries()]).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
    ])
    // 既知の文献キーを渡すと、タイプミス等の未登録キーで番号がずれない
    const filtered = citeNumbersOf([d1, d2], new Set(['a', 'c']))
    expect([...filtered.entries()]).toEqual([
      ['a', 1],
      ['c', 2],
    ])
  })

  it('編集画面の引用表示が著者年・番号式・右肩番号に切り替わる', () => {
    const bib = [
      { key: 'lamport', author: 'Leslie Lamport', year: '1978', title: 'Time' },
      { key: 'flp', author: 'Michael Fischer and Nancy Lynch and Michael Paterson', year: '1985', title: 'FLP' },
      { key: 'raft', author: 'Diego Ongaro and John Ousterhout', year: '2014', title: 'Raft' },
    ]
    const nums = new Map([
      ['lamport', 1],
      ['flp', 2],
      ['raft', 3],
    ])

    refs.update({ labels: new Map(), bib, citeStyle: 'author-year', citeNumbers: nums })
    expect(citeText('[@lamport]')).toEqual({ text: '[Lamport 1978]', unknown: false, ref: false })

    refs.update({ labels: new Map(), bib, citeStyle: 'numeric', citeNumbers: nums })
    expect(citeText('[@lamport]')).toEqual({ text: '[1]', unknown: false, ref: false, sup: false })
    expect(citeText('[@lamport; @flp; @raft]')).toEqual({ text: '[1–3]', unknown: false, ref: false, sup: false })
    expect(citeText('[@lamport, p. 5]')).toEqual({ text: '[1, p. 5]', unknown: false, ref: false, sup: false })
    expect(citeText('@lamport')).toEqual({ text: 'Lamport [1]', unknown: false, ref: false, sup: false })
    expect(citeText('[@unknown]').unknown).toBe(true)
    // 相互参照は番号式にせず、文献との混在でも崩れない
    expect(citeText('[@fig-a]').ref).toBe(true)
    refs.update({
      labels: new Map([['fig-a', { label: 'fig-a', path: 'p.qmd', block: 'b1', kind: '図', title: '時空図' }]]),
      bib,
      citeStyle: 'numeric',
      citeNumbers: nums,
    })
    expect(citeText('[@fig-a; @lamport]')).toEqual({ text: '[図「時空図」, 1]', unknown: false, ref: false, sup: false })

    refs.update({ labels: new Map(), bib, citeStyle: 'superscript', citeNumbers: nums })
    expect(citeText('[@lamport; @flp; @raft]')).toEqual({ text: '1–3', unknown: false, ref: false, sup: true })
  })

  it('_quarto.yml の csl を追加・変更・削除しても他の設定が残る', () => {
    const base = newBook({ title: '本', author: '著者', kind: 'practical', lang: 'ja', vertical: false, paper: 'a5' })['_quarto.yml']
    expect(readBook(base).csl).toBe('')
    const withNum = editBook(base, { csl: NUMERIC_CSL_PATH })
    expect(readBook(withNum).csl).toBe(NUMERIC_CSL_PATH)
    const withCustom = editBook(withNum, { csl: 'styles/ieee.csl' })
    expect(readBook(withCustom).csl).toBe('styles/ieee.csl')
    const removed = editBook(withCustom, { csl: '' })
    expect(readBook(removed).csl).toBe('')

    // 論文プロジェクト（book: セクションなし）でも csl を安全に更新できる
    const paperYml = newBook({ title: '論文', author: '著者', kind: 'paper', lang: 'ja', vertical: false, paper: 'a4' })['_quarto.yml']
    const paperNum = editBook(paperYml, { csl: NUMERIC_CSL_PATH })
    expect(readBook(paperNum).csl).toBe(NUMERIC_CSL_PATH)
  })
})
