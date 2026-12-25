import { expect, test } from './app'
import type { Page } from '@playwright/test'

/** 名前のないボタンや欄。読み上げソフトでは、何の操作か分からない。 */
const nameless = (page: Page) =>
  page.evaluate(() => {
    const seen = (el: Element) => (el as HTMLElement).checkVisibility?.({ visibilityProperty: true }) !== false
    const text = (id: string | null) => (id ?? '').split(' ').map((x) => document.getElementById(x)?.textContent ?? '').join('')
    return [...document.querySelectorAll('button, input, select, textarea, [role=button], [role=menuitem], [role=radio], [role=tab]')]
      .filter(seen)
      .filter((el) => !(el.getAttribute('aria-label') || text(el.getAttribute('aria-labelledby')) || el.textContent?.trim() || (el as HTMLInputElement).labels?.length || el.getAttribute('title') || el.getAttribute('placeholder')))
      .map((el) => el.outerHTML.slice(0, 160))
  })

test('どの画面でも、ボタンと欄に名前がある', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  const at = async (name: string) => expect.soft(await nameless(page), name).toEqual([])
  await at('原稿')
  for (const [name, key] of [['資料', '1'], ['論理関係', '2'], ['校正', '3'], ['履歴', '4'], ['別の章', '5']]) {
    await page.keyboard.press(`Meta+${key}`)
    await page.waitForTimeout(150)
    await at(name)
  }
  await page.keyboard.press('Meta+,')
  await expect(page.getByRole('dialog')).toBeVisible()
  await at('設定')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+n')
  await expect(page.getByRole('dialog')).toBeVisible()
  await at('新しい本')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+f')
  await page.waitForTimeout(150)
  await at('検索')
  await page.keyboard.press('Escape')
  await page.evaluate(() => void window.__desk!.drawFigure())
  const editor = page.getByRole('region', { name: '図の編集' })
  await at('図のテンプレート')
  await editor.getByRole('button', { name: 'フローチャート' }).click()
  await page.evaluate(() => (window.__desk as never as { drawing: { store: { choose: (ids: string[]) => void } } }).drawing.store.choose(['q']))
  await at('図の編集')
  await editor.getByRole('button', { name: '記号', exact: true }).click()
  await at('記号')
})
