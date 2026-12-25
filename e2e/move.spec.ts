import type { Page } from '@playwright/test'
import { CONSENSUS, expect, test, TIME, type App } from './app'

test('節を別の章へ移すと、メモと論理関係も付いていき、元に戻せる', async ({ app, page }) => {
  await app.select('少しずつ離れていく')
  await page.keyboard.press('Meta+Shift+m')
  await page.keyboard.type('計測の値を足す')
  await page.keyboard.press('Meta+Enter')
  await page.evaluate(
    ([time, consensus]) => {
      const { project } = window.__desk!
      const find = (file: string, text: string) => project.chapter(file).doc.children.find((n) => n.type.name === 'paragraph' && n.textContent.includes(text))!.attrs.bid as string
      const first = project.chapter(consensus).doc.children.find((n) => n.type.name === 'paragraph')!.attrs.bid as string
      project.addEdge({ file: time, block: find(time, '少しずつ離れていく') }, { file: consensus, block: first })
    },
    [TIME, CONSENSUS],
  )
  await app.save()
  const before = { time: await app.read(TIME), consensus: await app.read(CONSENSUS), logic: await app.read('.fude/logic.json') }
  await app.row(/時計はずれる/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '別の章へ移動…' }).click()
  const dialog = page.getByRole('dialog', { name: '別の章へ移動' })
  await dialog.getByLabel('移動先の章').selectOption(CONSENSUS)
  await dialog.getByRole('button', { name: '移動' }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
  await expect(app.manuscript).toContainText('少しずつ離れていく．')
  await expect(page.locator('.memo', { hasText: '計測の値を足す' })).toBeVisible()
  await app.save()
  expect(await app.read(TIME)).not.toContain('時計はずれる')
  expect(await app.read(CONSENSUS)).toContain('時計はずれる')
  expect(await app.read(`.fude/${CONSENSUS}.json`)).toContain('計測の値を足す')
  expect((await app.read(`.fude/${TIME}.json`)) ?? '').not.toContain('計測の値を足す')
  expect(JSON.parse((await app.read('.fude/logic.json'))!).edges[0].from.file).toBe(CONSENSUS)

  await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await app.save()
  expect(await app.read(TIME)).toBe(before.time)
  expect(await app.read(CONSENSUS)).toBe(before.consensus)
  expect(await app.read('.fude/logic.json')).toBe(before.logic)
  await expect(page.locator('.memo', { hasText: '計測の値を足す' })).toBeVisible()
})

test('長い章を、途中から新しい章にする', async ({ app, page }) => {
  const before = await app.read(TIME)
  await app.row(/先行関係/).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'ここから新しい章にする…' }).click()
  const dialog = page.getByRole('dialog', { name: 'ここから新しい章にする' })
  await expect(dialog.getByLabel('ファイル名')).toHaveValue('time-2')
  await dialog.getByRole('button', { name: '新しい章にする' }).click()
  await expect(dialog).toBeHidden()
  await expect(app.manuscript.locator('h1')).toContainText('先行関係')
  await app.save()
  const made = (await app.read('chapters/time-2.qmd'))!
  expect(made).toMatch(/^# 先行関係/)
  expect(made.match(/^# /gm)).toHaveLength(1)
  expect(await app.read(TIME)).not.toContain('## 先行関係')
  expect(await app.read('_quarto.yml')).toMatch(/time\.qmd\n.*time-2\.qmd/)
  await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  expect(await app.read('_quarto.yml')).not.toContain('time-2')
})

const move = async (app: App, page: Page) => {
  await app.row(/時計はずれる/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '別の章へ移動…' }).click()
  const dialog = page.getByRole('dialog', { name: '別の章へ移動' })
  await dialog.getByLabel('移動先の章').selectOption(CONSENSUS)
  await dialog.getByRole('button', { name: '移動' }).click()
  await expect(dialog).toBeHidden()
}
const both = async (app: App) => {
  await app.save()
  return [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
}

test('移した直後の ⌘Z は、両方の章を戻す', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('追記．')
  const before = await both(app)
  await move(app, page)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe(TIME)
  expect(await both(app)).toEqual(before)
  // もう一度押せば、移す前に書いた分が戻る
  await app.manuscript.locator('h1').click()
  await page.keyboard.press('Meta+z')
  expect((await both(app))[0]).not.toContain('追記．')
})

test('移してから手を入れたら、節は消えず、書き足したメモも残る', async ({ app, page }) => {
  const count = (texts: string[]) => texts.join('\n').split('## 時計はずれる').length - 1
  await move(app, page)
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.type('あとから．')
  await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await expect(page.locator('.toast')).toContainText('元に戻せませんでした')
  expect(count(await both(app))).toBe(1)
  // 書き足した分を ⌘Z で消せば、次の ⌘Z で移動が戻る。そのあいだに付けたメモは残る。
  await page.keyboard.press('Meta+z')
  await app.note('少しずつ離れていく', '移したあとのメモ')
  await app.manuscript.locator('p', { hasText: '少しずつ離れていく' }).click()
  await page.keyboard.press('Meta+z')
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe(TIME)
  const after = await both(app)
  expect(count(after)).toBe(1)
  expect(after[0]).toContain('## 時計はずれる')
  expect(await app.read(`.fude/${TIME}.json`)).toContain('移したあとのメモ')
})
