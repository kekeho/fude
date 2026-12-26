import { expect, test, TIME } from './app'

test('/ 単体では科学項目を出さず、検索語を打つと化学式と単位付きの数値を入れて表示できる (#35, #36, #39)', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  // 通常の `/` メニューには科学専用項目を出さない
  await expect(page.getByRole('option', { name: '見出し', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: '化学式' })).toHaveCount(0)
  await expect(page.getByRole('option', { name: '単位付きの数値' })).toHaveCount(0)

  // ローマ字で検索すると現れる
  await page.keyboard.type('kagaku')
  await page.getByRole('option', { name: '化学式' }).click()
  const field = page.getByRole('textbox', { name: '数式' })
  await expect(field).toHaveValue('\\ce{}')
  await field.fill('\\ce{2H2 + O2 -> 2H2O}')
  await page.getByRole('button', { name: /完了/ }).click()

  await expect(page.locator('.math-block .katex').last()).toBeVisible()
  await expect(page.locator('.math-block .broken')).toHaveCount(0)

  await app.save()
  expect(await app.read(TIME)).toContain('\\ce{2H2 + O2 -> 2H2O}')

  // 単位付きの数値
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/tani')
  await page.getByRole('option', { name: '単位付きの数値' }).click()
  const field2 = page.getByRole('textbox', { name: '数式' })
  await expect(field2).toHaveValue('\\qty{}{}')
  await field2.fill('\\qty{9.8}{\\meter\\per\\second\\squared}')
  await page.getByRole('button', { name: /完了/ }).click()

  await expect(page.locator('.math-block .broken')).toHaveCount(0)
  await app.save()
  expect(await app.read(TIME)).toContain('\\qty{9.8}{\\meter\\per\\second\\squared}')
})

test('表のセル結合と表の注をインラインで編集でき、生 HTML にならず表として保たれる (#43)', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/hyou')
  await page.getByRole('option', { name: '表', exact: true }).click()

  const cell = page.locator('.cell-field')
  await cell.fill('物質')
  await page.keyboard.press('Tab')
  await cell.fill('温度')

  // 「セル…」メニューから右のセルと結合
  await page.getByRole('button', { name: 'セル…' }).click()
  await page.getByRole('menuitem', { name: '右のセルと結合' }).click()

  // 画面上に生 HTML ではなく実物の結合表が表示され続ける
  await expect(app.manuscript.locator('th[colspan="2"]')).toBeVisible()

  // 「セル…」メニューから表の注をインライン追加（prompt() は出ない）
  await page.getByRole('button', { name: 'セル…' }).click()
  await page.getByRole('menuitem', { name: '表の注を追加' }).click()
  const noteInput = page.getByRole('textbox', { name: '表の注 a' })
  await expect(noteInput).toBeFocused()
  await noteInput.fill('標準圧力での値')
  await page.keyboard.press('Enter')

  // 表を閉じても結合表と注が表示され、別セルをクリックして再編集できる
  await page.keyboard.press('Escape')
  await expect(app.manuscript.locator('.table-notes')).toContainText('標準圧力での値')
  await app.manuscript.locator('td[data-row="1"][data-col="0"]').first().click()
  await expect(page.locator('.cell-field')).toBeVisible()
  await page.locator('.cell-field').fill('水')
  await page.keyboard.press('Escape')

  await app.save()
  const saved = (await app.read(TIME))!
  expect(saved).toContain('colspan="2"')
  expect(saved).toContain('標準圧力での値')
})

test('校正パネルの記号一覧で Enter 追加・見送りトグル・巻末ページ登録と表示ができる (#45)', async ({ app }) => {
  await app.bar('校正').click()
  const pane = app.pane('校正')
  await pane.getByRole('button', { name: /^記号一覧/ }).click()

  await pane.getByPlaceholder('記号').fill('k')
  await pane.getByPlaceholder('意味').fill('波数')
  await pane.getByPlaceholder('単位').fill('m^{-1}')
  await pane.getByPlaceholder('単位').press('Enter')

  await pane.getByPlaceholder('記号').fill('k')
  await pane.getByPlaceholder('意味').fill('ボルツマン定数')
  await pane.getByPlaceholder('単位').fill('J/K')
  await pane.getByRole('button', { name: '追加', exact: true }).click()

  await expect(pane.getByRole('button', { name: '記号一覧 2件' })).toBeVisible()

  // 見送る ⇄ 見送りを解除 の双方向トグル
  await pane.getByRole('button', { name: '見送る' }).first().click()
  await expect(pane.getByRole('button', { name: '見送りを解除' })).toBeVisible()
  await pane.getByRole('button', { name: '見送りを解除' }).click()
  await expect(pane.getByRole('button', { name: '見送る' }).first()).toBeVisible()

  // 巻末ページ書き出しで _quarto.yml に自動登録され、ページを表示できる
  await pane.getByRole('button', { name: '記号一覧を書き出す' }).click()
  await expect.poll(() => app.read('symbols.qmd')).toContain('# 記号一覧 {.unnumbered}')
  expect(await app.read('_quarto.yml')).toContain('symbols.qmd')
  await pane.getByRole('button', { name: 'ページを表示' }).click()
  await expect(app.manuscript).toContainText('波数')
})
