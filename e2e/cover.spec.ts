import { expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

const items = (page: Page) => page.evaluate(() => window.__desk!.cover!.cover!.items.filter((n) => n.tag).map((n) => n.attrs['data-text'] ?? n.attrs['data-motif'] ?? n.tag))
const chosen = (page: Page) => page.evaluate(() => window.__desk!.cover!.picked.map((n) => n.attrs['data-text'] ?? n.attrs['data-motif'] ?? n.tag))
const attrs = (page: Page) => page.evaluate(() => window.__desk!.cover!.picked[0]?.attrs)
const saved = (page: Page) => expect.poll(() => page.evaluate(() => window.__desk!.cover!.status.kind)).toBe('saved')

/** 表紙の画面。座標は、紙の左上からの mm。 */
class Cover {
  constructor(readonly page: Page) {}
  get all() {
    return this.page.getByRole('region', { name: '表紙のデザイン' })
  }
  get panel() {
    return this.page.getByRole('complementary', { name: '選択項目の設定' })
  }
  get paper() {
    return this.page.getByRole('group', { name: '表紙', exact: true })
  }
  async at(x: number, y: number): Promise<[number, number]> {
    // 開いた直後は、紙の大きさが画面に合わせて決まるまで動く。
    let b = (await this.paper.boundingBox())!
    for (let same = 0; same < 3; ) {
      await this.page.waitForTimeout(16)
      const next = (await this.paper.boundingBox())!
      same = JSON.stringify(next) === JSON.stringify(b) ? same + 1 : 0
      b = next
    }
    const w = await this.page.evaluate(() => window.__desk!.cover!.cover!.width)
    return [b.x + (x * b.width) / w, b.y + (y * b.width) / w]
  }
  async click(x: number, y: number) {
    await this.page.mouse.click(...(await this.at(x, y)))
  }
  async drag(from: [number, number], to: [number, number]) {
    const [a, b] = [await this.at(...from), await this.at(...to)]
    await this.page.mouse.move(...a)
    await this.page.mouse.down()
    await this.page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    await this.page.mouse.move(...b)
    await this.page.mouse.up()
  }
  async start(name: string) {
    await this.page.locator('.side').getByRole('button', { name: '表紙', exact: true }).click()
    await this.all.getByRole('button', { name }).click()
    await expect(this.paper).toBeVisible()
  }
}
const cover = (app: App) => new Cover(app.page)

test('案を選ぶと題と著者が入っていて、文字を直して保存できる', async ({ app, page }) => {
  const c = cover(app)
  await page.locator('.side').getByRole('button', { name: '表紙', exact: true }).click()
  await expect(c.all.getByRole('heading', { name: '表紙をデザイン' })).toBeVisible()
  await expect(c.all.locator('.choices button')).toHaveCount(5)
  await c.all.getByRole('button', { name: '文字のみ' }).click()
  const [, title] = await items(page)
  await c.click(88, 72)
  await expect.poll(() => chosen(page)).toEqual([title])

  await c.panel.getByRole('textbox', { name: '文字', exact: true }).fill('第2版')
  await expect.poll(() => chosen(page)).toEqual(['第2版'])
  await c.panel.getByRole('spinbutton', { name: 'サイズ' }).or(c.panel.getByRole('textbox', { name: 'サイズ' })).fill('60')
  await page.keyboard.press('Enter')
  await saved(page)
  const svg = (await app.read('cover/cover.svg'))!
  expect(svg).toContain('data-text="第2版"')
  expect(svg).toContain('viewBox="0 0 176 250"')
  expect(await app.read('cover/cover.yml')).toBeNull()

  // 原稿に戻っても、開いていた章と位置はそのまま。
  await c.all.getByRole('button', { name: '原稿に戻る' }).click()
  await expect(c.all).toBeHidden()
  await expect(app.manuscript).toBeFocused()
})

test('動かす、伸ばす、描く、消すを、1つずつ取り消せる', async ({ app, page }) => {
  const c = cover(app)
  await c.start('縦書き')
  const before = await items(page)
  await page.keyboard.press('r')
  await c.drag([20, 20], [60, 50])
  await expect.poll(() => chosen(page)).toEqual(['rect'])
  const drawn = await attrs(page)
  expect(Number(drawn.width)).toBeCloseTo(40, 0)
  expect(Number(drawn.height)).toBeCloseTo(30, 0)

  await c.drag([40, 35], [50, 65])
  expect(Number((await attrs(page)).x)).toBeCloseTo(30, 0)
  await page.keyboard.press('ArrowRight')
  expect(Number((await attrs(page)).x) - 30).toBeCloseTo(0.5, 0)

  const corner = (await page.locator('.marks [data-handle="4"]').boundingBox())!
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2)
  await page.mouse.down()
  await page.mouse.move(corner.x + 90, corner.y + 60, { steps: 4 })
  await page.mouse.up()
  expect(Number((await attrs(page)).width)).toBeGreaterThan(55)

  const undo = c.all.getByRole('button', { name: '取り消す' })
  await undo.click()
  expect(Number((await attrs(page)).width)).toBeCloseTo(40, 0)
  await undo.click()
  await undo.click()
  expect(Number((await attrs(page)).x)).toBeCloseTo(20, 0)
  await undo.click()
  expect(await items(page)).toEqual(before)

  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Backspace')
  expect(await items(page)).toEqual(['rect'])
  await undo.click()
  expect(await items(page)).toEqual(before)
})

