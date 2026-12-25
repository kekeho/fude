import { describe, expect, it } from 'vitest'
import { qmdHtml } from '../src/editor/render'
import { pandoc } from './helpers'
import { addCol, addRow, cellText, dropCol, dropRow, EMPTY_TABLE, fromTabs, moveCol, moveRow, pour, readTable, setAlign, setCell, writeTable } from '../src/qmd/table'
import { sample } from './helpers'

const PADDED = `| クロック | 大きさ | 逆が成り立つか |
|----------|--------|----------------|
| Lamport  | $O(1)$ | いいえ         |
| ベクター | $O(n)$ | はい           |`
const PLAIN = '|a|b|\n|:-|--:|\n|1|x \\| y|'

describe('表', () => {
  it('幅を揃えて書いた表は、読んで書くと1文字も違わない', () => {
    expect(writeTable(readTable(PADDED)!)).toBe(PADDED)
    const time = sample('chapters/time.qmd')
    expect(time).toContain(PADDED)
  })
  it('揃えていない表と、中の \\| を読む', () => {
    const t = readTable(PLAIN)!
    expect(t).toMatchObject({ head: ['a', 'b'], rows: [['1', 'x \\| y']], aligns: ['left', 'right'], padded: false })
    expect(writeTable(t)).toBe('| a | b |\n|:---|---:|\n| 1 | x \\| y |')
    expect(readTable(writeTable(t))).toMatchObject({ head: t.head, rows: t.rows, aligns: t.aligns })
  })
  it('1行だけ幅がずれていても、揃えて書いた表とみなす', () => {
    const t = readTable(`${PADDED}\n| HLC | $O(1)$ | いいえ |`)!
    expect(t.padded).toBe(true)
    expect(writeTable(t).startsWith(PADDED)).toBe(true)
  })
  it('マス目が足りない行は、空で埋める。パイプの表でなければ読まない', () => {
    expect(readTable('| a | b |\n|---|---|\n| 1 |')!.rows).toEqual([['1', '']])
    expect(readTable('| a | b |\n|:-:|---|')).toMatchObject({ aligns: ['center', null], rows: [] })
    for (const s of ['', '本文', '+---+\n| a |\n+---+', '| a |\n| b |', ': 説明 {#tbl-a}', '| a | b |\n|---|']) expect(readTable(s)).toBeNull()
  })
  it('行と列を足し、消し、動かす', () => {
    const t = readTable(PADDED)!
    expect(addRow(t, 0).rows[0]).toEqual(['', '', ''])
    expect(dropRow(t, 0)).toBe(t)
    expect(dropRow(dropRow(t, 1), 1).rows).toHaveLength(1)
    expect(moveRow(t, 1, 1).rows.map((r) => r[0])).toEqual(['ベクター', 'Lamport'])
    expect(moveRow(t, 1, -1)).toBe(t)
    expect(moveCol(t, 0, 1).head).toEqual(['大きさ', 'クロック', '逆が成り立つか'])
    expect(addCol(t, 2).head).toHaveLength(4)
    expect(writeTable(dropCol(dropCol(t, 2), 1))).toBe('| クロック |\n|----------|\n| Lamport  |\n| ベクター |')
    expect(writeTable(setAlign(dropCol(t, 2), 1, 'right'))).toContain('|----------|-------:|')
  })
  it('打った | と改行は、表を壊さない形にする', () => {
    expect(cellText('a|b\\|c\nd\\')).toBe('a\\|b\\|c d')
    const t = setCell(EMPTY_TABLE, 0, 0, '集合 $|S|$')
    expect(readTable(writeTable(t))!.head[0]).toBe('集合 $\\vert S\\vert$')
  })
  it('表計算ソフトから写したものを流し込む', () => {
    expect(fromTabs('ふつうの文')).toBeNull()
    const block = fromTabs('x\ty\tz\r\n1\t2|3\n')!
    expect(block).toEqual([['x', 'y', 'z'], ['1', '2\\|3', '']])
    const t = pour(readTable('| a | b |\n|---|---|\n| 1 | 2 |')!, 1, 1, block)
    expect(t.head).toEqual(['a', 'b', '', ''])
    expect(t.rows).toEqual([['1', 'x', 'y', 'z'], ['', '1', '2\\|3', '']])
  })
})

