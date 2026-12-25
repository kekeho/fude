import { describe, expect, it } from 'vitest'
import { targetName } from '../src/evidence/name'
import { parseBib, shortCite } from '../src/qmd/bib'
import type { Evidence } from '../src/sidecar/types'

describe('文献', () => {
  it('波括弧、引用符、裸の値を読む', () => {
    const [a, b, c] = parseBib(`@comment{x, title={no}}
@article{lamport1978, author = {Lamport, Leslie}, title = {Time, {Clocks}, and
  the Ordering}, year = 1978}
@inproceedings{two, title="A {"}quoted{"} title", author="Ann Lee and Bob Ray", year="2001"}
  @book{ongaro2014, author={Ongaro, Diego and Ousterhout, John and Third, P.}, date={2014-06-01}, booktitle={x}, title={Raft}}`)
    expect(a).toEqual({ key: 'lamport1978', author: 'Lamport, Leslie', year: '1978', title: 'Time, Clocks, and the Ordering' })
    expect(b.author).toBe('Ann Lee and Bob Ray')
    expect(c).toMatchObject({ key: 'ongaro2014', year: '2014', title: 'Raft' })
    expect([a, b, c].map(shortCite)).toEqual(['Lamport 1978', 'Lee・Ray 2001', 'Ongaro ほか 2014'])
  })
  it('著者がなければキーで出す', () => {
    expect(shortCite(parseBib('@misc{spec, title={S}, year={2020}}')[0])).toBe('spec 2020')
  })
  it('書きかけでも止まらない', () => {
    expect(parseBib('@article{half, title={never closed').map((x) => x.key)).toEqual(['half'])
    expect(parseBib('')).toEqual([])
  })
})

describe('根拠の資料と文献の対応', () => {
  const bib = parseBib(`@article{lamport1978, author={Lamport, Leslie}, year={1978}, title={Time}}
@book{x, author={Yagi, Shu}, year={2001}, title={B}, file={全文:/Users/a/Zotero/夜の本.pdf:application/pdf;Fig:files/12/fig 1.png:image/png}}`)
  const e = (source: string) => ({ source, target: { kind: 'area', page: 3, rect: [0, 0, 1, 1] } }) as unknown as Evidence
  it('ファイル名がキーと同じか、file に書いてあれば、文献の名前で示す', () => {
    expect(targetName(e('sources/Lamport_1978.pdf'), bib)).toBe('Lamport 1978　3ページ')
    expect(targetName(e('sources/夜の本.pdf'), bib)).toBe('Yagi 2001　3ページ')
    expect(targetName(e('sources/夜の本.pdf'.normalize('NFD')), bib)).toBe('Yagi 2001　3ページ')
    expect(targetName(e('sources/fig 1.png'), bib)).toBe('Yagi 2001')
  })
  it('似ているだけのファイルは、文献とみなさない', () => {
    expect(targetName(e('sources/lamport1978b.pdf'), bib)).toBe('lamport1978b.pdf　3ページ')
    expect(targetName(e('sources/memo.png'), [])).toBe('memo.png')
  })
})
