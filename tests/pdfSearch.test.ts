import { describe, expect, it } from 'vitest'
import { doiIn, entryFor, fold, printedPage, searchPages } from '../src/evidence/search'
import { readEntries } from '../src/qmd/bibfile'

const ENTRIES = readEntries('@article{lamport1978time, author={Lamport, Leslie}, title={Time, Clocks, and the Ordering of Events}, pages={558--565}, year={1978}}\n@article{mills1991internet, author={Mills, David L.}, title={Internet Time}, year={1991}}\n@book{lamport1978b, author={Lamport, Leslie}, title={Short}, year={1978}}')

describe('PDF の中を探す', () => {
  const raw = ['Distributed con\nsensus is hard. ＣＯＮＳＥＮＳＵＳ!', '合 意と複\n製．合意．']
  const pages = raw.map(fold)
  it('折り返しや全角の違いがあっても見つける。位置は、もとの文字で返す', () => {
    const hits = searchPages(pages, raw, 'Consensus')
    expect(hits.map((h) => [h.page, raw[h.page - 1].slice(h.from, h.to)])).toEqual([[1, 'con\nsensus'], [1, 'ＣＯＮＳＥＮＳＵＳ']])
    expect(searchPages(pages, raw, '合意').map((h) => [h.page, h.match])).toEqual([[2, '合 意'], [2, '合意']])
    expect(searchPages(pages, raw, '複製')[0]).toMatchObject({ before: '合 意と', after: '．合意．' })
    expect(searchPages(pages, raw, '  ')).toEqual([])
  })
})

describe('PDF と文献の対応', () => {
  it('ファイル名か、最初のページの題で決める', () => {
    expect(entryFor('sources/Lamport1978time.pdf', '', ENTRIES)?.key).toBe('lamport1978time')
    expect(entryFor('sources/p558.pdf', 'Operating Systems\nTime, Clocks, and the\nOrdering of Events in a Distributed System', ENTRIES)?.key).toBe('lamport1978time')
    expect(entryFor('sources/mills-1991.pdf', 'x', ENTRIES)?.key).toBe('mills1991internet')
    // 同じ著者と年のものが2つあれば、決めない
    expect(entryFor('sources/lamport-1978.pdf', 'x', ENTRIES)).toBeNull()
  })
  it('刷ってあるページの番号は、枚数が合うときだけ出す', () => {
    const [e, , b] = ENTRIES
    expect([printedPage(e, 1, 8), printedPage(e, 3, 9), printedPage(e, 1, 9), printedPage(e, 1, 12), printedPage(b, 1, 8)]).toEqual([558, 559, null, null, null])
  })
  it('DOI を見つける', () => {
    expect(doiIn('https://doi.org/10.1145/359545.359563. Copyright')).toBe('10.1145/359545.359563')
    expect(doiIn('なし')).toBeNull()
  })
})
