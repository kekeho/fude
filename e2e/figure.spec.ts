import { expect, test, TIME } from './app'

test('時空図を描いて原稿に入れ、あとから直す', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/zu')
  await page.getByRole('listbox', { name: '挿入' }).getByRole('option', { name: '図を描く' }).click()
  const editor = page.getByRole('region', { name: '図の編集' })
  await editor.getByRole('button', { name: '時空図' }).click()
  const board = editor.getByRole('application', { name: '図' })
  await expect(board.locator('[data-id]')).toHaveCount(9)

  // 線の上で引くと、送信と受信のイベントと矢印ができる
  const line = async (id: string) => (await board.locator(`[data-id="${id}"] .grab rect`).first().boundingBox())!
  const [p1, p3] = [await line('p1'), await line('p3')]
  await editor.getByRole('button', { name: '矢印', exact: true }).click()
  await app.drag({ x: p1.x + p1.width * 0.7, y: p1.y + p1.height / 2 }, { x: p3.x + p3.width * 0.85, y: p3.y + p3.height / 2 })
  await expect(board.locator('[data-id]')).toHaveCount(12)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // 因果の順から、番号を付ける
  await editor.getByRole('button', { name: 'ベクタークロック' }).click()
  await expect(board.locator('svg').first()).toContainText('(1,2,1)')

  await editor.getByRole('textbox', { name: 'ファイル名' }).fill('messages')
  await editor.getByRole('button', { name: '原稿に挿入' }).click()
  await expect(editor).toBeHidden()
  // 続けて説明を書ける
  await expect(app.manuscript).toBeFocused()
  await page.keyboard.type('3つのプロセス．')
  await app.save()
  expect(await app.read(TIME)).toContain('\n![3つのプロセス．](../figures/messages.svg){#fig-messages}\n')
  const svg = (await app.read('figures/messages.svg'))!
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="/)

  // 描いた図は、原稿からまた開ける
  const figure = app.manuscript.locator('figure', { hasText: '3つのプロセス' })
  await expect.poll(() => figure.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await figure.locator('img').dblclick()
  await expect(board.locator('[data-id]')).toHaveCount(12)
  // 開いたときのダブルクリックと、続けて数えられないようにする
  await page.waitForTimeout(700)
  await board.locator('[data-id="m1"] .grab').first().click()
  await page.keyboard.press('Enter')
  await expect(editor.getByRole('textbox', { name: 'ラベル', exact: true }).first()).toBeFocused()
  await page.keyboard.type('送信')
  await page.keyboard.press('Enter')
  await expect(board.locator('svg').first()).toContainText('送信')
  await editor.getByRole('button', { name: '完了' }).click()
  await expect(editor).toBeHidden()
  expect(await app.read('figures/messages.svg')).toContain('>送信</text>')
})

test('箱を矢印でつなぎ、動かし、取り消す。ほかの SVG は編集しない', async ({ app, page }) => {
  // ほかの道具で作った図には、編集の入り口を出さない
  await expect(app.manuscript.locator('figure').first().getByRole('button', { name: '図を編集' })).toBeHidden()
  await page.evaluate(() => void window.__desk!.drawFigure())
  const editor = page.getByRole('region', { name: '図の編集' })
  await editor.getByRole('button', { name: '白紙' }).click()
  const board = editor.getByRole('application', { name: '図' })
  const box = (await board.boundingBox())!
  const at = (x: number, y: number) => ({ x: box.x + box.width * x, y: box.y + box.height * y })
  // 白紙からは、図形の道具で始まる
  await page.mouse.click(at(0.25, 0.5).x, at(0.25, 0.5).y)
  await page.keyboard.type('甲')
  await page.keyboard.press('Enter')
  await page.keyboard.press('r')
  await page.mouse.click(at(0.7, 0.5).x, at(0.7, 0.5).y)
  await page.keyboard.type('乙')
  await page.keyboard.press('Enter')
  await page.keyboard.press('a')
  await app.drag(at(0.25, 0.5), at(0.7, 0.5))
  await expect(board.locator('[data-id]')).toHaveCount(3)
  await page.keyboard.press('v')
  const path = () => board.locator('[data-id]').last().locator('path').first().getAttribute('d')
  const before = await path()
  await app.drag(at(0.7, 0.5), at(0.7, 0.8))
  // 箱を動かすと、矢印も付いてくる
  expect(await path()).not.toBe(before)
  await page.keyboard.press('Meta+z')
  expect(await path()).toBe(before)
  await page.keyboard.press('Meta+z')
  await expect(board.locator('[data-id]')).toHaveCount(2)

  // 途中で章を移っても、描きかけは残る
  await app.row(/合意/).click()
  await expect(editor).toBeHidden()
  await page.evaluate(() => void window.__desk!.drawFigure())
  await expect(board.locator('[data-id]')).toHaveCount(2)
  page.on('dialog', (d) => void d.accept())
  await editor.getByRole('button', { name: 'キャンセル' }).click()
  await expect(editor).toBeHidden()
})

