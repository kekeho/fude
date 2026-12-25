import { expect, test, TIME } from './app'

const ANSWER = {
  message: {
    items: [
      { DOI: '10.1/other', type: 'journal-article', title: ['Lamport clocks'], author: [{ family: 'Plakal' }], issued: { 'date-parts': [[1998]] }, score: 40, 'is-referenced-by-count': 3 },
      { DOI: '10.1145/359545.359563', type: 'journal-article', title: ['Time, clocks, and the ordering of events in a distributed system'], author: [{ given: 'Leslie', family: 'Lamport' }], 'container-title': ['Communications of the ACM'], issued: { 'date-parts': [[1978, 7]] }, score: 30, 'is-referenced-by-count': 6000 },
      { DOI: '10.1/new', type: 'proceedings-article', title: ['The part-time parliament of CAP'], author: [{ given: 'Leslie', family: 'Lamport' }], 'container-title': ['Proceedings of X'], page: '1-9', issued: { 'date-parts': [[2001]] }, score: 30, 'is-referenced-by-count': 500 },
      { DOI: '10.1/peer', type: 'peer-review', title: ['Review'], author: [{ family: 'X' }], score: 50, 'is-referenced-by-count': 0 },
    ],
  },
}

test('@ から題名で調べて、本の書き方で登録し、引用を入れる', async ({ app, page }) => {
  const asked: string[] = []
  await page.route('https://api.crossref.org/**', (r) => (asked.push(new URL(r.request().url()).searchParams.get('query.bibliographic')!), r.fulfill({ json: ANSWER })))
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('@parliament')
  const menu = page.getByRole('listbox', { name: '参照と文献' })
  await expect(menu.getByRole('option')).toHaveCount(1)
  // 候補がないときの Enter は、改行のまま
  await expect(menu.getByRole('option', { selected: true })).toHaveCount(0)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: '文献を追加' })
  const list = dialog.getByRole('radio')
  await expect(list).toHaveCount(3)
  expect(asked.at(-1)).toBe('parliament')
  // よく引用されているものが上に来て、もうあるものには印が付く
  await expect(list.first()).toContainText('登録済み（lamport1978time）')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  const bib = (await app.read('bib/references.bib'))!
  expect(bib).toContain(`@inproceedings{lamport2001parttime,
  author       = {Lamport, Leslie},
  title        = {The part-time parliament of {CAP}},
  booktitle    = {Proceedings of X},
  pages        = {1--9},
  year         = {2001},
  doi          = {10.1/new},
}`)
  await app.save()
  expect(await app.read(TIME)).toContain('少しずつ離れていく．[@lamport2001parttime]')
})

test('一覧で引用箇所を見て、キーを替えると、本の中の引用も替わる', async ({ app, page }) => {
  await app.bar('資料').click()
  const pane = app.pane('資料')
  await pane.getByRole('tab', { name: '文献' }).click()
  await pane.getByRole('textbox', { name: '文献を絞り込む' }).fill('ordering 1978')
  const row = pane.getByRole('button', { name: /Lamport 1978/ })
  await expect(row).toContainText('引用')
  await row.click()
  await expect(pane.getByText('lamport1978time')).toBeVisible()
  await pane.getByRole('button', { name: '編集' }).click()
  const box = pane.getByRole('textbox', { name: 'BibTeX' })
  await box.fill((await box.inputValue()).replace('lamport1978time', 'lamport1978clocks'))
  await pane.getByRole('button', { name: '保存' }).click()
  await expect(box).toBeHidden()
  await app.within('資料')
  await app.save()
  expect(await app.read('bib/references.bib')).toContain('@article{lamport1978clocks,')
  const book = (await Promise.all((await page.evaluate(() => window.__desk!.project.order)).map((p) => app.read(p)))).join('\n')
  expect(book).toContain('@lamport1978clocks')
  expect(book).not.toContain('@lamport1978time')
})

test('BibTeX を貼って登録し、使っていない文献は消せる', async ({ app, page }) => {
  await app.bar('資料').click()
  const pane = app.pane('資料')
  await pane.getByRole('tab', { name: '文献' }).click()
  await pane.getByRole('button', { name: '文献を追加…' }).click()
  const dialog = page.getByRole('dialog', { name: '文献を追加' })
  await dialog.getByRole('textbox').fill('@book{x1,\n author={Kleppmann, Martin},\n title={Designing Data-Intensive Applications},\n year=2017}\n@misc{y1, title={Other}, author={A, B}, year={2020}}')
  await expect(dialog.getByRole('radio')).toHaveCount(2)
  await dialog.getByRole('button', { name: '2件を追加' }).click()
  await expect(dialog).toBeHidden()
  await pane.getByRole('textbox', { name: '文献を絞り込む' }).fill('kleppmann')
  await pane.getByRole('button', { name: /Kleppmann 2017/ }).click()
  await pane.getByRole('button', { name: '削除' }).click()
  await expect(pane.getByText('見つかりません。')).toBeVisible()
  expect(await app.read('bib/references.bib')).not.toContain('Kleppmann')
  await page.locator('.toast').getByRole('button', { name: '取り消す' }).click()
  await expect(pane.getByRole('button', { name: /Kleppmann 2017/ })).toBeVisible()
})