test('線は引いても、点を置いても描ける。まとめて、解ける', async ({ app, page }) => {
  const c = cover(app)
  await c.start('文字のみ')
  await page.keyboard.press('l')
  await c.drag([20, 150], [80, 150])
  await page.keyboard.press('l')
  for (const p of [[20, 170], [50, 190], [80, 170]] as [number, number][]) await c.click(...p)
  await page.keyboard.press('Enter')
  expect((await attrs(page)).d.match(/[ML]/g)).toHaveLength(3)
  await page.keyboard.press('Escape')

  await c.drag([10, 140], [100, 200])
  await expect.poll(() => chosen(page)).toEqual(['path', 'path'])
  await page.keyboard.press('Meta+g')
  await expect.poll(() => chosen(page)).toEqual(['g'])
  await c.panel.getByRole('button', { name: /グループ解除/ }).click()
  await expect.poll(() => chosen(page)).toEqual(['path', 'path'])
})

test('模様と背景の色を選び、重なりの順と表示を変える', async ({ app, page }) => {
  const c = cover(app)
  await c.start('文字のみ')
  await c.all.getByRole('button', { name: 'パターン' }).click()
  await page.getByRole('menuitem', { name: 'リング' }).click()
  await expect.poll(() => chosen(page)).toEqual(['ring'])
  await c.panel.getByRole('button', { name: '最背面へ移動' }).click()
  expect((await items(page)).slice(0, 2)).toEqual(['rect', 'ring'])
  const list = c.panel.getByRole('listbox', { name: 'レイヤー' })
  await list.getByRole('option', { name: /リング/ }).hover()
  await list.getByRole('button', { name: 'リングを非表示' }).click()
  expect((await attrs(page)).display).toBe('none')

  await page.keyboard.press('Escape')
  await c.panel.getByRole('button', { name: /^背景/ }).click()
  await page.getByRole('textbox', { name: /カラーコード|#/ }).fill('#203040')
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => window.__desk!.cover!.cover!.items[0].attrs.fill)).toBe('#203040')
})