test('記号を検索して置き、形を選び直す', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => void window.__desk!.drawFigure())
  const editor = page.getByRole('region', { name: '図の編集' })
  await editor.getByRole('button', { name: '白紙' }).click()
  const board = editor.getByRole('application', { name: '図' })
  const box = (await board.boundingBox())!
  await editor.getByRole('button', { name: '記号', exact: true }).click()
  const drawer = editor.getByRole('dialog', { name: '記号' })
  // 検索の欄に入れた文字は、道具の切り替えにならない
  await page.keyboard.type('rocket')
  await expect(drawer.getByRole('button')).toHaveText(['ロケット'])
  await page.keyboard.press('Enter')
  await expect(drawer).toBeHidden()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.type('打ち上げ')
  await page.keyboard.press('Enter')
  await expect(board.locator('[data-id]')).toHaveCount(1)
  await expect(board.locator('[data-id] text')).toHaveText('打ち上げ')
  const shape = () => page.evaluate(() => (window.__desk as never as { drawing: { store: { figure: { items: { shape: string }[] } } } }).drawing.store.figure.items[0].shape)
  expect(await shape()).toBe('rocket')

  await editor.getByRole('button', { name: '形: ロケット' }).click()
  await editor.getByRole('dialog', { name: '記号' }).getByRole('button', { name: '雲' }).click()
  expect(await shape()).toBe('cloud')
  await editor.getByRole('button', { name: '形: 雲' }).click()
  await page.keyboard.press('Escape')
  await expect(editor.getByRole('dialog', { name: '記号' })).toBeHidden()
  await expect(editor).toBeVisible()
})

test('動かすと、ほかの図形の端や間隔にそろう', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => void window.__desk!.drawFigure())
  const editor = page.getByRole('region', { name: '図の編集' })
  await editor.getByRole('button', { name: '白紙' }).click()
  const at = (id: string) =>
    page.evaluate((id) => {
      const s = (window.__desk as never as { drawing: { store: { figure: { items: { id: string; x: number; y: number }[] } } } }).drawing.store
      const { x, y } = s.figure.items.find((i) => i.id === id)!
      return [x, y]
    }, id)
  await page.evaluate(() => {
    const s = (window.__desk as never as { drawing: { store: { set: (f: unknown) => void } } }).drawing.store
    const box = (id: string, x: number, y: number) => ({ id, kind: 'box', shape: 'rect', label: '', x, y, w: 90, h: 50 })
    s.set({ v: 1, items: [box('a', 3, 11), box('b', 130, 11), box('c', 300, 90)] })
  })
  await page.keyboard.press('v')
  const board = editor.getByRole('application', { name: '図' })
  const c = (await board.locator('[data-id=c]').boundingBox())!
  const k = (await board.locator('[data-id=b]').boundingBox())!.x - (await board.locator('[data-id=a]').boundingBox())!.x
  const unit = k / 127
  const from = { x: c.x + c.width / 2, y: c.y + c.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  // 右どなりの、同じ高さ・同じ間隔の少し手前まで
  await page.mouse.move(from.x - 40 * unit, from.y - 76 * unit, { steps: 6 })
  await expect(board.locator('.guide').first()).toBeAttached()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await page.mouse.up()
  // マス目（8）には乗らない位置でも、相手にそろう
  expect(await at('c')).toEqual([257, 11])
  await expect(board.locator('.guide')).toHaveCount(0)
})

