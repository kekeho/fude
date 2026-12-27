import { CONSENSUS, expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

const FIRST = 'NTPは時計を合わせるための手順である．'
const caretText = (page: Page) => page.evaluate(() => window.__desk!.state.selection.$from.parent.textContent)
const paragraph = (page: Page, start: string) => page.locator('.manuscript > p', { hasText: start })

/** 段落の文の後ろに書き足して保存する。 */
async function append(app: App, after: string, text: string) {
  await app.caretAfter(after)
  await app.page.keyboard.type(text)
  await app.save()
}
const commit = (page: Page, message: string) =>
  page.evaluate(async (message) => {
    const { project } = window.__desk!
    const { changes } = await project.backend.git.state()
    await project.backend.git.commit(message, [...project.order, ...changes.map((c) => c.path).filter(project.isPart)])
    window.dispatchEvent(new Event('focus'))
  }, message)

test('最初のコミットを作り、変わった段落を見て、一言を添えて記録する', async ({ app, page }) => {
  await page.keyboard.press('Meta+4')
  const pane = app.pane('履歴')
  await expect(pane).toContainText('コミットはまだありません')
  await pane.getByRole('button', { name: /最初のコミットを作成/ }).click()
  await expect(pane).toContainText('前回のコミットから変更はありません。')
  await expect(pane.getByRole('region', { name: 'コミット履歴' })).toContainText('最初のコミット')
  await expect(page.locator('.bar .news')).toHaveCount(0)

  await append(app, '見積もりは遅延の差の半分だけ狂う．', '往復の時間が短いほど，狂いは小さい．')
  await expect(page.locator('.bar .news')).toBeVisible()
  const row = pane.getByRole('button', { name: /^1 時間と順序/ })
  await expect(row).toContainText('1段落　＋18字')
  await row.click()
  const card = pane.locator('.diff')
  await expect(card).toContainText('時計はずれる　2段落目')
  await expect(card.locator('ins')).toHaveText('往復の時間が短いほど，狂いは小さい．')

  await app.show(CONSENSUS)
  await card.click()
  await expect.poll(() => caretText(page)).toContain(FIRST)

  await page.keyboard.press('Meta+Shift+s')
  const field = pane.getByRole('textbox', { name: 'コミットメッセージ' })
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('placeholder', /時間と順序/)
  await field.fill('NTPの狂いを足した')
  await field.press('Meta+Enter')
  await expect(pane).toContainText('前回のコミットから変更はありません。')
  const records = pane.getByRole('region', { name: 'コミット履歴' })
  // 1章だけの記録は、開くとすぐ違いが見える
  await records.getByRole('button', { name: /NTPの狂いを足した/ }).click()
  await expect(records.locator('.diff ins')).toHaveText('往復の時間が短いほど，狂いは小さい．')
})

test('外した章は記録に入らない', async ({ app, page }) => {
  await commit(page, '最初')
  await append(app, '見積もりは遅延の差の半分だけ狂う．', '甲．')
  await app.show(CONSENSUS)
  await page.locator('.manuscript > p').first().click()
  await page.keyboard.press('End')
  await page.keyboard.type('乙．')
  await app.save()
  await page.keyboard.press('Meta+4')
  const pane = app.pane('履歴')
  const rows = pane.getByRole('checkbox', { name: /をコミットに含める$/ }).and(page.locator(':not([aria-label^="原稿のほか"])'))
  await expect(rows).toHaveCount(2)
  await pane.getByRole('checkbox', { name: '時間と順序をコミットに含める' }).uncheck()
  await pane.getByRole('button', { name: /^コミット/ }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveAccessibleName('1 時間と順序をコミットに含める')
})

test('段落の過去の表現を見て、丸ごと、または一部だけ戻す', async ({ app, page }) => {
  await commit(page, '最初')
  await append(app, '見積もりは遅延の差の半分だけ狂う．', '甲を足した．')
  await commit(page, '甲')
  await append(app, '甲を足した．', '乙を足した．')
  await commit(page, '乙')
  await append(app, '乙を足した．', '丙を足した．')
  const now = (await app.read(TIME))!

  await page.keyboard.press('Meta+Shift+h')
  const pane = app.pane('履歴')
  await expect(pane).toContainText('過去の表現が3件あります')
  await expect(pane).toContainText('これより前の履歴はありません。')
  const past = pane.locator('.wording')
  await expect(past).toHaveCount(3)
  await expect(past.nth(0)).toContainText('乙を足した．')
  await expect(past.nth(0)).not.toContainText('丙')
  await expect(past.nth(2)).not.toContainText('甲')
  await expect(page.locator('.bar-mark')).toBeVisible()
  await app.within('履歴')

  // 丸ごと戻す。取り消すと、1文字も違わずに元に戻る。
  await past.nth(2).getByRole('button', { name: 'この表現に戻す' }).click()
  await expect(paragraph(page, FIRST)).not.toContainText('甲')
  // カーソルは、戻した段落に残る
  await expect(pane.getByRole('button', { name: '現在の段落を表示' })).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.state.selection.$from.parent.textContent)).toContain(FIRST)
  await app.save()
  expect(await app.read(TIME)).toBe(now.replace('甲を足した．乙を足した．丙を足した．', ''))
  await page.keyboard.press('Meta+z')
  await expect(paragraph(page, FIRST)).toContainText('甲を足した．乙を足した．丙を足した．')
  await app.save()
  expect(await app.read(TIME)).toBe(now)

  // 1つ前との違い
  await pane.getByRole('button', { name: '1つ前との差分' }).click()
  await expect(pane.locator('.wording ins').first()).toBeVisible()
  await pane.getByRole('button', { name: '現在との差分' }).click()

  // カーソルを動かしても、見ている段落は替わらない
  await app.caretAfter('この章では，時刻のかわりに')
  await expect(pane.locator('.wording')).not.toHaveCount(0)
  await expect(pane.locator('.wording').last()).toContainText(FIRST)
  await pane.getByRole('button', { name: '現在の段落を表示' }).click()
  await expect(pane).toContainText('この段落の過去の表現はまだありません。')
})

