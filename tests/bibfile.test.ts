import { describe, expect, it } from 'vitest'
import { parseBib } from '../src/qmd/bib'
import { already, fieldOf, formatEntry, fromArxiv, fromCrossref, guardCaps, insertEntry, keyFor, mannerOf, plainTex, readAsk, readEntries, removeEntry, replaceEntry } from '../src/qmd/bibfile'
import { sample } from './helpers'

const BIB = sample('bib/references.bib')
const LAMPORT = { DOI: '10.1145/359545.359563', type: 'journal-article', title: ['Time, clocks, and the ordering of events in a distributed system'], subtitle: [], author: [{ given: 'Leslie', family: 'Lamport' }], 'container-title': ['Communications of the ACM'], volume: '21', issue: '7', page: '558-565', issued: { 'date-parts': [[1978, 7]] }, publisher: 'ACM' }
const FLP = { DOI: '10.1145/588059.588060', type: 'proceedings-article', title: ['Impossibility of distributed consensus with one faulty process'], author: [{ given: 'Michael J.', family: 'Fischer' }, { given: 'Nancy A.', family: 'Lynch' }], event: { acronym: "PODS '83" }, 'container-title': ["Proceedings of the 2nd ACM SIGACT-SIGMOD symposium on Principles of database systems  - PODS '83"], issued: { 'date-parts': [[1983]] } }

describe('文献ファイルを読む', () => {
  it('項目と中身を、書いてあるとおりに読む', () => {
    const text = '% 注\n@Article{a1,\n  title = "A {B} \\"o",\n  month = jan # "~1",\n  year = 1999\n}\n\n@comment{x, y}\n@string{acm = "ACM"}\n@book{b, title={T {N}ested}}'
    const [a, b] = readEntries(text)
    expect(a).toMatchObject({ type: 'article', key: 'a1', fields: [['title', 'A {B} \\"o'], ['month', 'jan~1'], ['year', '1999']] })
    expect(text.slice(b.start, b.end)).toBe('@book{b, title={T {N}ested}}')
    expect(readEntries(BIB).map((e) => e.key)).toEqual(parseBib(BIB).map((e) => e.key))
  })
  it('TeX の書き方を、読める文字にする', () => {
    expect(plainTex('Fern{\\\'a}ndez \\& {CAP}~1--2')).toBe('Fernández & CAP 1–2')
    expect(plainTex('G\\"{o}del')).toBe('Gödel')
  })
  it('壊れた項目で止まらない', () => {
    expect(readEntries('@article{a, title = {x')).toEqual([])
    expect(readEntries('@article{a, title = }')).toHaveLength(1)
  })
})

