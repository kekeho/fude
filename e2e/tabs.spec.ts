import { CONSENSUS, expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

const INDEX = 'index.qmd'
const RIGHT = '.split-pane .manuscript'
const left = (page: Page) => page.getByRole('tablist', { name: 'タブ', exact: true })
const right = (page: Page) => page.getByRole('tablist', { name: '右の列のタブ' })
/** 列に並ぶタブの章。出している章には * が付く。 */
const shown = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.leaves')].map((row) => [...row.querySelectorAll<HTMLElement>('.leaf')].map((l) => (l.classList.contains('is-on') ? '*' : '') + l.dataset.tab!.replace(/^chapters\/|\.qmd$/g, ''))))
const row = (page: Page, path: string) => page.locator(`[data-row="${path}"]`)
const path = (page: Page) => page.evaluate(() => window.__desk!.path)
const typed = async (page: Page, root = '.manuscript') => expect.poll(() => page.evaluate((root) => !!getSelection()?.anchorNode?.parentElement?.closest(root), root)).toBe(true)
const write = async (app: App, page: Page, after: string, text: string, root?: string) => {
  await app.caretAfter(after, root)
  await typed(page, root)
  await page.keyboard.type(text)
}

test('見ただけの章は入れ替わり、書き換えた章はタブに残る', async ({ app, page }) => {
  await expect.poll(() => shown(page)).toEqual([['*time']])
  await expect(left(page).getByRole('button')).toHaveCount(0) // 最後の1つは閉じられない
  await row(page, CONSENSUS).click()
  await expect.poll(() => shown(page)).toEqual([['*consensus']])
  await write(app, page, '選んだ値は後から変わらない．', '書いた．')
  await row(page, TIME).click()
  await row(page, INDEX).click()
  await expect.poll(() => shown(page)).toEqual([['consensus', '*index']])
  // ⌘クリックは、いまのタブを残したまま開く
  await row(page, TIME).click({ modifiers: ['Meta'] })
  await expect.poll(() => shown(page)).toEqual([['consensus', 'index', '*time']])
  // タブを押しても、前と次のキーでも移れる
  await left(page).getByRole('tab', { name: '合意' }).click()
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.press('Meta+Shift+BracketRight')
  expect(await path(page)).toBe(INDEX)
  await page.keyboard.press('Control+Tab')
  expect(await path(page)).toBe(TIME)
  await page.keyboard.press('Control+Tab')
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.press('Control+Shift+Tab')
  expect(await path(page)).toBe(TIME)
  // 閉じても、書いたものと取り消しは残る
  await page.keyboard.press('Meta+w')
  await expect.poll(() => shown(page)).toEqual([['consensus', '*index']])
  await left(page).getByRole('button', { name: '合意のタブを閉じる' }).click()
  await expect.poll(() => shown(page)).toEqual([['*index']])
  await row(page, CONSENSUS).click()
  await expect(app.manuscript).toContainText('書いた．')
  await app.caretAfter('書いた．')
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).not.toContainText('書いた．')
})

test('+ から章を探して、新しいタブで開く', async ({ app, page }) => {
  await left(page).locator('..').getByRole('button', { name: '章をタブで開く' }).click()
  const box = page.getByRole('combobox', { name: '開く章を検索' })
  await expect(box).toBeFocused()
  await expect(page.getByRole('option')).toHaveCount(3)
  await expect(page.getByRole('option', { name: /時間と順序/ })).toContainText('開いています')
  await box.fill('合意')
  await expect(page.getByRole('option')).toHaveCount(1)
  // 矢印で選んでいる章が、読み上げソフトにも伝わる
  expect(await box.getAttribute('aria-activedescendant')).toBe(await page.getByRole('option', { selected: true }).getAttribute('id'))
  await page.keyboard.press('Enter')
  await expect(box).toBeHidden()
  await expect.poll(() => shown(page)).toEqual([['time', '*consensus']])
  // そのまま書ける。⌘T は、カーソルのある列で開く
  await expect(app.manuscript).toBeFocused()
  await page.keyboard.press('Meta+t')
  await expect(box).toBeFocused()
  await box.fill('ない章')
  await expect(page.getByText('該当する章はありません')).toBeVisible()
  await expect(box).not.toHaveAttribute('aria-activedescendant')
  // 使った Esc は、アプリの窓まで届かせない。Mac ではフルスクリーンが終わる
  await page.evaluate(() => {
    const w = window as unknown as { __stopped?: boolean }
    window.addEventListener('keydown', (e) => setTimeout(() => (w.__stopped = e.defaultPrevented)), { capture: true, once: true })
  })
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __stopped?: boolean }).__stopped)).toBe(true)
  await expect(box).toBeHidden()
  await expect(app.manuscript).toBeFocused()
})