/** Pandoc が読んだ、行ごとのマス目の数と、コードの中身。 */
const seen = (text: string) => {
  const [table] = pandoc(text) as { t: string; c: any[] }[]
  if (table?.t !== 'Table') return null
  const rows = [...table.c[3][1], ...table.c[4].flatMap((b: any) => b[3])]
  const codes: string[] = []
  const walk = (x: any): void => void (Array.isArray(x) ? x.forEach(walk) : x && typeof x === 'object' && (x.t === 'Code' ? codes.push(x.c[1]) : Object.values(x).forEach(walk)))
  walk(rows)
  return { cols: rows.map((r: any) => r[1].length), codes }
}

describe('コードや数式の中の |', () => {
  it('コードの中の | は、そのまま書く。本に余計な \\ を出さない', () => {
    const t = setCell(readTable('| a | b |\n|---|---|\n| 1 | 2 |')!, 1, 0, '`x || y` か `z|w`')
    expect(t.rows[0][0]).toBe('`x || y` か `z|w`')
    expect(readTable(writeTable(t))!.rows).toEqual([['`x || y` か `z|w`', '2']])
    expect(seen(writeTable(t))!.codes).toEqual(['x || y', 'z|w'])
    expect(qmdHtml(writeTable(t))).toContain('<code>x || y</code>')
    expect(qmdHtml(writeTable(t)).match(/<td/g)).toHaveLength(2)
  })
  it('ほかの道具で書いた表も、同じ列に分けて読む', () => {
    expect(readTable('| a | b |\n|---|---|\n| `x | y` | $p | q$ |')!.rows).toEqual([['`x | y`', '$p | q$']])
    // 値段のような $ は、数式ではない
    expect(readTable('| a | b |\n|---|---|\n| $5 | $6 から |')!.rows).toEqual([['$5', '$6 から']])
  })
  it('列の余っている表は、消えないように、マス目では直さない', () => {
    expect(readTable('| a | b |\n|---|---|\n| 1 | 2 | 3 |')).toBeNull()
  })
  it('打ちかけの ` や $ があっても、隣の列とつながらない', () => {
    const base = readTable('| a | b | c |\n|---|---|---|\n| 1 | `z` | 3$ |')!
    for (const typed of ['`', '`x', '$', '$x', '``', 'a`b', '\\']) {
      const t = readTable(writeTable(setCell(base, 1, 0, typed)))!
      expect(t.rows[0].slice(1).map((c) => c.replace(/\\(?=[$`])/g, '')), typed).toEqual(['`z`', '3$'])
    }
  })
  it('でたらめに打って動かしても、読み直すと同じで、Pandoc でも同じ列に分かれる', () => {
    const BITS = ['|', '||', '`', '``', '`a|b`', '$', '$x$', '$a|b$', '\\', '\\|', '**太**', '漢字', 'word', ' ', '5', '[a](b)', '<b>', '*', '_', '~', ':', '-', '{', '😀', '\n']
    let seed = 7
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
    const checked: string[] = []
    for (let round = 0; round < 400; round++) {
      let t = readTable('| a | b | c |\n|:---|---:|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |')!
      for (let n = 0; n < 12; n++) {
        const [r, c] = [rnd(t.rows.length + 1), rnd(t.head.length)]
        const how = rnd(12)
        if (how < 7) t = setCell(t, r, c, Array.from({ length: 1 + rnd(5) }, () => BITS[rnd(BITS.length)]).join(''))
        else t = [() => addRow(t, r), () => dropRow(t, r), () => moveRow(t, r, rnd(2) ? 1 : -1), () => addCol(t, c), () => moveCol(t, c, rnd(2) ? 1 : -1)][how - 7]()
        const text = writeTable(t)
        const back = readTable(text)
        expect(back, text).not.toBeNull()
        expect([back!.head.length, back!.rows.length], text).toEqual([t.head.length, t.rows.length])
        // 書いたものを読んで、もう一度書いても、中身は変わらない
        const again = readTable(writeTable(back!))!
        expect([again.head, again.rows, again.aligns], text).toEqual([back!.head, back!.rows, back!.aligns])
        const plain = (x: string) => x.replace(/\\([\\$`|])/g, '$1')
        expect(back!.rows.map((r) => r.map(plain)), text).toEqual(t.rows.map((r) => r.map(plain).map((x) => x.trim())))
        t = back!
      }
      if (round % 8 === 0) checked.push(writeTable(t))
    }
    for (const text of checked) {
      const got = seen(text)
      if (got) expect(new Set(got.cols), text).toEqual(new Set([readTable(text)!.head.length]))
    }
  })
})
