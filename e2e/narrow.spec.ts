import { expect, test } from './app'
import type { Page } from '@playwright/test'

/** 窓からはみ出しているもの。横に送れる所（表、道具の帯、縦書き）の中は除く。 */
const spilled = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    if (document.documentElement.scrollWidth > innerWidth) out.push(`画面全体 ${document.documentElement.scrollWidth}`)
    const scrolls = (el: Element | null): boolean => !!el && el !== document.body && (/(auto|scroll)/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement))
    for (const el of document.querySelectorAll<HTMLElement>('button, input, select, textarea, h2, h3, .dialog, .float')) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || scrolls(el.parentElement)) continue
      const r = el.getBoundingClientRect()
      if (r.width && r.height && (r.right > innerWidth + 1 || r.left < -1) && r.left < innerWidth && r.right > 0) out.push(`${el.tagName} ${(el.getAttribute('aria-label') ?? el.textContent ?? '').slice(0, 20)} ${Math.round(r.left)}..${Math.round(r.right)}`)
    }
    return out
  })

for (const [name, width, height, touch] of [['iPhone', 375, 812, true], ['iPad 縦', 834, 1194, true], ['小さい窓', 900, 600, false]] as const)
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch: touch })
    test('どの窓も、画面からはみ出さない', async ({ app, page }) => {
      await expect(app.manuscript).toBeVisible()
      const at = async (where: string) => (await page.waitForTimeout(200), expect.soft(await spilled(page), where).toEqual([]))
      await at('原稿')
      const open = async (where: string, key: string) => {
        await page.keyboard.press(key)
        await expect(page.getByRole('dialog').first(), where).toBeVisible()
        await at(where)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }
      await open('新しい本', 'Meta+Shift+n')
      await open('設定', 'Meta+,')
      await app.caretAfter('少しずつ離れていく．')
      await open('この段落について', 'Meta+Alt+r')
      if (!touch) await open('書き出し', 'Meta+Alt+e')
      for (const [where, key] of [['資料', '1'], ['論理関係', '2'], ['校正', '3'], ['履歴', '4'], ['別の章', '5']]) {
        await page.keyboard.press(`Meta+${key}`)
        await at(where)
        await page.keyboard.press(`Meta+${key}`)
      }
      await page.evaluate(() => void window.__desk!.drawFigure())
      const editor = page.getByRole('region', { name: '図の編集' })
      await expect(editor).toBeVisible()
      await at('図のテンプレート')
      await editor.getByRole('button', { name: 'フローチャート' }).click()
      await at('図の編集')
      await editor.getByRole('button', { name: '記号', exact: true }).click()
      await at('記号')
    })
  })

test.describe('細い窓', () => {
  test.use({ viewport: { width: 760, height: 760 } })
  test('パネルは下に出て、本文の幅は変わらない', async ({ app, page }) => {
    const wide = () => app.manuscript.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    const before = await wide()
    for (const name of ['資料', '論理関係', '校正', '履歴'] as const) {
      await app.bar(name).click()
      await expect(app.pane(name)).toBeVisible()
      expect(await wide()).toBe(before)
      expect(await page.locator('.side-pane').evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(300)
      await app.within(name)
    }
    // 広げれば、横に戻る
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => page.locator('.side-pane').evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(800)
  })
})