test('違うところだけを押して戻す', async ({ app, page }) => {
  await commit(page, '最初')
  await app.select('手順である')
  await page.keyboard.type('仕組みである')
  await app.select('半分だけ')
  await page.keyboard.type('分だけ')
  await app.save()
  await page.keyboard.press('Meta+Shift+h')
  const past = app.pane('履歴').locator('.wording')
  await expect(past).toHaveCount(1)
  await past.locator('.then', { hasText: '手順' }).click()
  await expect(paragraph(page, 'NTPは')).toContainText('合わせるための手順である')
  await expect(paragraph(page, 'NTPは')).toContainText('遅延の差の分だけ狂う')
  await expect(app.pane('履歴').getByRole('button', { name: '現在の段落を表示' })).toBeHidden()
})

test('章をまるごと、前の記録の時点に戻す', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await commit(page, '最初')
  await append(app, '見積もりは遅延の差の半分だけ狂う．', '甲．')
  await commit(page, '甲')
  await page.keyboard.press('Meta+4')
  const records = app.pane('履歴').getByRole('region', { name: 'コミット履歴' })
  await records.getByRole('button', { name: /^最初/ }).click()
  await records.getByRole('button', { name: /^1 時間と順序/ }).click()
  await records.getByRole('button', { name: 'この章をこの時点の内容に戻す' }).click()
  await expect(page.getByText(/の内容に戻しました/)).toBeVisible()
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  await app.manuscript.focus()
  await page.keyboard.press('Meta+z')
  await expect(paragraph(page, FIRST)).toContainText('甲．')
})