test('図形をコピーして、別の図にも貼り付ける', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  const editor = page.getByRole('region', { name: '図の編集' })
  const board = editor.getByRole('application', { name: '図' })
  page.on('dialog', (d) => void d.accept())
  await page.evaluate(() => void window.__desk!.drawFigure())
  await editor.getByRole('button', { name: 'フローチャート' }).click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Meta+c')
  await page.keyboard.press('Meta+v')
  await expect(board.locator('[data-id]')).toHaveCount(16)
  await page.keyboard.press('Meta+z')
  await expect(board.locator('[data-id]')).toHaveCount(8)
  await editor.getByRole('button', { name: 'キャンセル' }).click()
  await page.evaluate(() => void window.__desk!.drawFigure())
  await editor.getByRole('button', { name: '白紙' }).click()
  await page.keyboard.press('Meta+v')
  await expect(board.locator('[data-id]')).toHaveCount(8)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('s')
  await expect(editor.getByRole('dialog', { name: '記号' })).toBeVisible()
})

test('図形・矢印・テキストをダブルクリックしてラベルを編集できる', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => void window.__desk!.drawFigure())
  const editor = page.getByRole('region', { name: '図の編集' })
  await editor.getByRole('button', { name: '白紙' }).click()
  const board = editor.getByRole('application', { name: '図' })
  await page.evaluate(() => {
    const s = (window.__desk as never as { drawing: { store: { set: (f: unknown) => void } } }).drawing.store
    s.set({
      v: 1,
      items: [
        { id: 'b1', kind: 'box', shape: 'rect', label: '箱A', x: 60, y: 80, w: 112, h: 48 },
        { id: 'b2', kind: 'box', shape: 'rect', label: '箱B', x: 300, y: 80, w: 112, h: 48 },
        { id: 'l1', kind: 'link', from: { on: 'b1', x: 116, y: 104 }, to: { on: 'b2', x: 356, y: 104 }, label: '矢印', head: 'end' },
        { id: 't1', kind: 'text', label: '注釈', x: 200, y: 200 },
      ],
    })
  })
  await page.keyboard.press('v')
  const field = board.locator('textarea.label-field')
  const dblclickItem = async (id: string) => {
    const r = (await board.locator(`[data-id="${id}"]`).boundingBox())!
    await page.mouse.dblclick(r.x + r.width / 2, r.y + r.height / 2)
  }

  // 図形（箱）をダブルクリックで編集
  await dblclickItem('b1')
  await expect(field).toBeVisible()
  await expect(field).toBeFocused()
  await page.keyboard.type('変更後の箱')
  await page.keyboard.press('Enter')
  await expect(field).toBeHidden()
  await expect(board.locator('[data-id="b1"]')).toContainText('変更後の箱')

  // 矢印（中央付近）をダブルクリックで編集
  await dblclickItem('l1')
  await expect(field).toBeVisible()
  await expect(field).toBeFocused()
  await page.keyboard.type('送信')
  await page.keyboard.press('Enter')
  await expect(field).toBeHidden()
  await expect(board.locator('[data-id="l1"]')).toContainText('送信')

  // テキストをダブルクリックで編集
  await dblclickItem('t1')
  await expect(field).toBeVisible()
  await expect(field).toBeFocused()
  await page.keyboard.type('メモ')
  await page.keyboard.press('Enter')
  await expect(field).toBeHidden()
  await expect(board.locator('[data-id="t1"]')).toContainText('メモ')

  // 何もない背景をダブルクリックしてもラベル欄は開かない
  const box = (await board.boundingBox())!
  await page.mouse.dblclick(box.x + 20, box.y + 20)
  await expect(field).toBeHidden()

  // 拡大ボタンを連続クリック（ダブルクリック）してもラベル欄は開かない
  const b1 = (await board.locator('[data-id="b1"]').boundingBox())!
  await page.mouse.click(b1.x + b1.width / 2, b1.y + b1.height / 2)
  await board.getByRole('button', { name: '拡大' }).dblclick()
  await expect(field).toBeHidden()
})
