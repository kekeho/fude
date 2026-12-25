import { fileURLToPath } from 'node:url'
import { CONSENSUS, expect, test, TIME } from './app'

const quarto = (page: import('@playwright/test').Page) => page.evaluate(() => window.__desk!.project.backend.readText('_quarto.yml'))

test('章を足して、その場から書き始める', async ({ app, page }) => {
  const before = (await quarto(page))!
  await app.row(/時間と順序/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '後ろに章を追加…' }).click()
  const dialog = page.getByRole('dialog', { name: '章を追加' })
  await expect(dialog).toContainText('「時間と順序」の後ろに追加します。')
  await dialog.getByRole('textbox', { name: '章のタイトル' }).fill('複製')
  await expect(dialog.getByRole('button', { name: '追加' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'ファイル名' }).fill('consensus')
  await dialog.getByRole('button', { name: '追加' }).click()
  await expect(dialog.getByRole('alert')).toContainText('この章の位置は')
  await dialog.getByRole('textbox', { name: 'ファイル名' }).fill('replication')
  await expect(dialog).toContainText('chapters/replication.qmd')
  await page.keyboard.press('Enter')
  await expect(app.manuscript.locator('h1')).toContainText('複製')
  await page.keyboard.type('同じデータを複数の計算機に置く．')
  await app.save()
  expect(await app.read('chapters/replication.qmd')).toBe('# 複製 {#sec-replication}\n\n同じデータを複数の計算機に置く．\n')
  expect((await quarto(page))!.split('\n').filter((l) => !before.split('\n').includes(l))).toEqual(['        - chapters/replication.qmd'])
  await expect(app.row(/^2 複製/)).toBeVisible()
  await expect(app.row(/^3 合意/)).toBeVisible()
})

test('章を動かし、目次から外し、戻す。書きかけの原稿と取り消しの履歴は残る', async ({ app, page }) => {
  const before = await quarto(page)
  await app.caretAfter('水晶発振器の周波数は')
  await page.keyboard.type('！')
  const order = () => page.evaluate(() => window.__desk!.project.book)
  await app.row(/時間と順序/).dragTo(app.row(/合意/))
  await expect.poll(order).toEqual(['index.qmd', CONSENSUS, TIME])
  await expect(app.row(/^2 時間と順序/)).toBeVisible()
  await expect(app.manuscript).toContainText('水晶発振器の周波数は！')
  await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await expect.poll(order).toEqual(['index.qmd', TIME, CONSENSUS])
  expect(await quarto(page)).toBe(before)

  await app.row(/合意/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '目次から外す' }).click()
  await expect.poll(order).toEqual(['index.qmd', TIME])
  expect(await app.read(CONSENSUS)).not.toBeNull()
  // 目次にない原稿は畳んである。開いて、目次に戻す。
  await app.tree.getByRole('button', { name: /目次に含まれていない原稿/ }).click()
  await app.row(/合意/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '目次に追加' }).click()
  await expect.poll(order).toEqual(['index.qmd', TIME, CONSENSUS])
  expect(await quarto(page)).toBe(before)

  await app.manuscript.focus()
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).toContainText('水晶発振器の周波数は，')
})

test('節の右クリックから、動かし、レベルを変え、メモを付ける', async ({ app, page }) => {
  const section = (name: string) => page.locator('.row.section', { hasText: name })
  const heads = () => page.evaluate(() => window.__desk!.state.doc.children.filter((n) => n.type.name === 'heading').map((n) => `H${n.attrs.level} ${n.textContent}`))
  await section('先行関係').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '上へ移動' }).click()
  await expect.poll(async () => (await heads()).slice(1, 3)).toEqual(['H2 先行関係', 'H2 時計はずれる'])
  await section('先行関係').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '見出しのレベルを下げる' }).click()
  await expect.poll(async () => (await heads())[1]).toBe('H3 先行関係')
  await section('Lamportクロック').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'メモを追加' }).click()
  await page.keyboard.type('例を足す')
  await page.keyboard.press('Meta+Enter')
  await app.save()
  expect((await app.json(`.fude/${TIME}.json`)).notes[0].body).toBe('例を足す')
})

test('参照の打ち間違いを、保存を待たずに見つけて直す', async ({ app, page }) => {
  await app.rewrite(TIME, '[@def-hb]の3つ目', '[@def-hd]の3つ目')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.bar('校正').locator('.badge')).toHaveText('1')
  await app.bar('校正').click()
  const list = app.pane('校正').getByRole('region', { name: '参照と数式の問題 1件' })
  await expect(list).toContainText('参照先のラベル def-hd が、本の中にありません。')
  await list.getByRole('button', { name: '修正' }).click()
  await expect(list).toHaveCount(0)
  await app.save()
  expect(await app.read(TIME)).toContain('[@def-hb]の3つ目')
  // 参照されていない図は、畳んで知らせる。
  await app.pane('校正').getByRole('button', { name: /本文から参照されていない図と表/ }).click()
  await expect(app.pane('校正')).toContainText('この図は、本文から参照されていません。')
  await app.within('校正')
})

const PHOTO = fileURLToPath(new URL('../sample/sources/delay.png', import.meta.url))

