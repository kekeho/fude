import { expect, test } from 'vitest'
import { findIn } from '../src/editor/find'
import { open } from './helpers'

const text = '# 時計\n\n時計はLamport，また**時**計．[@lamport1978time]と$t+t$．\n\n::: {#thm-a}\n時計の定理．\n:::\n\n- 時計\n'

test('装飾や囲みをまたいで、前から順に見つける', () => {
  const { doc } = open(text)
  const hits = findIn(doc, '時計')
  expect(hits.map((h) => doc.textBetween(h.from, h.to))).toEqual(['時計', '時計', '時計', '時計', '時計'])
  expect(hits.every((h) => h.plain)).toBe(true)
})

test('大文字と小文字を区別しない。参照や数式の中は、文字として扱わない', () => {
  const { doc } = open(text)
  expect(findIn(doc, 'LAMPORT').map((h) => h.plain)).toEqual([true, false])
  expect(findIn(doc, 't')).toHaveLength(3)
  expect(findIn(doc, '')).toEqual([])
})
