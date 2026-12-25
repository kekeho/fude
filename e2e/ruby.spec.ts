import { expect, test } from './app'

const END = 'この章では，時刻のかわりに因果で順序を考える．'

test('ルビと圏点を付け、直し、外す', async ({ app, page }) => {
  await app.caretAfter(END)
  await page.keyboard.press('Enter')
  await page.keyboard.type('麒麟がくる')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.getByRole('button', { name: 'その他の操作' }).last().click()
  await page.getByRole('menuitem', { name: 'ルビを追加…' }).click()
  await expect(page.getByLabel('ルビ', { exact: true })).toBeFocused()
  await page.keyboard.type('きりん')
  await page.keyboard.press('Enter')
  const ruby = app.manuscript.locator('ruby', { hasText: '麒麟' })
  await expect(ruby.locator('rt')).toHaveText('きりん')
  // 続きから打てる
  await page.keyboard.type('，')
  await expect(app.manuscript.locator('p', { hasText: '，がくる' })).toBeVisible()

  // 書き出せるように、本の設定が用意される
  await expect(page.getByText('ルビと圏点を書き出せるように')).toBeVisible({ timeout: 8000 })

  await ruby.click()
  await page.getByRole('button', { name: 'ルビを削除' }).click()
  await expect(app.manuscript.locator('ruby')).toHaveCount(0)
  await expect(app.manuscript.locator('p', { hasText: '麒麟，がくる' })).toBeVisible()
})

test('投稿サイトの書き方で打つと、ルビと圏点になる', async ({ app, page }) => {
  await app.caretAfter(END)
  await page.keyboard.press('Enter')
  await page.keyboard.type('それは｜宿敵《ライバル》、《《絶対》》だ。書名《羅生門》')
  await expect(app.manuscript.locator('ruby rt', { hasText: 'ライバル' })).toBeAttached()
  await expect(app.manuscript.locator('.raw-kenten')).toHaveText('絶対')
  await expect(app.manuscript.locator('p', { hasText: '書名《羅生門》' })).toBeVisible()
})

test('コードとして打っている途中は、ルビにしない', async ({ app, page }) => {
  await app.caretAfter(END)
  await page.keyboard.press('Enter')
  await page.keyboard.type('`漢字《かんじ》`と打つ')
  await expect(app.manuscript.locator('code', { hasText: '漢字《かんじ》' })).toBeVisible()
  await expect(app.manuscript.locator('ruby')).toHaveCount(0)
})

test('文の途中で脚注を入れる。行の頭では、見出しやリストを入れる', async ({ app, page }) => {
  await app.caretAfter(END)
  await page.keyboard.press('Enter')
  await page.keyboard.type('本文である。/')
  await page.getByRole('option', { name: '脚注' }).click()
  await expect(page.getByRole('textbox', { name: '脚注' })).toBeFocused()
  await page.keyboard.type('出典は[@lamport1978]を見よ')
  await page.keyboard.press('Enter')
  await expect(app.manuscript.locator('.raw-footnote').last()).toHaveAttribute('title', '出典は[@lamport1978]を見よ')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/小見出し')
  await page.keyboard.press('Enter')
  await page.keyboard.type('細かい話')
  await expect(app.manuscript.locator('h3', { hasText: '細かい話' })).toBeVisible()
  await page.keyboard.press('Enter')
  await page.keyboard.type('/箇条書き')
  await page.keyboard.press('Enter')
  await page.keyboard.type('一つ目')
  await expect(app.manuscript.locator('li', { hasText: '一つ目' })).toBeVisible()
})
