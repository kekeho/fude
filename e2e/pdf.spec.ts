import { expect, test, TIME } from './app'

test('PDF を拡大し、中を探し、ページを移り、引用を入れる', async ({ app, page }) => {
  await app.caretAfter('少しずつ離れていく．')
  await app.bar('資料').click()
  const pane = app.pane('資料')
  // 全部の PDF から探して、そのページを開く
  const all = pane.getByRole('textbox', { name: 'すべての PDF を検索' })
  await all.fill('ばらつき')
  await all.press('Enter')
  const hits = pane.getByRole('list', { name: '検索結果' }).getByRole('listitem')
  await expect(hits.first()).toBeVisible()
  await hits.first().click()
  await expect(pane.getByRole('textbox', { name: 'PDF 内を検索' })).toHaveValue('ばらつき')
  await expect(pane.getByRole('status')).toHaveText(/^\d+\/\d+$/)
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('pdf-now')?.size)).toBe(1)

  const width = () => pane.locator('[data-page="1"]').evaluate((e) => e.getBoundingClientRect().width)
  const before = await width()
  await pane.getByRole('button', { name: '拡大' }).click()
  await expect.poll(width).toBeGreaterThan(before * 1.2)
  await app.within('資料').catch(() => {})
  await pane.getByRole('button', { name: '125%' }).click()
  await expect.poll(width).toBeCloseTo(before, 0)

  // 題の分かる文献があれば、その引用を入れる
  await page.evaluate(() => window.__desk!.project.addReference('@misc{clocks,\n  author = {Doe, Jane},\n  title = {T},\n  pages = {11--200},\n  year = {2020},\n}'))
  await pane.getByRole('button', { name: 'Doe 2020 を引用' }).click()
  await app.save()
  expect(await app.read(TIME)).toContain('少しずつ離れていく．[@clocks]')
})
