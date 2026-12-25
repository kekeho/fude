import { expect, test } from '@playwright/test'

test('新しい版が届いたら知らせ、保存してから再起動する', async ({ page }) => {
  await page.clock.install()
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.evaluate(() => {
    const d = window.__desk!, log: string[] = [], save = d.save.bind(d)
    Object.assign(window, { __log: log })
    d.save = () => (log.push('保存'), save())
    d.project.backend.updates = { fetch: async () => '9.9.9', restart: async () => void log.push('再起動') }
  })
  // 設定で切って入れると、調べ直す。
  await page.keyboard.press('Meta+,')
  const box = page.getByRole('checkbox', { name: /自動アップデート/ })
  await expect(box).toBeChecked()
  await box.uncheck()
  await box.check()
  await page.keyboard.press('Escape')
  await expect(page.locator('.toast')).toHaveCount(0)
  await page.clock.runFor(11_000)
  await expect(page.locator('.toast')).toContainText('fude 9.9.9 に更新する準備ができました')
  await page.getByRole('button', { name: '再起動して更新' }).click()
  await expect.poll(() => page.evaluate(() => (window as never as { __log: string[] }).__log.join())).toMatch(/保存.*再起動$/)
})