describe('本の流儀に合わせて足す', () => {
  const manner = mannerOf(BIB)
  it('キー、字下げ、揃え方を、いまあるものに合わせる', () => {
    expect(manner).toMatchObject({ pad: 13, indent: '  ', biblatex: true, key: 'word' })
    const e = fromCrossref(LAMPORT, manner.short)
    const key = keyFor(e, manner, new Set())
    expect(key).toBe('lamport1978time')
    expect(keyFor(e, manner, new Set([key]))).toBe('lamport1978timeb')
    expect(formatEntry({ ...e, key }, manner)).toBe(`@article{lamport1978time,
  author       = {Lamport, Leslie},
  title        = {Time, clocks, and the ordering of events in a distributed system},
  journaltitle = {Communications of the ACM},
  volume       = {21},
  number       = {7},
  pages        = {558--565},
  year         = {1978},
  doi          = {10.1145/359545.359563},
}`)
  })
  it('ほかの流儀のファイル', () => {
    const text = '@inproceedings{Paxos:1998,\n\tjournal={X},\n\tbooktitle={SOSP}\n}\n@inproceedings{Raft:2014,\n\tbooktitle={ATC}\n}\n'
    const m = mannerOf(text)
    expect(m).toMatchObject({ pad: 0, indent: '\t', biblatex: false, key: 'colon', short: true })
    const e = fromCrossref(FLP, m.short)
    expect(formatEntry({ ...e, key: keyFor(e, m, new Set()) }, m)).toContain('@inproceedings{Fischer:1983,\n\tauthor = {Fischer, Michael J. and Lynch, Nancy A.},')
    expect(fieldOf(e, 'booktitle')).toBe('PODS')
    expect(fieldOf(fromCrossref(FLP, false), 'booktitle')).toBe('Proceedings of the 2nd ACM SIGACT-SIGMOD symposium on Principles of database systems')
    expect(formatEntry({ ...fromCrossref(LAMPORT, true), key: 'x' }, m)).toContain('\tjournal = {Communications of the ACM}')
  })
  it('キーの順に並んでいれば、その順に入れる。後ろの別の並びや注は動かさない', () => {
    const text = '% 頭の注\n\n@a{b1,\n  x = {1},\n}\n\n@a{d1,\n  x = {1},\n}\n\n@a{e1,\n  x = {1},\n}\n\n@a{f1,\n  x = {1},\n}\n\n@a{g1,\n  x = {1},\n}\n\n@a{h1,\n  x = {1},\n}\n\n@a{i1,\n  x = {1},\n}\n\n% DOI のないもの\n@a{a9,\n  x = {1},\n}\n'
    const m = mannerOf(text)
    expect(m.sorted).toBe(true)
    const c = insertEntry(text, '@a{c1,\n  x = {2},\n}', m)
    expect(readEntries(c).map((e) => e.key)).toEqual(['b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1', 'i1', 'a9'])
    expect(c.replace('@a{c1,\n  x = {2},\n}\n\n', '')).toBe(text)
    const z = insertEntry(text, '@a{z1,\n  x = {2},\n}', m)
    expect(z).toContain('@a{z1,\n  x = {2},\n}\n\n% DOI のないもの')
  })
  it('空のファイル、直す、消す', () => {
    expect(insertEntry('', '@a{k,\n}', mannerOf(''))).toBe('@a{k,\n}\n')
    const next = insertEntry(BIB, '@misc{zz2020x,\n  title = {T},\n}', manner)
    expect(removeEntry(next, 'zz2020x')!.trimEnd()).toBe(BIB.trimEnd())
    expect(parseBib(replaceEntry(BIB, 'lamport1978time', '@misc{lamport1978time,\n  title = {T},\n}')!).find((e) => e.key === 'lamport1978time')!.title).toBe('T')
    expect(replaceEntry(BIB, 'none', '')).toBeNull()
  })
  it('題の中の略語を守る', () => {
    expect(guardCaps('Complete CALM: The {CAP} Theorem and eBPF in a World')).toBe('Complete {CALM}: The {CAP} Theorem and {eBPF} in a World')
  })
})

describe('打ち込まれたものを見分ける', () => {
  it('DOI、arXiv、題名、BibTeX', () => {
    const ask = (s: string) => {
      const r = readAsk(s)
      return r && (r.kind === 'bibtex' ? r.entries.map((e) => e.key).join() : `${r.kind} ${r.id}`)
    }
    expect(ask('https://doi.org/10.1145/359545.359563')).toBe('doi 10.1145/359545.359563')
    expect(ask('doi:10.1016/0304-3975(91)90224-P.')).toBe('doi 10.1016/0304-3975(91)90224-P')
    expect(ask('https://arxiv.org/abs/2602.09435v2')).toBe('arxiv 2602.09435')
    expect(ask('arXiv:cs/0701001')).toBe('arxiv cs/0701001')
    expect(ask('10.48550/arXiv.2602.09435')).toBe('arxiv 2602.09435')
    expect(ask('Time, clocks\nand the ordering')).toBe('title Time, clocks and the ordering')
    expect(ask('@article{a, title={x}}\n@book{b, title={y}}')).toBe('a,b')
    expect(ask('  ')).toBeNull()
  })
  it('arXiv の答えと、もう登録してあるもの', () => {
    const e = fromArxiv('2602.09435', { titles: [{ title: 'Complete CALM: A Unified Criterion' }], creators: [{ name: 'Hellerstein, Joseph M.' }], publicationYear: 2026 })
    expect(e.fields).toEqual([['author', 'Hellerstein, Joseph M.'], ['title', 'Complete {CALM}: A Unified Criterion'], ['eprint', '2602.09435'], ['eprinttype', 'arXiv'], ['year', '2026']])
    expect(already(readEntries(BIB), fromCrossref(LAMPORT, false))?.key).toBe('lamport1978time')
    expect(already(readEntries(BIB), e)).toBeUndefined()
  })
})
