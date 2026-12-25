import { expect, test, TIME } from './app'

const META = `.fude/${TIME}.json`

test('文の一部を原稿から外し、メモに残して、元に戻す', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  const before = (await app.read(TIME))!
  await app.select('そのため，2台の計算機の時計は，合わせた直後から少しずつ離れていく．')
  await app.more('原稿から外してメモに残す')
  await expect(page.locator('.memo', { hasText: 'そのため，2台の計算機の時計は' })).toBeVisible()
  await expect(app.manuscript).not.toContainText('合わせた直後から少しずつ')
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace(/そのため，2台の[^．]*．\n?/, ''))
  await page.getByRole('button', { name: '元に戻す' }).click()
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  await expect(page.locator('.memo', { hasText: 'そのため，2台の計算機の時計は' })).toHaveCount(0)
})

test('段落をまるごと外すと、空の段落を残さず、書式も数式も失わない', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  const before = (await app.read(TIME))!
  await app.manuscript.locator('p', { hasText: '水晶発振器の周波数は' }).click({ clickCount: 3 })
  await app.more('原稿から外してメモに残す')
  await app.save()
  const after = (await app.read(TIME))!
  expect(after).not.toContain('水晶発振器')
  expect(after).not.toMatch(/\n{3,}/)
  const note = (await app.json(META)).notes.at(-1)
  expect(note.body).toContain('$\\rho$')
  expect(before.replace(/\n(?!\n)/g, '')).toContain(note.body.replace(/\n/g, ''))
  // 続きを書いてから戻しても、書いた分は消えない
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.type('追記．')
  await page.getByRole('button', { name: '元に戻す' }).click()
  await app.save()
  const back = (await app.read(TIME))!
  expect(back).toContain('追記．')
  expect(back).toContain('水晶発振器')
})
