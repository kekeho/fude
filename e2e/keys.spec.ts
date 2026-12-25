import { expect, test } from './app'

// Chromium の既定の userAgent は、動かしている端末のもの。Mac の扱いを見るので、Mac で動かすときだけ。
test.skip(process.platform !== 'darwin', 'Mac のキー操作')

test('Mac では、Ctrl を押したキーをショートカットにしない', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  // 既定の動きを止めていなければ、OS の Emacs 風のキー操作がそのまま効く。
  const taken = await page.evaluate(() =>
    ['p', 'f', 'b', 'o', 'j', 's', 'z', 'g', ',', '.'].filter((key) => !document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true }))),
  )
  expect(taken).toEqual([])
  await page.keyboard.press('Control+p')
  const search = page.getByRole('textbox', { name: '見出しやメモを検索' })
  await expect(search).not.toBeFocused()
  await page.keyboard.press('Meta+p')
  await expect(search).toBeFocused()
})