test('記録できないときは、理由と、書いた一言を残す', async ({ app, page }) => {
  await commit(page, '最初')
  await append(app, '見積もりは遅延の差の半分だけ狂う．', '甲．')
  await page.evaluate(() => {
    window.__desk!.project.backend.git.commit = async () => {
      throw new Error('textlint: 3行目に「てにをは」の誤り')
    }
  })
  await page.keyboard.press('Meta+Shift+s')
  const pane = app.pane('履歴')
  const field = pane.getByRole('textbox', { name: 'コミットメッセージ' })
  await field.fill('甲を足した')
  await field.press('Meta+Enter')
  await expect(pane.getByRole('alert')).toContainText('コミットできませんでした。')
  await expect(pane.getByRole('alert')).toContainText('3行目')
  await expect(field).toHaveValue('甲を足した')
})

const BOOK = { name: '下書き', files: { 'a.qmd': '# 章 {#sec-a}\n\n::: plan\n章の設計の文\n:::\n\n## 一\n\n::: memo\n一に書くこと\n:::\n\n## 二\n\n::: todo\n決めていないこと\n:::\n' } }
const openBook = async (page: Page) => {
  await page.addInitScript((book) => (window.__fudeBook = book), BOOK)
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
}
const latest = (page: Page) => page.evaluate(async () => (await window.__desk!.project.backend.git.log(1, 0))[0])

test('メモに移してすぐ最初のコミットを作っても、メモが記録に入る', async ({ page }) => {
  await openBook(page)
  await page.getByRole('button', { name: 'メモに移動' }).click()
  await expect(page.getByText('3件をメモに移動しました')).toBeVisible()
  await page.keyboard.press('Meta+4')
  const pane = page.getByRole('region', { name: '履歴', exact: true })
  await pane.getByRole('button', { name: /最初のコミットを作成/ }).click()
  await expect(page.getByText('コミットしました（1章、メモなど）')).toBeVisible()
  expect((await latest(page)).files.map((f) => f.path)).toEqual(expect.arrayContaining(['a.qmd', '.fude/a.qmd.json']))
})

test('メモを移す前の時点に戻しても、執筆メモが二重にならない', async ({ page }) => {
  await openBook(page)
  await page.getByRole('button', { name: '移動しない' }).click()
  await commit(page, '移す前')
  await page.evaluate(() => window.__desk!.liftDrafts())
  await page.keyboard.press('Meta+4')
  const pane = page.getByRole('region', { name: '履歴', exact: true })
  await expect(pane.getByRole('button', { name: /^1 章/ }).first()).toContainText('移動した執筆メモ 3')
  await pane.getByRole('button', { name: /^移す前/ }).click()
  await pane.getByRole('region', { name: 'コミット履歴' }).getByRole('button', { name: 'この章をこの時点の内容に戻す' }).click()
  await expect(page.getByText('執筆メモ3件は余白に残しています）')).toBeVisible()
  await page.evaluate(() => window.__desk!.save())
  expect(await page.evaluate(() => window.__desk!.project.backend.readText('a.qmd'))).not.toContain(':::')
  expect(await page.evaluate(() => window.__desk!.project.chapter('a.qmd').sidecar.notes.length)).toBe(3)
})

test('変更がない所から書いてすぐ ⇧⌘S を押しても、一言が原稿に入らない', async ({ app, page }) => {
  await commit(page, '最初')
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.type('甲．')
  await page.keyboard.press('Meta+Shift+s')
  await page.keyboard.type('一言のつもり')
  await page.keyboard.press('Meta+Enter')
  await expect(page.getByText('コミットしました（1章）')).toBeVisible()
  expect((await latest(page)).message).toBe('一言のつもり')
  expect(await app.read(TIME)).toContain('甲．')
  expect(await app.read(TIME)).not.toContain('一言')

  // 変更が本当にないときも、原稿には入らない
  await app.manuscript.focus()
  await page.keyboard.press('Meta+Shift+s')
  await expect(app.pane('履歴').getByText('変更はありません。')).toBeFocused()
  await page.keyboard.type('x')
  await app.save()
  expect(await app.read(TIME)).not.toContain('甲．x')
})

