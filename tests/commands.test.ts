import { expect, test } from 'vitest'
import { fresh } from '../src/ui/commands'

const run = (events: [string, 'key' | 'menu', number][]) => events.map(([id, from, at]) => fresh(id, from, at))

test('キーとメニューの両方から届いた操作は、1度だけ動かす', () => {
  expect(run([['undo', 'key', 1000], ['undo', 'menu', 1010]])).toEqual([true, false])
  expect(run([['undo', 'menu', 2000], ['undo', 'key', 2010]])).toEqual([true, false])
})

test('続けて押したキーは、届く順がどうでも、押した数だけ動かす', () => {
  expect(run([['undo', 'key', 3000], ['undo', 'menu', 3010], ['undo', 'key', 3060], ['undo', 'menu', 3070]])).toEqual([true, false, true, false])
  expect(run([['undo', 'key', 4000], ['undo', 'key', 4060], ['undo', 'menu', 4070], ['undo', 'menu', 4080]])).toEqual([true, true, false, false])
})

test('片方からしか届かないときも、毎回動かす', () => {
  expect(run([['redo', 'menu', 5000], ['redo', 'menu', 5050], ['redo', 'menu', 5400], ['redo', 'key', 5700]])).toEqual([true, true, true, true])
})

test('違う操作は、互いに消し合わない', () => {
  expect(run([['undo', 'key', 6000], ['redo', 'menu', 6010]])).toEqual([true, true])
})