test('左右の列がそれぞれのタブを持ち、同じ章は2つ開かない', async ({ app, page }) => {
  await row(page, INDEX).click({ modifiers: ['Meta'] })
  await row(page, TIME).click()
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toEqual([['*time', 'index'], ['*consensus']])
  // 右の + は、右で開く。左にタブのある章は、左へ移る
  await right(page).locator('..').getByRole('button', { name: '章をタブで開く' }).click()
  await page.getByRole('option', { name: /はじめに|まえがき|見本/ }).first().click()
  await expect.poll(() => shown(page)).toEqual([['time', '*index'], ['*consensus']])
  expect(await path(page)).toBe(INDEX)
  // 裏にあるタブを、右クリックから横の列へ
  await left(page).getByRole('tab', { name: '時間と順序' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '横の列に移動' }).click()
  await expect.poll(() => shown(page)).toEqual([['*index'], ['consensus', '*time']])
  expect(await path(page)).toBe(TIME)
  await write(app, page, '少しずつ離れていく．', '右で書く．', RIGHT)
  // アウトラインで選んだ章のタブが右にあれば、右に出る
  await left(page).getByRole('tab').click()
  await row(page, CONSENSUS).click()
  await expect.poll(() => shown(page)).toEqual([['*index'], ['*consensus', 'time']])
  expect(await path(page)).toBe(CONSENSUS)
  // ドラッグで左へ動かす。動かした章が、左に出る
  await right(page).getByRole('tab', { name: '時間と順序' }).dragTo(left(page).getByRole('tab'), { targetPosition: { x: 4, y: 10 } })
  await expect.poll(() => shown(page)).toEqual([['*time', 'index'], ['*consensus']])
  await expect(app.manuscript).toContainText('右で書く．')
  await app.save()
  expect(await app.read(TIME)).toContain('右で書く．')
  // 列の中でも並べ替えられる
  await left(page).getByRole('tab', { name: '時間と順序' }).dragTo(left(page).getByRole('tab').nth(1), { targetPosition: { x: 60, y: 10 } })
  await expect.poll(() => shown(page)).toEqual([['index', '*time'], ['*consensus']])
  // 右の最後のタブを閉じると、列がなくなる
  await right(page).getByRole('button', { name: '合意のタブを閉じる' }).click()
  await expect(right(page)).toBeHidden()
  await expect.poll(() => shown(page)).toEqual([['index', '*time']])
})

test('タブを原稿の右側へ引くと、左右に分かれる。もう片方の列へも引ける', async ({ app, page }) => {
  await row(page, CONSENSUS).click({ modifiers: ['Meta'] })
  await expect.poll(() => shown(page)).toEqual([['time', '*consensus']])
  const work = page.locator('.work')
  const pull = async (title: string, x: number, y = 0.5) => {
    const box = (await work.boundingBox())!
    await page.getByRole('tab', { name: title }).hover()
    await page.mouse.down()
    const at = [box.x + box.width * x, box.y + box.height * y] as const
    await page.mouse.move(at[0] - 40, at[1], { steps: 4 })
    await expect(page.locator('.drop-seat')).toHaveCount(1)
    await page.mouse.move(...at, { steps: 4 })
  }
  // 左側に落としても、何も変わらない
  await pull('合意', 0.2)
  await expect(page.locator('.drop-seat > i')).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('.drop-seat')).toHaveCount(0)
  expect(await shown(page)).toEqual([['time', '*consensus']])
  // 右側では、出る所が分かり、落とすと、そのまま右に書ける
  await pull('合意', 0.8)
  await expect(page.locator('.drop-seat > i')).toHaveCount(1)
  await page.mouse.up()
  await expect.poll(() => shown(page)).toEqual([['*time'], ['*consensus']])
  await expect(page.locator('.drop-seat')).toHaveCount(0)
  await expect(page.locator(RIGHT)).toBeFocused()
  await write(app, page, '選んだ値は後から変わらない．', '引いて書いた．', RIGHT)
  // もう片方の列の、原稿の上に落としても移る
  await row(page, INDEX).click({ modifiers: ['Meta'] })
  await expect.poll(() => shown(page)).toEqual([['*time'], ['consensus', '*index']])
  await pull('合意', 0.2)
  await page.mouse.up()
  await expect.poll(() => shown(page)).toEqual([['time', '*consensus'], ['*index']])
  await expect(app.manuscript).toContainText('引いて書いた．')
  // 1つだけのタブを引くと、同じ章を横に映す
  await page.keyboard.press('Meta+w')
  await page.keyboard.press('Meta+w')
  await expect.poll(() => shown(page)).toEqual([['*index']])
  await pull('はじめに', 0.8)
  await page.mouse.up()
  await expect(page.locator('.side-pane')).toContainText('はじめに')
  expect(await shown(page)).toEqual([['*index']])
})

