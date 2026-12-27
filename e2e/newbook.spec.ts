import { expect, test } from './app'

test('新しい本を作って、すぐに書き始める', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByRole('dialog', { name: '新しい本を作成' })
  const go = dialog.getByRole('button', { name: '保存場所を選択…' })
  await expect(go).toBeDisabled()
  await dialog.getByLabel('書名').fill('夜の図書館')
  await dialog.getByLabel('著者名（省略可）').fill('山田 花子')
  await expect(dialog.getByLabel('判型')).toHaveValue('shiroku')
  await dialog.getByLabel('判型').selectOption('bunko')
  // 種類を替えると、縦書きは選べなくなる
  await dialog.getByRole('radio', { name: /実用書/ }).click()
  await expect(dialog.getByLabel('組み方向')).toHaveCount(0)
  await dialog.getByRole('radio', { name: /小説/ }).click()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await go.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: '本のフォルダを開く：夜の図書館' })).toBeVisible()
  const quarto = (await app.read('_quarto.yml'))!
  expect(quarto).toContain('- tate')
  expect(quarto).toContain('author: 山田 花子')

  // 履歴が、はじめから残る
  expect(await page.evaluate(async () => (await window.__desk!.project.backend.git.state()).repo)).toBe(true)
  // 最初の章の、本文を書く所にカーソルがある。番号は付かない
  await expect(app.manuscript.locator('h1')).toContainText('第一章')
  await expect(app.row(/第一章/)).not.toContainText('1')
  await page.keyboard.type('閉館を告げる鐘が鳴った。')
  await app.save()
  expect(await app.read('chapters/chapter-1.qmd')).toBe('# 第一章\n\n閉館を告げる鐘が鳴った。\n')
})

test('本の設定をあとから変え、取り消す', async ({ app, page }) => {
  const before = await app.read('_quarto.yml')
  await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
  await page.getByRole('menuitem', { name: '本の設定…' }).click()
  const dialog = page.getByRole('dialog', { name: '本の設定' })
  await expect(dialog.getByRole('button', { name: '変更' })).toBeDisabled()
  await dialog.getByLabel('著者', { exact: true }).fill('山田 花子')
  await dialog.getByLabel('章と節に番号を付ける').uncheck()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await dialog.getByRole('button', { name: '変更' }).click()
  await expect(dialog).toBeHidden()
  const after = (await app.read('_quarto.yml'))!
  expect(after).toContain('author: 山田 花子')
  expect(after).toContain('number-sections: false')
  // 目次の番号も消える
  await expect(app.row(/合意/)).not.toContainText(/^\s*2/)
  await page.getByRole('button', { name: '取り消す' }).last().click()
  await expect.poll(() => app.read('_quarto.yml')).toBe(before)
})

test('作ったばかりの本に取り込むと、空の章から埋まる', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.keyboard.press('Meta+Shift+n')
  await page.getByLabel('書名').fill('夜の図書館')
  await page.getByRole('button', { name: '保存場所を選択…' }).click()
  await expect(app.manuscript.locator('h1')).toContainText('第一章')
  await page.evaluate(() => void (window.__desk!.project.backend.takeManuscript = async () => ({ name: '草稿', kind: 'text', text: '第一章　閉館\n　｜鐘《かね》が鳴った。\n第二章　地下\n　頁をめくる音。' })))
  await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
  await page.getByRole('menuitem', { name: '原稿を取り込む…' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '取り込む' }).click()
  await expect(app.manuscript.locator('h1')).toContainText('第一章　閉館')
  await expect(app.manuscript.locator('ruby')).toContainText('鐘')
  // 節のない本では、字数を出す。ルビの準備も済んでいる
  await expect(page.locator('.side .foot')).toContainText('27字')
  await expect.poll(() => app.read('_quarto.yml')).toContain('fude-ruby.yml')
  await app.save()
  expect(await app.read('chapters/chapter-1.qmd')).toBe('# 第一章　閉館\n\n　[鐘]{ruby="かね"}が鳴った。\n')
  expect((await app.read('_quarto.yml'))!.match(/chapters\/\S+/g)).toEqual(['chapters/chapter-1.qmd', 'chapters/chapter-2.qmd'])
})

test('履歴を残さないことも選べる', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  const kept = () => page.evaluate(async () => (await window.__desk!.project.backend.git.state()).repo)
  await page.keyboard.press('Meta+Shift+n')
  await page.getByLabel('書名').fill('夜の図書館')
  await page.getByLabel(/書きながら履歴を残す/).uncheck()
  await page.getByRole('button', { name: '保存場所を選択…' }).click()
  await expect(app.manuscript.locator('h1')).toContainText('第一章')
  expect(await kept()).toBe(false)
})

test('本を切り替えたあとに前の本が動いても、参照先が混ざらない', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => Object.assign(window, { __old: window.__desk }))
  await page.keyboard.press('Meta+Shift+n')
  await page.getByLabel('書名').fill('夜の図書館')
  await page.getByRole('radio', { name: /実用書/ }).click()
  await page.getByRole('button', { name: '保存場所を選択…' }).click()
  await expect(page.getByRole('button', { name: '本のフォルダを開く：夜の図書館' })).toBeVisible()
  await app.manuscript.locator('h1').waitFor()
  // 章の題にラベルを付けて、自分の章を参照する。
  await page.evaluate(async () => {
    const d = window.__desk!, path = d.path, b = d.project.backend
    await d.save()
    const text = (await b.readText(path))!
    await b.writeText(path, text.replace(/^(# [^\n{]*?)\s*(?:\{[^}]*\})?\n/m, '$1 {#sec-own}\n') + '\n[@sec-own]を読む。\n', text)
    await d.reload(path)
  })
  const ref = app.manuscript.locator('p', { hasText: 'を読む' })
  await expect(ref).toContainText('章')
  const good = await ref.innerText()
  // 前の本に、遅れて知らせが届く（窓に戻ったときの読み直しなど）。
  await page.evaluate(() => (window as never as { __old: NonNullable<Window['__desk']> }).__old.project.changed())
  await page.waitForTimeout(200)
  expect(await ref.innerText()).toBe(good)
})
