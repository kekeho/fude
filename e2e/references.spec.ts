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

test('/ の文献メニューから題名で調べて、本の書き方で登録し、引用を入れる', async ({ app, page }) => {
  const asked: string[] = []
  await page.route('https://api.crossref.org/**', (r) => (asked.push(new URL(r.request().url()).searchParams.get('query.bibliographic')!), r.fulfill({ json: ANSWER })))
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('/')
  await page.getByRole('listbox', { name: '挿入' }).getByRole('option', { name: '文献' }).click()
  const picker = page.getByRole('dialog', { name: '文献を引用' })
  await expect(picker).toBeVisible()
  await page.keyboard.type('parliament')
  await expect(picker.getByRole('option')).toHaveCount(1)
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

test('@ は参照専用になり、/ の文献メニューから既存文献の選択と追加・一覧表示ができる', async ({ app, page }) => {
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('@')
  const refMenu = page.getByRole('listbox', { name: '参照' })
  await expect(refMenu).toBeVisible()
  // @ には文献や「文献を追加…」が混ざらない
  await expect(refMenu.getByRole('option', { name: /文献/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // 文中の / から「文献」を選ぶと、既存文献リスト + 追加メニューが出る
  await page.keyboard.press('Backspace')
  await page.keyboard.type('/')
  const inlineMenu = page.getByRole('listbox', { name: '挿入' })
  await expect(inlineMenu).toBeVisible()
  await inlineMenu.getByRole('option', { name: '文献' }).click()
  const picker = page.getByRole('dialog', { name: '文献を引用' })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('option').first()).toContainText('Lamport')
  await expect(picker.getByRole('option').last()).toContainText('文献を追加…')
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()

  // 行頭の / から「文献一覧を開く」を選べる
  await page.keyboard.press('Enter')
  await page.keyboard.type('/文献')
  await expect(inlineMenu.getByRole('option', { name: '文献', exact: true })).toBeVisible()
  await inlineMenu.getByRole('option', { name: /文献一覧を開く/ }).click()
  const pane = app.pane('資料')
  await expect(pane.getByRole('tab', { name: '文献', selected: true })).toBeVisible()
})

test('手入力で文献を追加し、絞り込みと引用ポップオーバーから開ける', async ({ app, page }) => {
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('/')
  await page.getByRole('listbox', { name: '挿入' }).getByRole('option', { name: '文献' }).click()
  await page.getByRole('dialog', { name: '文献を引用' }).getByRole('option', { name: '文献を追加…' }).click()
  const dialog = page.getByRole('dialog', { name: '文献を追加' })
  await dialog.getByRole('tab', { name: '手入力' }).click()
  await dialog.getByLabel('題名').fill('分散システムの設計')
  await dialog.getByLabel('著者').fill('山田太郎')
  await dialog.getByLabel('年').fill('2026')
  await dialog.getByLabel('出版社・サイト名').fill('技術評論社')
  await dialog.getByRole('button', { name: '追加' }).click()
  await expect(dialog).toBeHidden()
  await app.save()
  expect(await app.read('bib/references.bib')).toContain('title        = {分散システムの設計}')

  // 引用をクリックすると、ポップオーバーから「文献一覧」を開ける
  await app.paragraph('少しずつ離れていく').locator('.cite').last().click()
  const popover = page.locator('.float.field')
  await expect(popover).toContainText('分散システムの設計')
  await popover.getByRole('button', { name: '文献一覧' }).click()
  const pane = app.pane('資料')
  await expect(pane.getByRole('tab', { name: '文献', selected: true })).toBeVisible()
  await expect(pane.getByRole('button', { name: /分散システムの設計/ })).toHaveAttribute('aria-expanded', 'true')

  // 引用済み / 未引用で絞り込める
  await pane.getByRole('button', { name: '引用済み' }).click()
  await expect(pane.getByRole('button', { name: /分散システムの設計/ })).toBeVisible()
  await pane.getByRole('button', { name: /未引用/ }).click()
  await expect(pane.getByRole('button', { name: /分散システムの設計/ })).toHaveCount(0)
})
