import { CONSENSUS, expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

/** 日本語入力。読みを打ち、変換して、確定する。`final` を省くと、読みのまま確定する。 */
async function ime(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  return async (reading: string, final = reading) => {
    for (let n = 1; n <= reading.length; n++) await compose(reading.slice(0, n))
    if (final !== reading) await compose(final)
    await cdp.send('Input.insertText', { text: final })
    // 記法は、確定した直後に見る。人が次を打つまでの、わずかな間。
    await page.waitForTimeout(40)
  }
}
const start = async (app: App, page: Page) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
}
const saved = async (app: App) => {
  await app.save()
  const text = (await app.read(TIME))!
  return text.slice(text.indexOf('順序を考える．') + 7, text.indexOf('## 時計はずれる')).trim()
}

test('変換しながら打ったルビと圏点が、その形になる', async ({ app, page }) => {
  await start(app, page)
  const type = await ime(page)
  await type('｜')
  await type('しおり', '栞')
  await type('《')
  await type('しおり')
  await type('》')
  await type('はみた。', 'は見た。')
  await type('《《')
  await type('ぜったい', '絶対')
  await type('》》')
  await type('に')
  expect(await saved(app)).toMatch(/^\[栞\]\{ruby="しおり"\}は見た．\n?\[絶対\]\{\.kenten\}に$/)
})

test('変換の途中では、形を変えたり保存したりしない', async ({ app, page }) => {
  await start(app, page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: '｜漢字《かんじ》', selectionStart: 9, selectionEnd: 9 })
  await page.waitForTimeout(300)
  await expect(app.manuscript.locator('ruby')).toHaveCount(0)
  await cdp.send('Input.insertText', { text: '｜漢字《かんじ》' })
  await expect(app.manuscript.locator('ruby')).toHaveCount(1)
  expect(await saved(app)).toBe('[漢字]{ruby="かんじ"}')
})

test('見出し、箇条書き、脚注、`/` の一覧も、変換と一緒に使える', async ({ app, page }) => {
  await start(app, page)
  const type = await ime(page)
  await page.keyboard.type('- ')
  await type('かぎ', '鍵')
  await page.keyboard.press('Enter')
  await type('ちず', '地図')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await type('ほん', '本文')
  await page.keyboard.type('^[')
  await type('ちゅう', '注')
  await page.keyboard.type(']')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  await type('ひょう', '表')
  await expect(page.getByRole('option', { name: /表/ }).first()).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await saved(app)).toContain('- 鍵\n- 地図\n\n本文^[注]')
})

test('変換の途中で自動保存がはさまっても、そのまま変換を続けられる', async ({ app, page }) => {
  await start(app, page)
  const cdp = await page.context().newCDPSession(page)
  const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const composing = () => page.evaluate(() => window.__desk!.view.composing)
  await compose('へいか')
  // 書き終えて2秒たつと、保存が走る
  await expect.poll(() => app.read(TIME), { timeout: 6000 }).toContain('へいか')
  expect(await composing()).toBe(true)
  await compose('へいかん')
  await compose('閉館')
  await cdp.send('Input.insertText', { text: '閉館' })
  await page.keyboard.type('!')
  expect(await saved(app)).toBe('閉館!')
  // ⌘Z で、変換した語がまとめて消える
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  expect(await saved(app)).toBe('')
})

test('変換を確定する Return では、欄を閉じたり進めたりしない', async ({ app, page }) => {
  // Safari は、変換を終えたあとに、keyCode 229 の Return を送ってくる。
  const settle = (key = 'Enter') => page.evaluate((key) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode: 229, bubbles: true, cancelable: true, metaKey: key === 'Enter' })), key)
  // 表のマス目
  await app.manuscript.locator('table').first().getByRole('cell', { name: 'いいえ' }).click()
  const cell = page.getByRole('textbox', { name: '2行 3列' })
  await settle()
  await expect(cell).toBeFocused()
  await page.keyboard.press('Escape')
  // メモ
  await app.select('少しずつ離れていく')
  await app.bubble('メモ').click()
  const note = page.getByRole('textbox', { name: '新しいメモ' })
  await note.fill('書きかけ')
  await settle()
  await settle('Escape')
  await expect(note).toBeFocused()
  await page.keyboard.press('Meta+Enter')
  await expect(note).toBeHidden()
  // 記号の検索。先頭の記号が入ってしまわない
  await page.evaluate(() => void window.__desk!.drawFigure())
  await page.locator('.figure-starts button').first().click()
  await page.keyboard.press('s')
  const search = page.getByRole('searchbox', { name: '記号を検索' }).or(page.getByLabel('記号を検索'))
  await search.fill('本')
  await settle()
  await expect(search).toBeVisible()
  await expect(search).toHaveValue('本')
})

/** メニューバーから選ぶと、変換の途中でも章や列が替わる。打ちかけの読みは、打っていた章にだけ残る。 */
const MOVES: [string, boolean, (page: Page) => Promise<unknown>][] = [
  ['ほかの章へ移る', false, (page) => page.evaluate((p) => window.__desk!.open(p), 'index.qmd')],
  ['左の章へ移る', true, (page) => page.evaluate((p) => window.__desk!.open(p), TIME)],
  ['右の章を替える', true, (page) => page.evaluate((p) => window.__desk!.putBeside(p), 'index.qmd')],
  ['左右を入れ替える', true, (page) => page.evaluate(() => window.__desk!.swapBeside())],
  ['資料を開く', true, (page) => page.locator('.bar').getByRole('button', { name: '資料', exact: true }).evaluate((b: HTMLElement) => b.click())],
  ['2分割を閉じる', true, (page) => page.locator('.split-pane > header').getByRole('button', { name: '閉じる' }).evaluate((b: HTMLElement) => b.click())],
]
for (const [name, split, move] of MOVES)
  test(`変換の途中で${name}と、読みは打っていた章に残る`, async ({ app, page }) => {
    const here = split ? CONSENSUS : TIME
    if (split) {
      await page.keyboard.press('Meta+5')
      await expect(page.getByRole('textbox', { name: '右の章' })).toContainText('合意とは')
      await app.caretAfter('選んだ値は後から変わらない．', '.split-pane .manuscript')
      await page.waitForTimeout(100)
    } else await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
    const cdp = await page.context().newCDPSession(page)
    const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    for (const text of ['へ', 'へい', 'へいか']) await compose(text)
    expect(await page.evaluate(() => window.__desk!.view.composing)).toBe(true)
    await move(page)
    await page.waitForTimeout(300)
    await page.keyboard.type('続き')
    await app.save()
    const texts: Record<string, string> = Object.fromEntries(await Promise.all([TIME, CONSENSUS, 'index.qmd'].map(async (p) => [p, (await app.read(p))!])))
    for (const [path, text] of Object.entries(texts)) expect(text.split('へいか').length - 1, path).toBe(path === here ? 1 : 0)
    // 続きは、いまカーソルのある章に、1度だけ入る。
    const now = await page.evaluate(() => window.__desk!.path)
    for (const [path, text] of Object.entries(texts)) expect(text.split('続き').length - 1, path).toBe(path === now ? 1 : 0)
    // 画面と中身も同じ。
    expect(await page.evaluate(() => window.__desk!.columns.every((c) => c.editor.state.doc.eq(window.__desk!.project.chapter(c.path).doc) && c.editor.view.dom.textContent!.includes('へいか') === c.editor.state.doc.textContent.includes('へいか')))).toBe(true)
  })