test('git が使えないときは、次にすることを言う', async ({ app, page }) => {
  const pane = app.pane('履歴')
  const answer = (state: string) =>
    page.evaluate((state) => {
      const { git } = window.__desk!.project.backend
      const old = git.state.bind(git)
      git.state = state === 'NO_GIT' ? () => Promise.reject(new Error('NO_GIT')) : async () => ({ ...(await old()), ...JSON.parse(state) })
      window.dispatchEvent(new Event('focus'))
    }, state)
  await page.keyboard.press('Meta+4')
  await answer('{"identity":false}')
  await expect(pane).toContainText('コミットに使う名前とメールアドレスが設定されていません')
  await expect(pane.getByRole('button', { name: /最初のコミットを作成/ })).toBeDisabled()
  await answer('{"busy":"rebase"}')
  await expect(pane).toContainText('Git の操作が完了していません（rebase）')
  await answer('{"repo":false}')
  await expect(pane.getByRole('button', { name: 'バージョン管理を開始' })).toBeVisible()
  await answer('NO_GIT')
  await expect(pane).toContainText('xcode-select --install')
})

test('段落の印から、動かす、校正する、メモを追加', async ({ app, page }) => {
  const order = () => page.locator('.manuscript > :is(p, ul)').allTextContents()
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  const menu = async (name: RegExp) => {
    await page.getByRole('button', { name: '段落の操作' }).and(page.locator('.is-here')).click()
    await page.getByRole('menuitem', { name }).click()
  }
  const before = await order()
  await menu(/上へ移動/)
  expect((await order()).findIndex((t) => t.startsWith('NTPは'))).toBe(before.findIndex((t) => t.startsWith('NTPは')) - 1)
  await page.keyboard.press('Control+Meta+ArrowDown')
  expect(await order()).toEqual(before)
  await menu(/この段落を校正/)
  await expect(app.pane('校正')).toBeVisible()
  expect(await page.evaluate(() => window.__desk!.state.doc.textBetween(window.__desk!.state.selection.from, window.__desk!.state.selection.to))).toMatch(/^NTPは.*狂う．$/)
  await menu(/メモを追加/)
  await expect(page.getByRole('textbox', { name: '新しいメモ' })).toBeFocused()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '段落の操作' }).and(page.locator('.is-here')).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu', { name: '段落の操作' })).toBeHidden()
  // Esc はメニューを閉じるだけで、右の欄は閉じない
  await expect(app.pane('校正')).toBeVisible()
})

test('参照を押すと相手が見え、⌘クリックで移り、⌘[ で戻る', async ({ app, page }) => {
  const ref = page.locator('.manuscript .cite.is-ref').first()
  await expect(ref).toHaveText('定義「先行関係」')
  await ref.click()
  const cited = page.locator('.field .cited')
  await expect(cited).toContainText('先行するといい')
  await page.keyboard.press('Escape')
  await ref.click({ modifiers: ['Meta'] })
  await expect.poll(() => page.evaluate(() => window.__desk!.unitHere()?.block)).toBe(await page.locator('.div-def').getAttribute('data-bid'))
  await expect(page.locator('.field')).toHaveCount(0)
  await page.keyboard.press('Meta+[')
  await expect.poll(() => page.evaluate(() => window.__desk!.unitHere()?.block)).toBe(await ref.locator('xpath=ancestor::p').getAttribute('data-bid'))
})

test('もう一方の周の章への案内は、本と同じ形で読め、押すと移る', async ({ page }) => {
  await page.addInitScript(() => {
    window.__fudeBook = {
      name: '2周の本',
      files: {
        '_quarto.yml': 'book:\n  chapters:\n    - index.qmd\n    - a.qmd\n    - b.qmd\n',
        'index.qmd': '# はじめに {.unnumbered}\n\n前書き．\n',
        'a.qmd': '# 時計 {#sec-a}\n\n::: {.tosecond to="sec-b"}\n証明する．\n:::\n\n本文．[@sec-b]を見よ．\n',
        'b.qmd': '# 時間の理論 {#sec-b}\n\n本文．\n',
      },
    }
  })
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.evaluate(() => window.__desk!.open('a.qmd'))
  await expect(page.locator('.manuscript .cite')).toHaveText('第2章')
  const guide = page.locator('.is-guide .div-label')
  await expect(guide).toHaveText('2周目 第2章『時間の理論』')
  await guide.click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe('b.qmd')
})

