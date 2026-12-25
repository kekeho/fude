import { expect, test, TIME } from './app'

test('テキストの原稿を、章に分けて取り込む', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => {
    window.__desk!.project.backend.takeManuscript = async () => ({ name: '夜の図書館', kind: 'text', text: '第一章　閉館\n　鐘が鳴った。\n第二章　地下\n　頁をめくる音。\n第三章　鍵\n　ひとつ足りない。' })
  })
  await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
  await page.getByRole('menuitem', { name: '原稿を取り込む…' }).click()
  const dialog = page.getByRole('dialog', { name: '原稿を取り込む' })
  await expect(dialog.getByRole('checkbox')).toHaveCount(3)
  await dialog.getByRole('checkbox', { name: /第三章/ }).uncheck()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await dialog.getByRole('button', { name: '取り込む' }).click()
  await expect(dialog).toBeHidden()
  await expect(app.manuscript.locator('h1')).toContainText('第一章　閉館')
  await expect(app.row(/第二章/)).toBeVisible()
  await expect(app.row(/第三章/)).toHaveCount(0)
  expect(await app.read('chapters/chapter-2.qmd')).toBe('# 第二章　地下\n\n　頁をめくる音。\n')
  expect(await app.read('_quarto.yml')).toMatch(/chapter-1\.qmd\n.*chapter-2\.qmd/)
})

test('Word のコメントが、付いていた文のメモになる', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => {
    window.__desk!.project.backend.takeManuscript = async () => ({ name: '草稿', kind: 'markdown', commented: true, text: '---\ntitle: 夜の図書館\n---\n\n# 第一章\n\n鐘が[どこの鐘？]{.comment-start id="0" author="編集者" date=""}鳴った[]{.comment-end id="0"}。' })
  })
  await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
  await page.getByRole('menuitem', { name: '原稿を取り込む…' }).click()
  const dialog = page.getByRole('dialog', { name: '原稿を取り込む' })
  await expect(dialog).toContainText('コメント1件は、メモとして取り込みます。')
  await expect(dialog).toContainText('原稿の題「夜の図書館」は、どの章にも入りません。')
  await dialog.getByRole('button', { name: '取り込む' }).click()
  await expect(page.locator('.memo', { hasText: '編集者: どこの鐘？' })).toBeVisible()
  await expect(app.manuscript.locator('.pin-note')).toHaveText('鳴った')
  expect(await app.read('chapters/chapter-1.qmd')).toBe('# 第一章\n\n鐘が鳴った。\n')
})

test('赤入れの入った Word を、いまの原稿への提案として受け取る', async ({ app, page }) => {
  await expect(app.manuscript).toContainText('この章では')
  const before = await app.read(TIME)
  const A = 'author="編集者" date=""'
  const take = async () => {
    await page.evaluate((A) => {
      window.__desk!.project.backend.takeManuscript = async () => ({
        name: '戻り原稿',
        kind: 'markdown',
        commented: true,
        text: `# 時間と因果\n\nこの章では，[時刻]{.deletion ${A}}[時計の時刻]{.insertion ${A}}のかわりに[図がほしいです]{.comment-start id="0" ${A}}因果[]{.comment-end id="0"}で順序を考える．`,
      })
    }, A)
    await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
    await page.getByRole('menuitem', { name: '原稿を取り込む…' }).click()
    const dialog = page.getByRole('dialog', { name: '原稿を取り込む' })
    await expect(dialog.getByLabel('いまの原稿への提案として取り込む')).toBeChecked()
    await expect(dialog).toContainText('変更1件は「校正」に表示され')
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    await dialog.getByRole('button', { name: '取り込む' }).click()
    await expect(dialog).toBeHidden()
  }
  await take()
  const review = page.getByRole('region', { name: '校正' })
  const card = review.locator('.finding', { hasText: '変更履歴' })
  await expect(card).toHaveCount(1)
  await expect(card).toContainText('編集者')
  await expect(page.locator('.memo', { hasText: '編集者: 図がほしいです' })).toBeVisible()
  await app.save()
  // 反映するまで、原稿は変わらない
  expect(await app.read(TIME)).toBe(before)
  // もう一度受け取っても、増えない
  await page.keyboard.press('Meta+3')
  await take()
  await expect(card).toHaveCount(1)
  await expect(page.locator('.memo', { hasText: '編集者: 図がほしいです' })).toHaveCount(1)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-2.png') })
  await card.getByRole('button', { name: '反映' }).click()
  await expect(card).toHaveCount(0)
  await app.save()
  expect(await app.read(TIME)).toBe(before!.replace('時刻のかわりに', '時計の時刻のかわりに'))
})
