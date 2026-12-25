import { CONSENSUS, expect, test, TIME } from './app'

// 名前には「書いた節」などの状態が付く。
const SECTIONS = [/節 時計はずれる$/, /節 先行関係$/, /節 Lamportクロック$/]

test('本全体の章が並び、いまの章は段落の冒頭まで開いている', async ({ app, page }) => {
  await expect(app.row(/時間と順序/)).toBeVisible()
  await expect(app.row(/合意/)).toBeVisible()
  await expect(app.row(SECTIONS[0])).toBeVisible()
  await expect(app.row(/^NTPは時計を合わせるための手順である．$/)).toBeVisible()
  // ほかの章も、移らずに開ける。
  await app.row(/合意/).locator('.chev').click()
  await expect(app.row(/^合意とは，/)).toBeVisible()
  await expect(app.manuscript).toContainText('分散システムには')
  // 深さを変える。
  await app.depth('節まで')
  await expect(app.row(/^NTPは/)).toBeHidden()
  await expect(app.row(SECTIONS[2])).toBeVisible()
  await app.depth('章のみ')
  await expect(app.row(SECTIONS[2])).toBeHidden()
  await app.depth('現在の章だけ展開')
  await app.caretAfter('時刻を使わずに')
  await expect(app.tree.locator('.is-here')).toHaveText('先行関係')
  await expect(page.locator('.crumb')).toContainText('時間と順序')
})

test('項目を押すと、その段落へ行く。ほかの章へも行けて、戻れる', async ({ app, page }) => {
  await app.row(/逆は成り立たない/).click()
  await expect(app.paragraph('逆は成り立たない')).toBeInViewport()
  await app.row(/合意/).locator('.chev').click()
  await app.row(/^合意とは，/).click()
  await expect(app.paragraph('合意とは，')).toBeInViewport()
  await app.bar('戻る').click()
  await expect(app.manuscript).toContainText('分散システムには')
  await app.bar('進む').click()
  await expect(app.manuscript).toContainText('合意とは，')
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
})

test('⌘P で本全体から探し、Enter でそこへ行って、すぐ書ける', async ({ app, page }) => {
  await page.keyboard.press('Meta+p')
  await expect(page.getByRole('textbox', { name: '見出しやメモを検索' })).toBeFocused()
  await page.keyboard.type('合意とは')
  await expect(app.tree.locator('mark').first()).toHaveText('合意とは')
  await page.keyboard.press('Enter')
  await expect(app.paragraph('合意とは，')).toBeInViewport()
  await page.keyboard.type('頭．')
  await expect(app.paragraph('合意とは，')).toContainText('頭．合意とは，')
})

test('節を引いて動かすと、中の段落も一緒に動く', async ({ app, page }) => {
  await app.depth('節まで')
  const sections = app.tree.locator('.row.section')
  await app.row(/合意/).locator('.chev').click()
  const names = async () => (await sections.allTextContents()).filter((t) => ['時計はずれる', '先行関係', 'Lamportクロック'].includes(t))
  await app.row(SECTIONS[2]).dragTo(app.row(SECTIONS[0]))
  await expect.poll(names).toEqual(['Lamportクロック', '時計はずれる', '先行関係'])
  await app.save()
  const text = (await app.read(TIME))!
  expect(text.indexOf('## Lamportクロック')).toBeLessThan(text.indexOf('## 時計はずれる'))
  expect(text.indexOf('def merge')).toBeLessThan(text.indexOf('## 時計はずれる'))
  await page.keyboard.press('Meta+z')
  await expect.poll(names).toEqual(['時計はずれる', '先行関係', 'Lamportクロック'])
})

test('キーで段落を入れ替え、見出しの深さを変える', async ({ app, page }) => {
  await app.row(/^NTPは/).click()
  await app.tree.focus()
  await page.keyboard.press('Alt+ArrowUp')
  await app.save()
  let text = (await app.read(TIME))!
  expect(text.indexOf('NTPは')).toBeLessThan(text.indexOf('水晶発振器'))
  await app.row(SECTIONS[1]).click()
  await app.tree.focus()
  await page.keyboard.press('Tab')
  await app.save()
  text = (await app.read(TIME))!
  expect(text).toContain('### 先行関係 {#sec-hb}')
})

test('未執筆の節のみを出せる', async ({ app, page }) => {
  await page.getByRole('button', { name: /執筆済み/ }).click()
  await expect(app.tree.locator('.row.is-written')).toHaveCount(0)
  await page.getByRole('button', { name: 'すべて表示' }).click()
  await expect(app.row(SECTIONS[0])).toBeVisible()
})
