import { test as base, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('./book/', import.meta.url))
const files = Object.fromEntries((readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(qmd|yml|bib|svg)$/.test(f)).map((f) => [f, readFileSync(root + f, 'utf8')]))

// ほかのテストは画面のエラーで失敗するので、わざと壊すこのテストは、別に開く。
base('欄が壊れても、原稿は書き続けられる', async ({ page }) => {
  await page.addInitScript((files) => void (window.__fudeBook ??= { name: '見本の本', files }), files)
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.evaluate(() => Object.defineProperty(window.__desk!.project, 'references', { get: () => { throw new Error('わざと') }, configurable: true }))
  await page.keyboard.press('Meta+1')
  await page.getByRole('tab', { name: '文献' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'この欄を表示できませんでした' })
  await expect(alert).toContainText('わざと')
  await page.locator('.manuscript p').first().click()
  await page.keyboard.type('まだ書ける．')
  await expect(page.locator('.manuscript')).toContainText('まだ書ける．')
  await alert.getByRole('button', { name: '閉じる' }).click()
  await expect(alert).toBeHidden()
})