test('写して貼ると、少しずらして置く', async ({ app, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const c = cover(app)
  await c.start('縦書き')
  await c.click(53, 180)
  await expect.poll(() => chosen(page)).toEqual(['ellipse'])
  const x = Number((await attrs(page)).cx)
  await page.keyboard.press('Meta+c')
  await page.keyboard.press('Meta+v')
  await expect.poll(async () => (await items(page)).filter((i) => i === 'ellipse').length).toBe(2)
  await expect.poll(async () => Number((await attrs(page)).cx)).toBeCloseTo(x + 4, 1)
})

test('設定する前に、設定の変わる行を見せる。押すまでは書かない', async ({ app, page }) => {
  const c = cover(app)
  await c.start('交わる線')
  const before = await app.read('_quarto.yml')
  await c.all.getByRole('button', { name: '本の表紙に設定…' }).click()
  const dialog = page.getByRole('dialog', { name: '本の表紙に設定' })
  await expect(dialog.locator('.yml .ins', { hasText: 'cover/cover.yml' })).toHaveCount(1)
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  expect(await app.read('_quarto.yml')).toBe(before)

  await c.all.getByRole('button', { name: '本の表紙に設定…' }).click()
  await dialog.getByRole('button', { name: '設定する', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(await app.read('_quarto.yml')).toContain('  - cover/cover.yml')
  expect(await app.read('cover/cover.tex')).toContain('cover/cover.pdf')

  await c.all.getByRole('button', { name: '本の表紙に設定済み' }).click()
  await page.getByRole('dialog', { name: '本の表紙から解除' }).getByRole('button', { name: '解除する' }).click()
  await expect(c.all.getByRole('button', { name: '本の表紙に設定…' })).toBeVisible()
  expect(await app.read('_quarto.yml')).toBe(before)
})

test('目次から章に移ると表紙を閉じ、もう一度開くと続きから', async ({ app, page }) => {
  const c = cover(app)
  await c.start('マス目')
  await c.click(60, 45)
  const [title] = await chosen(page)
  await app.row(/時間と順序/).first().click()
  await expect(c.all).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await page.locator('.side').getByRole('button', { name: '表紙', exact: true }).click()
  await expect(c.paper).toBeVisible()
  expect(await items(page)).toContain(title)
  expect(await app.read('cover/cover.svg')).not.toBeNull()
})

test('表紙も、原稿と一緒に記録に入る', async ({ app, page }) => {
  await page.keyboard.press('Meta+4')
  const pane = app.pane('履歴')
  await pane.getByRole('button', { name: /最初のコミットを作成/ }).click()
  await expect(pane).toContainText('変更はありません')
  await page.keyboard.press('Meta+4')
  const c = cover(app)
  await c.start('リング')
  await saved(page)
  await c.all.getByRole('button', { name: '原稿に戻る' }).click()
  await page.keyboard.press('Meta+4')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(pane.getByRole('checkbox', { name: '表紙' })).toBeChecked()
  await pane.getByRole('button', { name: /^コミット ⌘/ }).click()
  await expect(pane.getByRole('region', { name: 'コミット履歴' })).toContainText('表紙を編集')
  await expect(pane).toContainText('変更はありません')
})

test('写真1枚から表紙を始め、その上に文字を置ける。PNG、JPEG、SVG を選べる', async ({ app, page }) => {
  const c = cover(app)
  const photo = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 })
    canvas.getContext('2d')!.fillRect(0, 0, 300, 200)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const file = { name: 'sea.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') }
  await page.locator('.side').getByRole('button', { name: '表紙', exact: true }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), c.all.getByRole('button', { name: '画像から作成…' }).click()])
  await chooser.setFiles(file)
  await expect(c.paper).toBeVisible()
  expect(await items(page)).toEqual(['rect', 'image'])
  await c.click(88, 120)
  // はみ出した分は切り、ページの全体を覆う。
  expect(await attrs(page)).toMatchObject({ x: '0', y: '0', width: '176', height: '250', preserveAspectRatio: 'xMidYMid slice' })
  await saved(page)
  expect(await app.read('cover/cover.svg')).toContain('href="data:image/jpeg;base64,')

  // 落とした画像は、ふつうの大きさで置き、あとからページの全体に広げられる。
  await page.evaluate(async (base64) => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(base64), (x) => x.charCodeAt(0))], 'b.jpg', { type: 'image/jpeg' }))
    document.querySelector('.cover .studio')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  }, photo)
  await expect.poll(async () => (await items(page)).length).toBe(3)
  expect((await attrs(page))!.width).not.toBe('176')
  await c.panel.getByRole('button', { name: 'ページ全体に広げる' }).click()
  expect(await attrs(page)).toMatchObject({ x: '0', y: '0', width: '176', height: '250' })
})