test('左の最後のタブを閉じると、右の列が残る', async ({ app, page }) => {
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toEqual([['*time'], ['*consensus']])
  await write(app, page, '選んだ値は後から変わらない．', '右の文．', RIGHT)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.press('Meta+w')
  await expect.poll(() => shown(page)).toEqual([['*consensus']])
  await expect(app.manuscript).toContainText('右の文．')
  await app.caretAfter('右の文．')
  await page.keyboard.type('続き．')
  await app.save()
  expect(await app.read(CONSENSUS)).toContain('右の文．続き．')
  // 押し続けても、最後の章は閉じない
  await page.keyboard.press('Meta+w')
  await expect.poll(() => shown(page)).toEqual([['*consensus']])
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toHaveLength(2)
})

test('ほかの欄を開いているあいだに隠れた側の章を開いても、章が二重にならない', async ({ app, page }) => {
  await row(page, INDEX).click({ modifiers: ['Meta'] })
  await row(page, TIME).click()
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toEqual([['*time', 'index'], ['*consensus']])
  // 左で書きながら資料を開くと、右のタブが隠れる。その章を開くと、こちらに移る
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.press('Meta+1')
  await expect.poll(() => shown(page)).toEqual([['*time', 'index']])
  await page.evaluate((p) => window.__desk!.open(p), CONSENSUS)
  await expect.poll(() => shown(page)).toEqual([['time', '*consensus', 'index']])
  await page.keyboard.press('Meta+1')
  await expect(right(page)).toBeHidden()
  await expect.poll(() => shown(page)).toEqual([['time', '*consensus', 'index']])
  // 右で書きながら開くと、右のタブが残る
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toHaveLength(2)
  const before = await shown(page)
  await right(page).getByRole('tab', { selected: true }).click()
  await page.keyboard.press('Meta+1')
  await expect.poll(() => shown(page)).toEqual([before[1]])
  await page.keyboard.press('Meta+1')
  await expect.poll(() => shown(page)).toEqual(before)
  const all = (await shown(page)).flat().map((x) => x.replace('*', ''))
  expect(new Set(all).size).toBe(all.length)
})

test('開き直すと、タブと左右の章とカーソルのある列が戻る', async ({ app, page }) => {
  await row(page, INDEX).click({ modifiers: ['Meta'] })
  await row(page, TIME).click()
  await page.keyboard.press('Meta+5')
  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  await typed(page, RIGHT)
  await page.reload()
  await expect.poll(() => shown(page)).toEqual([['*time', 'index'], ['*consensus']])
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toEqual([['*time', 'index']])
  await page.reload()
  await expect.poll(() => shown(page)).toEqual([['*time', 'index']])
  await page.keyboard.press('Meta+5')
  await expect.poll(() => shown(page)).toEqual([['*time', 'index'], ['*consensus']])
})

test('Zen ではタブを隠し、表紙を開いているときの ⌘W は表紙を閉じる', async ({ app, page }) => {
  await row(page, INDEX).click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+.')
  await expect(left(page)).toBeHidden()
  await page.keyboard.press('Meta+.')
  await expect(left(page)).toBeVisible()
  await page.locator('.cover-row').click()
  await expect.poll(() => page.evaluate(() => window.__desk!.covering)).toBe(true)
  await page.keyboard.press('Meta+w')
  await expect.poll(() => page.evaluate(() => window.__desk!.covering)).toBe(false)
  await expect.poll(() => shown(page)).toEqual([['time', '*index']])
  await expect(app.manuscript).toBeVisible()
})
