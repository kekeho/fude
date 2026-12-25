import { describe, expect, it } from 'vitest'
import { sections } from '../src/book'
import { phrases } from '../src/speech/reading'
import { lengthOf, mark, paceOf, sheetsOf, wroteOn, type Days } from '../src/progress'
import { schema } from '../src/editor/schema'
import { parse } from '../src/qmd/parse'
import { open } from './helpers'

describe('進み具合', () => {
  it('執筆メモと空白を除いて、字数を数える', () => {
    const { doc } = open('---\ntitle: x\n---\n\n# 章\n\n::: memo\n数えない\n:::\n\n甲 $a+b$ 乙．\n\n- 丙\n')
    expect(lengthOf(doc)).toBe(1 + 4 + 1)
    expect(lengthOf(open('# One two\n\nThree $x$ four.\n').doc, true)).toBe(5)
  })
  it('日ごとに、その日に増えた分を出す', () => {
    const at = (d: number) => new Date(2026, 11, d, 12)
    let days: Days = mark({}, 1000, at(24))
    days = mark(days, 1200, at(24))
    days = mark(days, 1200, at(25))
    days = mark(days, 1150, at(25))
    expect([wroteOn(days, '2026-12-24'), wroteOn(days, '2026-12-25'), wroteOn(days, '2026-12-26')]).toEqual([200, -50, 0])
    expect(mark(days, 1150, at(25))).toBe(days)
  })
})

it('原稿用紙の枚数は、段落ごとに行を替えて数える', () => {
  const doc = (n: number, text: string) => schema.nodeFromJSON(parse(Array.from({ length: n }, () => text).join('\n\n')).doc)
  // 19字の地の文は、字下げを入れてちょうど1行。20行で1枚
  expect(sheetsOf(doc(20, 'あ'.repeat(19)))).toBe(1)
  expect(sheetsOf(doc(20, 'あ'.repeat(20)))).toBe(2)
  // 会話文は、行の頭から
  expect(sheetsOf(doc(20, `「${'あ'.repeat(18)}」`))).toBe(1)
  expect(sheetsOf(doc(1, '短い'))).toBe(1)
})
it('締め切りまでの1日あたりを出す', () => {
  const now = new Date(2026, 11, 25, 23)
  expect(paceOf({ size: 100_000, by: '2027-01-03' }, 60_000, 0, now)).toEqual({ days: 10, perDay: 4000 })
  // 今日書いた分だけ、今日の目安が減ってしまわない
  expect(paceOf({ size: 100_000, by: '2027-01-03' }, 62_000, 2000, now)).toEqual({ days: 10, perDay: 4000 })
  expect(paceOf({ size: 100_000, by: '2026-12-25' }, 99_000, 0, now)).toEqual({ days: 1, perDay: 1000 })
  expect(paceOf({ size: 100_000, by: '2026-12-24' }, 0, 0, now)).toBeNull()
  expect(paceOf({ size: 100_000, by: '' }, 0, 0, now)).toBeNull()
  expect(paceOf({ size: 10, by: '2027-01-03' }, 60, 0, now)?.perDay).toBe(0)
})

it('本に出ないコメントは、書いた節にも、字数にも、読み上げにも入れない', () => {
  const { doc } = open('# 章\n\n<!-- src:aaaa -->\n\n## 甲\n\n<!-- src:bbbb -->\n\n## 乙\n\n<!-- src:cccc -->\n本文．\n')
  expect(sections(doc, []).filter((s) => s.kind === 'heading').map((s) => [s.text, s.progress])).toEqual([['章', 'blank'], ['甲', 'blank'], ['乙', 'written']])
  expect(lengthOf(doc)).toBe('章甲乙本文．'.length)
  expect(phrases(doc).map((p) => p.text).join('')).not.toContain('src')
})