test('図や文献を変えたら、原稿と一緒にコミットする', async ({ app, page }) => {
  await commit(page, '最初')
  await expect(page.locator('.bar .news')).toHaveCount(0)
  await page.evaluate(async () => {
    const { project } = window.__desk!
    await project.addReference('@misc{x2020y,\n  title = {Y},\n}')
    await project.backend.writeText('figures/new.svg', '<svg/>', null)
    window.dispatchEvent(new Event('focus'))
  })
  await expect(page.locator('.bar .news')).toBeVisible()
  await page.keyboard.press('Meta+4')
  const pane = app.pane('履歴')
  await expect(pane.locator('.change', { hasText: '図・文献・設定' })).toContainText('2ファイル')
  await pane.getByRole('textbox', { name: 'コミットメッセージ' }).press('Meta+Enter')
  await expect(page.getByText('コミットしました（図・文献・設定）')).toBeVisible()
  expect((await latest(page)).files.map((f) => f.path).sort()).toEqual(['bib/references.bib', 'figures/new.svg'])
  expect((await latest(page)).message).toBe('図・文献・設定を編集')
})

test('段落に残した理由を、四つの問いでまとめて見る', async ({ app, page }) => {
  await commit(page, '最初')
  await append(app, '見積もりは遅延の差の半分だけ狂う．', '甲を足した．')
  await commit(page, '甲')
  await app.select('遅延の差の半分だけ')
  await page.keyboard.press('Meta+Shift+m')
  await page.keyboard.type('往復の式から')
  await page.keyboard.press('Meta+Enter')
  await app.caretAfter('甲を足した．')
  await page.keyboard.press('Meta+Alt+r')
  const dialog = page.getByRole('dialog', { name: 'この段落について' })
  const part = (name: string) => dialog.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await expect(part('理由').locator('.answer')).toHaveText('往復の式から')
  await expect(part('過去の表現').locator('.answer')).toContainText('見積もりは遅延の差の半分だけ狂う．')
  await expect(part('過去の表現').locator('.answer')).not.toContainText('甲を足した．')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  // 足りないものは、ここから残しに行ける
  await part('過去の表現').getByRole('button', { name: '過去の表現を表示' }).click()
  await expect(dialog).toBeHidden()
  await expect(app.pane('履歴')).toContainText('過去の表現が1件あります')
})

for (const width of [1440, 402])
  test.describe(`幅 ${width}`, () => {
    test.use({ viewport: { width, height: 874 } })
    test('最初のコミットの前は、比べ終わってもボタンが動かない', async ({ app, page }) => {
      await expect(app.manuscript).toBeVisible()
      // 章を比べる前の 20ms の間を、こちらで合図するまで延ばす。
      await page.evaluate(() => {
        const real = window.setTimeout
        const held: (() => void)[] = []
        let free = false
        window.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => (ms === 20 && !free ? held.push(f) : real(f, ms, ...rest))) as typeof setTimeout
        window.__next = () => ((free = true), held.forEach((f) => f()))
      })
      await page.keyboard.press('Meta+4')
      const pane = app.pane('履歴')
      const button = pane.getByRole('button', { name: /最初のコミットを作成/ })
      await expect(pane.getByText('比較中…')).toBeVisible()
      await expect(pane).toContainText('図・文献・設定')
      const before = await button.boundingBox()
      await page.evaluate(() => window.__next())
      await expect(pane.getByText('比較中…')).toHaveCount(0)
      await expect(pane.locator('.change', { hasText: '原稿' }).locator('.count')).toHaveText('3')
      expect(await button.boundingBox()).toEqual(before)
    })
  })
