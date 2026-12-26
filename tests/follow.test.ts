import { expect, it } from 'vitest'
import { follow } from '../src/ui/ChapterPane'

const view = { left: 1000, right: 1400 }
const never = () => {
  throw new Error('測らない')
}
it('縦書きで、見えている段落へは送らない。収まる段落は全体を見せる', () => {
  expect(follow({ left: 1100, right: 1300 }, view, never)).toBe(0)
  const by = follow({ left: 700, right: 900 }, view, never)
  expect(700 - by).toBeGreaterThanOrEqual(1000)
  expect(900 - by).toBeLessThanOrEqual(1400)
})
it('長い段落では、書いている行だけを見せる。字のない図なら、頭を見せる', () => {
  expect(follow({ left: 200, right: 1900 }, view, () => ({ left: 1200, right: 1230 }))).toBe(0)
  const by = follow({ left: 1500, right: 2300 }, view, () => null)
  expect(2300 - by).toBeLessThanOrEqual(1400)
  expect(2300 - by).toBeGreaterThan(1000)
})
