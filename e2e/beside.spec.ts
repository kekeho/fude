import { CONSENSUS, expect, test, TIME } from './app'

test('別の章を横に出して見ながら書き、左右を入れ替える', async ({ app, page }) => {
  await app.row(/合意/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '横に表示' }).click()
  const pane = page.getByRole('region', { name: '横に表示した章' })
  await expect(pane.locator('.manuscript')).toContainText('合意とは')
  // 開いている章は替わらず、そのまま書ける
  expect(await page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('書き足す．')
  await app.save()
  expect(await app.read(TIME)).toContain('書き足す．')
  // 入れ替えても、カーソルは書いていた章に残る
  await pane.getByRole('button', { name: '左右を入れ替える' }).click()
  await expect(app.manuscript).toContainText('合意とは')
  await expect(pane).toContainText('書き足す．')
  await expect.poll(() => pane.locator('figure img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  await page.keyboard.type('続き．')
  await expect(pane).toContainText('書き足す．続き．')
  await page.keyboard.press('Meta+5')
  await expect(pane).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
})

test('書いている章を、横に縦書きで映す', async ({ app, page }) => {
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.press('Meta+Alt+5')
  const body = page.getByRole('region', { name: '横に表示した章' }).locator('.is-vertical')
  await expect(body).toContainText('少しずつ離れていく．')
  expect(await body.evaluate((e) => getComputedStyle(e).writingMode)).toBe('vertical-rl')
  await page.keyboard.type('書き足す．')
  await expect(body.locator('.is-now')).toContainText('書き足す．')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  // 章を移ると、縦書きのほうも付いてくる
  await page.evaluate((path) => window.__desk!.open(path), CONSENSUS)
  await expect(body.locator('h3').first()).toHaveText('合意')
  await page.getByRole('button', { name: '縦書き', exact: true }).click()
  await expect(body).toHaveCount(0)
})

test('縦書きでは、和文に接した短い数字を、横に倒さず並べる', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('12月の3日，えっ!?と2026年に3.5冊．')
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.tcy').first()).toBeVisible()
  expect(await pane.locator('.tcy').allTextContents()).toEqual(expect.arrayContaining(['12', '3', '!?']))
  expect(await pane.locator('.tcy').allTextContents()).not.toEqual(expect.arrayContaining(['20']))
  // 2字並べても、1字分の高さに収まる
  const box = (await pane.locator('.tcy', { hasText: '12' }).first().boundingBox())!
  expect(box.height).toBeLessThan(box.width * 1.4)
  // 横書きに戻せば、ふつうの字に戻る
  await pane.getByRole('button', { name: '縦書き' }).click()
  await expect(pane.locator('.tcy')).toHaveCount(0)
})
