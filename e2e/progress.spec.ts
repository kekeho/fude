import { expect, test, TIME } from './app'

test('書いた字数が、今日の分と章ごとに出る', async ({ app, page }) => {
  await app.save()
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('あいうえおかきくけこ')
  await app.save()
  await page.getByRole('button', { name: '進捗' }).click()
  const dialog = page.getByRole('dialog', { name: '進捗' })
  await expect(dialog.locator('.stats > div').last()).toContainText('10字')
  // 目標は、閉じても覚えている
  await dialog.getByLabel('目標の字数').fill('100000')
  await expect(dialog.getByRole('status')).toContainText('あと')
  await dialog.getByLabel('締め切り').fill('2099-12-31')
  await expect(dialog.getByRole('status')).toContainText('1日あたり')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await dialog.getByRole('button', { name: '閉じる' }).click()
  await page.getByRole('button', { name: '進捗' }).click()
  await expect(dialog.getByLabel('目標の字数')).toHaveValue('100000')
  await dialog.getByRole('button', { name: /合意/ }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).not.toBe(TIME)
})
