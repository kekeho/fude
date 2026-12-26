import { describe, expect, it } from 'vitest'
import { accept, MATH, ofBook, PSEUDO, readNotes, suggest, wordBefore } from '../src/qmd/texWords'

const NOTES = readNotes('% 記号\n\\newcommand{\\hb}{\\prec}   % 先行関係（happened-before）\n\\newcommand{\\Wr}[2]{\\mathrm{W}(#1)#2} % 書く\n\\DeclareMathOperator{\\ts}{T}\n')
const names = (q: string, lists = [ofBook(NOTES), MATH]) => suggest(q, lists).map((w) => w.name)

describe('命令の候補', () => {
  it('本の命令と、その注を読む', () => {
    expect(NOTES).toEqual({ hb: { args: 0, note: '先行関係（happened-before）' }, Wr: { args: 2, note: '書く' }, ts: { args: 0, note: '' } })
  })
  it('頭から合うもの、本が決めたものを先に出す', () => {
    expect(names('h')[0]).toBe('hb')
    expect(names('t').slice(0, 2)).toEqual(['ts', 'text'])
    expect(names('Rightarrow')[0]).toBe('Rightarrow')
    expect(names('rightarrow').slice(0, 2)).toEqual(['rightarrow', 'Rightarrow'])
    expect(names('先行')).toEqual(['hb'])
    expect(names('zzz')).toEqual([])
    expect(names('').length).toBe(8)
  })
  it('引数のあるものは括弧も入れ、中にカーソルを置く', () => {
    const wr = ofBook(NOTES).find((w) => w.name === 'Wr')!
    expect(accept('a \\W b', 4, wr)).toEqual({ text: 'a \\Wr{}{} b', at: 6 })
    expect(accept('\\fr', 3, MATH[0])).toEqual({ text: '\\frac{}{}', at: 6 })
  })
  it('後ろに字が続くときは、間を空ける', () => {
    const hb = ofBook(NOTES)[0]
    expect(accept("e \\hbe'", 5, hb)).toEqual({ text: "e \\hb e'", at: 6 })
    expect(accept('e \\h', 4, hb)).toEqual({ text: 'e \\hb', at: 5 })
  })
  it('擬似コードでは、字下げを合わせて閉じるほうまで入れる', () => {
    const upon = PSEUDO.find((w) => w.name === 'Upon')!
    expect(accept('  \\Up', 5, upon)).toEqual({ text: '  \\Upon{}\n    \\State \n  \\EndUpon', at: 8 })
  })
  it('カーソルの前の命令だけを見る', () => {
    expect([wordBefore('a \\al', 5), wordBefore('a \\al b', 7), wordBefore('\\', 1), wordBefore('x', 1)]).toEqual(['al', null, '', null])
  })
  it('省略できる引数を持つマクロの候補を作る (#38)', () => {
    const notes = readNotes(
      '\\newcommand{\\pd}[2][]{\\frac{\\partial #1}{\\partial #2}} % 偏微分\n' +
        '\\newcommand{\\myop}[1][x]{#1^2}\n' +
        '\\newcommand{\\ro}[2][{[0,1)}]{#2 \\in #1}\n',
    )
    expect(notes.pd).toEqual({ args: 2, optional: '', note: '偏微分' })
    const words = ofBook(notes)
    const pd = words.find((w) => w.name === 'pd')!
    const myop = words.find((w) => w.name === 'myop')!
    const ro = words.find((w) => w.name === 'ro')!
    expect(pd.put).toBe('\\pd{‸}')
    expect(pd.sample).toBe('\\pd[x]{y}')
    expect(myop.put).toBe('\\myop')
    expect(myop.sample).toBe('\\myop[x]')
    expect(ro.put).toBe('\\ro{‸}')
    expect(ro.sample).toBe('\\ro[x]{y}')
  })
  it('化学式・単位・物理の命令が候補に出る (#39)', () => {
    for (const cmd of ['ce', 'pu', 'qty', 'unit', 'SI', 'dv', 'pdv', 'bra', 'ket', 'braket', 'hbar', 'oint', 'dagger', 'degree']) {
      expect(suggest(cmd, [MATH]).map((w) => w.name), cmd).toContain(cmd)
    }
  })
})
