import { CONSENSUS, expect, test, TIME } from './app'

test('形式とプロファイルを選んで書き出し、進み具合と結果を知らせる', async ({ app, page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { __ran: unknown[]; __go: () => void }
    w.__ran = []
    Object.assign(window.__desk!.project.backend.exporter, {
      profiles: async () => ['release'],
      run: async (_folder: string, format: string, profile: string | null, tell: (s: object) => void) => {
        w.__ran.push([format, profile])
        tell({ done: 2, all: 4, stage: null })
        await new Promise<void>((done) => (w.__go = done))
        return `_book/book.${format}`
      },
      cancel: async () => w.__go(),
      open: async (path: string, reveal: boolean) => void w.__ran.push([path, reveal]),
    })
  })
  await app.bar('本を書き出す').click()
  const dialog = page.getByRole('dialog', { name: '本を書き出す' })
  await expect(dialog.getByRole('checkbox', { name: 'PDF' })).toBeChecked()
  await dialog.getByRole('checkbox', { name: 'Web ページ' }).check()
  await dialog.getByRole('combobox').selectOption('release')
  await dialog.getByRole('button', { name: '書き出す', exact: true }).click()
  const toast = page.locator('.toast')
  const go = () => page.evaluate(() => (window as unknown as { __go: () => void }).__go())
  await expect(toast).toContainText('Web ページ を書き出しています… 2/4')
  await go()
  await expect(toast).toContainText('PDF を書き出しています… 2/4')
  await go()
  await expect(toast).toContainText('_book/book.pdf に書き出しました')
  await toast.getByRole('button', { name: 'Finder で表示' }).click()
  expect(await page.evaluate(() => (window as unknown as { __ran: unknown[] }).__ran)).toEqual([['html', 'release'], ['pdf', 'release'], ['_book/book.pdf', true]])

  // 途中でやめる。前に選んだ形式は覚えている
  await page.keyboard.press('Meta+Alt+e')
  await expect(dialog.getByRole('checkbox', { name: 'Web ページ' })).toBeChecked()
  await dialog.getByRole('button', { name: '書き出す', exact: true }).click()
  await toast.getByRole('button', { name: 'キャンセル' }).click()
  await expect(toast).toContainText('書き出しをキャンセルしました')
})

test('失敗したら、Quarto の言うことを見せる', async ({ app, page }) => {
  await page.evaluate(() => void (window.__desk!.project.backend.exporter.run = async () => Promise.reject(new Error('書き出せませんでした。\n! Undefined control sequence.\nl.12 \\foo'))))
  await app.bar('本を書き出す').click()
  await page.getByRole('dialog', { name: '本を書き出す' }).getByRole('button', { name: '書き出す', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'PDF を書き出せませんでした' })).toContainText('! Undefined control sequence.')
})

test('Quarto や TeX がなければ、入れ方を案内する', async ({ app, page }) => {
  const fail = async (why: string) => {
    await page.evaluate((why) => void (window.__desk!.project.backend.exporter.run = async () => Promise.reject(new Error(why))), why)
    await app.bar('本を書き出す').click()
    await page.getByRole('dialog', { name: '本を書き出す' }).getByRole('button', { name: '書き出す', exact: true }).click()
  }
  await page.evaluate(() => void Object.assign(window.__desk!.project.backend.exporter, { site: async () => void (document.title = 'opened') }))
  await fail('quarto コマンドが見つかりません。Quarto をインストールしてください')
  await page.getByRole('dialog', { name: 'Quarto のインストールが必要です' }).getByRole('button', { name: 'ダウンロードページを開く' }).click()
  await expect(page).toHaveTitle('opened')
  await fail("書き出せませんでした。\nERROR: \nNo TeX installation was detected.\n\nPlease run 'quarto install tinytex' to install TinyTex.")
  await expect(page.getByRole('dialog', { name: 'PDF の書き出しには TeX が必要です' })).toContainText('quarto install tinytex')
})

test('書き出す前に、書きかけの所を知らせ、そこへ移れる。書き出しは止めない', async ({ app, page }) => {
  const dialog = page.getByRole('dialog', { name: '本を書き出す' })
  const left = dialog.getByRole('group', { name: '書きかけの所' })
  await app.bar('本を書き出す').click()
  await expect(dialog.getByRole('button', { name: '書き出す', exact: true })).toBeEnabled()
  await expect(left).toHaveCount(0)
  await dialog.getByRole('button', { name: 'キャンセル' }).click()
  await page.evaluate((path) => {
    const d = window.__desk!
    d.show(path)
    let block = ''
    d.state.doc.descendants((n) => void (n.type.name === 'heading' && (block = n.attrs.bid)))
    d.addNote({ block, quote: null }, '結論を決める', 'todo')
  }, CONSENSUS)
  await page.evaluate((path) => window.__desk!.show(path), TIME)
  await app.bar('本を書き出す').click()
  await expect(dialog.getByRole('button', { name: '書き出す', exact: true })).toBeEnabled()
  await left.getByRole('button', { name: '未決事項 1件' }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
})

test('メモと根拠を、本とは別の文書として書き出す', async ({ app, page }) => {
  await app.select('少しずつ離れていく')
  await page.keyboard.press('Meta+Shift+m')
  await page.keyboard.type('計測の値を足す')
  await page.keyboard.press('Meta+Enter')
  await app.bar('本を書き出す').click()
  await page.getByRole('dialog', { name: '本を書き出す' }).getByRole('button', { name: 'Markdown で書き出す' }).click()
  const toast = page.locator('.toast')
  await expect(toast).toContainText(/reasons-\d{4}-\d\d-\d\d\.md に書き出しました/)
  const path = (await toast.innerText()).match(/reasons-[\d-]+\.md/)![0]
  expect(await app.read(path)).toContain('計測の値を足す')
})

test('書き出しに失敗したら、原因を説明し、その段落へ移れる', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('値は$\\foobar{x}$である．')
  await page.evaluate((c) => {
    const d = window.__desk!
    d.show(c)
    d.project.backend.exporter.run = async () => Promise.reject(new Error('書き出せませんでした。\nERROR: \ncompilation failed- error\nUndefined control sequence.\nl.195 値は\\(\\foobar\n                   {x}\\)である．'))
  }, CONSENSUS)
  await app.bar('本を書き出す').click()
  await page.getByRole('dialog', { name: '本を書き出す' }).getByRole('button', { name: '書き出す', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'PDF を書き出せませんでした' })
  await expect(dialog).toContainText('\\foobar という命令は使えません')
  await expect(dialog).toContainText('Undefined control sequence.')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await dialog.getByRole('button', { name: '原稿の該当箇所を表示' }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await expect(app.manuscript.locator('p', { hasText: 'である．' }).first()).toBeInViewport()
})
