import { expect, test, TIME } from './app'

// 欄を開くキーを、別の操作の直後に押しても、入力先を原稿に奪われない。奪われると、欄に打った文が原稿に入る。
const key = (key: string, code: string, more: object = {}) => ({ key, code, metaKey: true, bubbles: true, cancelable: true, ...more })
const escape = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }
const BEFORE: [string, object[]][] = [
  ['Zen に入る', [key('.', 'Period')]],
  ['資料を開く', [key('1', 'Digit1')]],
  ['見出しの検索を閉じる', [key('p', 'KeyP'), escape]],
  ['次の節へ移る', [key('j', 'KeyJ')]],
]
const FIELDS: [object, string][] = [
  [key('f', 'KeyF'), '検索する文字列'],
  [key('p', 'KeyP'), '見出しやメモを検索'],
  [key('m', 'KeyM', { shiftKey: true }), '新しいメモ'],
  [key('s', 'KeyS', { shiftKey: true }), 'コミットメッセージ'],
]
for (const [name, before] of BEFORE)
  test(`${name}操作の直後に開いた欄が、入力を受け取る`, async ({ app, page }) => {
    for (const [open, field] of FIELDS) {
      await page.reload()
      await page.waitForFunction(() => window.__desk)
      await page.evaluate((path) => window.__desk!.show(path), TIME)
      await app.caretAfter('逆は成り立たない．')
      const seen = await page.evaluate(
        async (keys) => {
          const where = () => {
            const e = document.activeElement!
            return window.__desk!.view.dom.contains(e) ? '原稿' : (e.getAttribute('aria-label') ?? e.getAttribute('placeholder') ?? e.tagName)
          }
          for (const k of keys) {
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', k))
            await Promise.resolve()
          }
          const seen = [where()]
          for (let i = 0; i < 3; i++) {
            await new Promise((done) => requestAnimationFrame(done))
            seen.push(where())
          }
          await new Promise((done) => setTimeout(done, 300))
          return [...seen, where()]
        },
        [...before, open],
      )
      expect(new Set(seen), field).toEqual(new Set([field]))
    }
  })