test('画像を資料に足し、原稿には図として入れる', async ({ app, page }) => {
  await app.bar('資料').click()
  const pane = app.pane('資料')
  await pane.locator('input[type=file]').setInputFiles(PHOTO)
  await expect(pane.getByRole('heading', { name: 'delay-2.png' })).toBeVisible()
  await pane.getByRole('button', { name: '← 一覧' }).click()
  await expect(pane.getByRole('button', { name: /delay-2\.png/ })).toBeVisible()

  // 原稿へのペースト。文字も入っているときは、文字を使う。
  await app.caretAfter('逆は成り立たない．')
  const paste = (text: string) =>
    page.evaluate(async (text) => {
      const data = new DataTransfer()
      const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 20 })
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)))
      data.items.add(new File([blob], 'image.png', { type: 'image/png' }))
      if (text) data.setData('text/plain', text)
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
  await paste('文字')
  await expect(app.manuscript.locator('figure')).toHaveCount(1)
  await paste('')
  await expect(app.manuscript.locator('figure')).toHaveCount(2)
  await page.keyboard.type('貼った図．')
  await app.save()
  expect(await app.read(TIME)).toMatch(/!\[貼った図．\]\(\.\.\/figures\/figure-\d{8}-\d{6}\.png\)\{#fig-figure-\d{8}-\d{6}\}/)
  await expect(app.manuscript.locator('figure', { hasText: '貼った図' }).locator('img')).toHaveJSProperty('naturalWidth', 40)
})

test('画像を保存しているあいだに章を移っても、貼った章に入る', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.evaluate((other) => {
    const d = window.__desk!
    const { backend } = d.project
    const add = backend.addFile
    backend.addFile = async (...args) => (await new Promise((done) => setTimeout(done, 300)), add(...args))
    const data = new DataTransfer()
    data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30"/></svg>'], 'pendulum.svg', { type: 'image/svg+xml' }))
    d.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    d.open(other)
  }, CONSENSUS)
  await expect(page.getByText('画像を figures に保存し、図として挿入しました')).toBeVisible()
  await app.save()
  expect(await app.read(CONSENSUS)).not.toContain('pendulum')
  expect(await app.read(TIME)).toContain('第3節]．\n\n![](../figures/pendulum.svg){#fig-pendulum}\n\n| クロック')
})

test('撮影場所の入った写真は、書き直してから本に入れる', async ({ app, page }) => {
  await app.bar('資料').click()
  const jpeg = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 30 })
    canvas.getContext('2d')!.fillRect(0, 0, 60, 30)
    const plain = new Uint8Array(await (await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/jpeg'))).arrayBuffer())
    const exif = [...'Exif\0\0MM\0*\0\0\0\b\0\0\0\0\0\0'].map((c) => c.charCodeAt(0))
    return [...plain.slice(0, 2), 0xff, 0xe1, 0, exif.length + 2, ...exif, ...plain.slice(2)]
  })
  await app.pane('資料').locator('input[type=file]').setInputFiles({ name: 'IMG_0001.jpeg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg) })
  await expect(app.pane('資料').getByRole('heading', { name: /^メモ-\d{8}-\d{6}\.jpg$/ })).toBeVisible()
  const saved = await page.evaluate(async () => {
    const { backend } = window.__desk!.project
    const path = (await backend.listSources()).find((p) => p.includes('メモ-'))!
    return String.fromCharCode(...(await backend.readBytes(path)).slice(0, 400))
  })
  expect(saved).toContain('JFIF')
  expect(saved).not.toContain('Exif')
})

test('「/画像」でファイルを選んで図にする。同じ画像は二重に置かず、あとから替えられる', async ({ app, page }) => {
  // 選択窓の横取りを、付けたままにする。`waitForEvent` だけだと、選ぶたびに付け外しされ、間に合わないことがある。
  page.on('filechooser', () => {})
  const pick = async (press: () => Promise<unknown>, ...files: { name: string; mimeType: string; buffer: Buffer }[]) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()])
    await chooser.setFiles(files)
  }
  const svg = (color: string) => ({ name: 'wave.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="${color}"/></svg>`) })
  const slash = async () => {
    await page.keyboard.press('Enter')
    await page.keyboard.type('/画像')
    await expect(page.getByRole('option', { name: '画像' })).toBeVisible()
  }
  await app.caretAfter('逆は成り立たない．')
  await slash()
  await pick(() => page.keyboard.press('Enter'), svg('red'))
  await expect(app.manuscript.locator('figure')).toHaveCount(2)
  await page.keyboard.type('赤い波．')
  await app.save()
  expect(await app.read(TIME)).toContain('![赤い波．](../figures/wave.svg){#fig-wave}')

  await slash()
  await pick(() => page.keyboard.press('Enter'), svg('red'))
  await expect(app.manuscript.locator('figure')).toHaveCount(3)
  await app.save()
  expect(await app.read(TIME)).toContain('(../figures/wave.svg){#fig-wave-2}')

  // 画像を替えても、説明とラベルは残る。
  const first = app.manuscript.locator('figure', { hasText: '赤い波' })
  await first.hover()
  await first.getByRole('button', { name: '../figures/wave.svg' }).click()
  await pick(() => page.getByRole('button', { name: 'ファイルを選択…' }).click(), svg('blue'))
  // 差し替えは画像を書き込んでから原稿に反映するので、反映より先に保存すると古いまま読める。反映されるまで保存し直す。
  await expect.poll(async () => (await app.save(), app.read(TIME))).toContain('![赤い波．](../figures/wave-2.svg){#fig-wave}')
})

test('PDF に組めない形式の画像は、PNG に直して図にする', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 20 })
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/webp'))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'photo-of-sea.webp', { type: 'image/webp' }))
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(app.manuscript.locator('figure')).toHaveCount(2)
  await app.save()
  expect(await app.read(TIME)).toContain('(../figures/photo-of-sea.png){#fig-photo-of-sea}')
})
