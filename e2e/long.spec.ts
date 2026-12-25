import { expect, test } from '@playwright/test'
import './app'

/** 長い章。遠い段落は、近づくまで組まない（`src/editor/near.ts`）。 */
const LONG = `# 長い章\n\n${Array.from({ length: 200 }, (_, i) => `第${i}段落の目印．${'この段落には，続きの文が入る．'.repeat(8)}`).join('\n\n')}\n`

test('検索の色は、遠い段落には付けず、近づいたら付ける', async ({ page }) => {
  await page.addInitScript((text) => (window.__fudeBook = { name: '長い本', files: { 'a.qmd': text } }), LONG)
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.locator('.manuscript').click({ position: { x: 200, y: 60 } })
  await page.keyboard.press('Meta+f')
  await page.getByRole('textbox', { name: '検索する文字列' }).fill('目印')
  await expect(page.getByRole('search', { name: '本文の検索' }).getByRole('status')).toHaveText(/\/200$/)
  const colored = () => page.evaluate(() => [...((CSS.highlights.get('found') ?? []) as Iterable<Range>)].map((r) => Number(/第(\d+)段落/.exec(r.startContainer.textContent!)![1])))
  const first = await colored()
  expect(first).toContain(0)
  expect(first).not.toContain(199)
  await page.evaluate(() => { const s = document.querySelector('.sheet')!; s.scrollTop = s.scrollHeight })
  await expect.poll(colored).toContain(199)
})
