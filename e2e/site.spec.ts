import { expect, test } from '@playwright/test'
import { pathToFileURL } from 'node:url'

// 製品ページ。ダウンロードを押したら、その OS の入れ方を出す。
const page_ = (lang: string) => pathToFileURL('site/index.html').href + '#' + lang
const agents = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
}
const files = { mac: 'fude-macos-universal.dmg', windows: 'fude-windows-x64-setup.exe', linux: 'fude-linux-x64.AppImage', android: 'fude-android-arm64.apk', ios: '' }

for (const os of Object.keys(agents) as (keyof typeof agents)[])
  test.describe(os, () => {
    test.use({ userAgent: agents[os] })
    test('ダウンロードを押すと、その OS のファイルと入れ方が出る', async ({ page }) => {
      const asked: string[] = []
      // 外へは取りに行かない。配布物は、ダウンロードとして返す。
      await page.route(/^https?:/, (r) => {
        if (!r.request().url().includes('/releases/')) return r.abort()
        asked.push(r.request().url())
        return r.fulfill({ body: 'x', headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' } })
      })
      for (const lang of ['ja', 'en']) {
        await page.goto(page_(lang))
        await page.reload()
        asked.length = 0
        await page.locator(`.page[lang=${lang}] .hero .dl`).click()
        const guide = page.getByRole('dialog')
        await expect(guide).toBeVisible()
        await expect(guide.locator('[data-for]:visible')).toHaveAttribute('data-for', os)
        if (files[os]) await expect.poll(() => asked).toEqual([`https://github.com/kekeho/fude/releases/download/latest/${files[os]}`])
        else expect(asked).toEqual([])
        // ほかの OS の入れ方にも替えられる。
        await guide.getByRole('radio', { name: os === 'mac' ? 'Windows' : 'macOS' }).check()
        await expect(guide.locator('[data-for]:visible')).toHaveAttribute('data-for', os === 'mac' ? 'windows' : 'mac')
        await page.keyboard.press('Escape')
        await expect(guide).toHaveCount(0)
      }
    })
  })

test.describe('狭い画面', () => {
  test.use({ viewport: { width: 375, height: 740 }, userAgent: agents.mac })
  test('入れ方が横にはみ出さず、Mac の許可の手順が読める', async ({ page }) => {
    await page.route(/^https?:/, (r) => r.abort())
    await page.goto(page_('ja'))
    await page.evaluate(() => document.querySelector<HTMLDialogElement>('.page[lang=ja] .guide')!.showModal())
    const guide = page.getByRole('dialog')
    await guide.getByRole('radio', { name: 'macOS' }).check()
    await expect(guide).toContainText('このまま開く')
    expect(await guide.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
  })
})

test.describe('どの OS の入れ方も、狭い画面からはみ出さない', () => {
  test.use({ viewport: { width: 375, height: 740 }, userAgent: agents.mac })
  for (const lang of ['ja', 'en'])
    test(lang, async ({ page }) => {
      await page.route(/^https?:/, (r) => r.abort())
      await page.goto(page_(lang))
      await page.evaluate((l) => {
        const guide = document.querySelector<HTMLDialogElement>(`.page[lang=${l}] .guide`)!
        for (const d of guide.querySelectorAll('details')) d.open = true
        guide.showModal()
      }, lang)
      const guide = page.getByRole('dialog')
      for (const os of await guide.getByRole('radio').all()) {
        await os.check()
        await expect(guide.locator('[data-for]:visible li').first()).toBeVisible()
        expect(await guide.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
      }
    })
})
