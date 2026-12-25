import { expect, test, TIME } from './app'

test('表のマス目を押して直し、行と列を足す。触っていない表は変わらない', async ({ app, page }) => {
  const table = app.manuscript.locator('table').first()
  await table.getByRole('cell', { name: 'いいえ' }).click()
  const cell = page.getByRole('textbox', { name: '2行 3列' })
  await expect(cell).toBeFocused()
  await expect(cell).toHaveValue('いいえ')
  await page.keyboard.type('成り立たない')
  // 打つそばから組み直す。Tab で次へ、最後で押すと行が増える
  await expect(table).toContainText('成り立たない')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('textbox', { name: '3行 1列' })).toHaveValue('ベクター')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await expect(page.getByRole('textbox', { name: '4行 1列' })).toBeFocused()
  await page.keyboard.type('HLC')
  await page.keyboard.press('Tab')
  await page.keyboard.type('$|S|$')
  await page.getByRole('toolbar', { name: '表の操作' }).getByRole('button', { name: '右に列を追加' }).click()
  await expect(page.getByRole('textbox', { name: '4行 3列' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('toolbar', { name: '表の操作' })).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).toContain(`| クロック | 大きさ         |     | 逆が成り立つか |
|----------|----------------|-----|----------------|
| Lamport  | $O(1)$         |     | 成り立たない   |
| ベクター | $O(n)$         |     | はい           |
| HLC      | $\\vert S\\vert$ |     |                |

: 論理クロックの比較 {#tbl-clocks}`)
})

test('/ から表を入れ、説明を付ける。何も書かなければ残らない', async ({ app, page }) => {
  const before = await app.read(TIME)
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/hyou')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '1行 1列' })).toBeFocused()
  await page.keyboard.press('Escape')
  await app.save()
  expect(await app.read(TIME)).toBe(before)

  await page.keyboard.press('Enter')
  await page.keyboard.type('/hyou')
  await page.keyboard.press('Enter')
  await page.keyboard.type('名前')
  await page.keyboard.press('Tab')
  await page.keyboard.type('値')
  await page.getByRole('toolbar', { name: '表の操作' }).getByRole('button', { name: '説明を追加' }).click()
  await page.keyboard.type('設定')
  await page.keyboard.press('Meta+Enter')
  await app.save()
  expect(await app.read(TIME)).toMatch(/\| 名前 \| 値 +\| +\|\n\|:-+\|:-+\|:-+\|\n[\s\S]*?\n\n: 設定 ?\{#tbl-\}/)
})
