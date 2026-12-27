import type { Page } from '@playwright/test'
import { CONSENSUS, expect, test, TIME } from './app'

test('打つと2秒で保存され、変わるのはその行だけ', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('例を挙げる．')
  await expect(page.getByRole('status').first()).toHaveText('編集中')
  await expect(page.getByRole('status').first()).toHaveText('保存済み')
  expect(await app.read(TIME)).toBe(before.replace('逆は成り立たない．', '逆は成り立たない．例を挙げる．'))
})

test('1文1行の原稿では、行の分け方が保たれる', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await app.caretAfter('分散システムには，全員が同じ時刻を読める時計がない．')
  await page.keyboard.type('時計はずれる．')
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('時計がない．\n', '時計がない．\n時計はずれる．\n'))
})

test('太字、記号からの変換、取り消し', async ({ app, page }) => {
  await app.select('情報の伝わり方')
  await page.keyboard.press('Meta+b')
  await app.save()
  expect(await app.read(TIME)).toContain('**情報の伝わり方**を見ればよい')
  await page.keyboard.press('Meta+z')
  await app.save()
  expect(await app.read(TIME)).toContain('には，情報の伝わり方を見ればよい')

  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('**強く**と$x_1$である．')
  await expect(app.paragraph('逆は成り立たない').locator('strong')).toHaveText('強く')
  await app.save()
  expect(await app.read(TIME)).toContain('逆は成り立たない．**強く**と$x_1$である．')
})

test('見出しと箇条書きを記号から作る', async ({ app, page }) => {
  await app.caretAfter('この仮定が崩れると，見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('### 小見出し')
  await page.keyboard.press('Enter')
  await page.keyboard.type('- 一つ')
  await page.keyboard.press('Enter')
  await page.keyboard.type('二つ')
  await app.save()
  expect(await app.read(TIME)).toContain('半分だけ狂う．\n\n### 小見出し\n\n- 一つ\n- 二つ\n- 時計は進みも遅れもする．\n- 合わせ直すと')
})

test('@ で参照を選んで入れ、/ から文献を選んで入れる', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('@hb')
  const menu = page.getByRole('listbox', { name: '参照' })
  await expect(menu.getByRole('option').first()).toContainText('先行関係')
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await page.keyboard.type('と /文献')
  await page.keyboard.press('Enter')
  const picker = page.getByRole('dialog', { name: '文献を引用' })
  await expect(picker).toBeVisible()
  await page.keyboard.type('matt')
  // 最後の1つは「検索して文献を追加」
  await expect(picker.getByRole('option')).toHaveCount(2)
  await page.keyboard.press('Tab')
  await page.keyboard.type('を見よ．')
  await app.save()
  expect(await app.read(TIME)).toMatch(/逆は成り立たない．\[@(def|sec)-hb\]と \[@mattern1989virtual\]を見よ．/)
})

test('/ の候補を Ctrl+N と Ctrl+P で移って選べる', async ({ app, page }) => {
  await app.caretAfter('この仮定が崩れると，見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  const list = page.getByRole('listbox', { name: '挿入' })
  const options = list.getByRole('option')
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+n')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+n')
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+p')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(list).toBeHidden()
  await page.keyboard.type('小見出しの題')
  await app.save()
  expect(await app.read(TIME)).toContain('### 小見出しの題')
})

test('/ で定理を入れ、ラベルを付ける', async ({ app, page }) => {
  await app.caretAfter('この仮定が崩れると，見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/teiri')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: /ブロックの種類とラベル/ })).toBeFocused()
  await page.keyboard.type('drift')
  await page.keyboard.press('Enter')
  await page.keyboard.type('時計は必ずずれる．')
  await app.save()
  expect(await app.read(TIME)).toContain('::: {#thm-drift}\n時計は必ずずれる．\n:::')
})

test('/ から参照の候補とメモの欄を開ける', async ({ app, page }) => {
  const cites = app.manuscript.locator('.cite')
  const before = await cites.count()
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/参照')
  await page.keyboard.press('Enter')
  const list = page.getByRole('listbox', { name: '参照' })
  await expect(list).toBeVisible()
  await list.getByRole('option').first().click()
  await expect(cites).toHaveCount(before + 1)
  await page.keyboard.press('Enter')
  await page.keyboard.type('/メモ')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'メモを追加' })).toBeVisible()
  await page.keyboard.type('あとで例を足す')
  await page.keyboard.press('Meta+Enter')
  await app.save()
  expect((await app.json('.fude/chapters/time.qmd.json')).notes[0].body).toBe('あとで例を足す')
  expect(await app.read(TIME)).not.toContain('/メモ')
})

test('数式を押すと、見ながら直せる', async ({ app, page }) => {
  await app.paragraph('水晶発振器').locator('.math').first().click()
  const field = page.getByRole('textbox', { name: '数式' })
  await expect(field).toHaveValue('\\rho')
  await field.fill('\\sigma')
  await expect(app.paragraph('水晶発振器').locator('.math').first()).toContainText('σ')
  await page.keyboard.press('Enter')
  await expect(field).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).toContain('ずれの速さを$\\sigma$とすると')
})

test('擬似コードを組み、壊れた書き方は理由を出す', async ({ app, page }) => {
  const block = app.manuscript.locator('.pseudocode')
  await expect(block).toContainText('procedure')
  await block.click()
  const field = page.getByRole('textbox', { name: '擬似コード' })
  const text = await field.inputValue()
  await field.fill(text.replace('\\EndProcedure\n\\end{algorithmic}', '\\end{algorithmic}'))
  await expect(block).toContainText('表示できません')
  await field.fill(text)
  await expect(block).not.toContainText('表示できません')
})

test('SVG の図と表が見える', async ({ app }) => {
  const img = app.manuscript.locator('figure img')
  await img.scrollIntoViewIfNeeded()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  await expect(app.manuscript.locator('table td').first()).toHaveText('Lamport')
})

test('変換中の Enter では、選択肢も段落も動かない', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'かんじ', selectionStart: 3, selectionEnd: 3 })
  await expect(app.paragraph('逆は成り立たない')).toContainText('かんじ')
  await cdp.send('Input.insertText', { text: '漢字' })
  await page.keyboard.type('を書く．')
  await app.save()
  expect(await app.read(TIME)).toContain('逆は成り立たない．漢字を書く．')
})

test('章を移っても、取り消しとカーソルが残る', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('消す文．')
  await app.row(/合意/).click()
  await expect(app.manuscript).toContainText('合意とは')
  await app.bar('戻る').click()
  await expect(app.manuscript).toContainText('消す文．')
  await page.evaluate(() => window.__desk!.view.focus())
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).not.toContainText('消す文．')
})

test('ほかで書き換えられたら、上書きせずに知らせる', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('こちらの編集．')
  await app.rewrite(TIME, 'NTPは', 'NTP（よその編集）は')
  await page.keyboard.press('Meta+s')
  const banner = page.getByRole('alert')
  await expect(banner).toContainText('別のアプリで変更されました')
  expect(await app.read(TIME)).not.toContain('こちらの編集．')
  await banner.getByRole('button', { name: '編集を破棄して再読み込み' }).click()
  await expect(banner).toBeHidden()
  await expect(app.manuscript).toContainText('よその編集')
  await expect(app.manuscript).not.toContainText('こちらの編集．')

  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('残す編集．')
  await app.rewrite(TIME, 'よその編集', 'また別の編集')
  await page.keyboard.press('Meta+s')
  await banner.getByRole('button', { name: 'この内容で上書き' }).click()
  await expect(banner).toBeHidden()
  expect(await app.read(TIME)).toContain('残す編集．')
})

test('1つの章がほかの変更とぶつかっても、書いている章は替わらない', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('こちらの編集．')
  await page.evaluate(
    async ([time, other]) => {
      const d = window.__desk!
      d.open(other)
      const now = (await d.project.backend.readText(time))!
      await d.project.backend.writeText(time, now.replace('NTPは', 'NTP（よその編集）は'), now)
      window.dispatchEvent(new Event('focus'))
    },
    [TIME, CONSENSUS],
  )
  await expect(page.getByRole('alert')).toContainText('別のアプリで変更されました')
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
})

test('1つの章がほかの変更とぶつかっているあいだも、ほかの章は自動で保存される', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('こちらの編集．')
  await app.rewrite(TIME, 'NTPは', 'NTP（よその編集）は')
  await page.keyboard.press('Meta+s')
  const banner = page.getByRole('alert')
  await expect(banner).toContainText('別のアプリで変更されました')
  await app.show(CONSENSUS)
  await app.caretAfter('選んだ値は後から変わらない．')
  await page.keyboard.type('別の章の編集．')
  await expect.poll(() => app.read(CONSENSUS), { timeout: 6000 }).toContain('別の章の編集．')
  await page.keyboard.type('続き．')
  await expect.poll(() => app.read(CONSENSUS), { timeout: 6000 }).toContain('別の章の編集．続き．')
  // ほかのアプリに移るときは、待たずに書く
  await page.keyboard.type('さらに続き．')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect.poll(() => app.read(CONSENSUS), { timeout: 1000 }).toContain('続き．さらに続き．')
  // ぶつかった章は、本人が決めるまで書かない
  await expect(banner).toBeVisible()
  expect(await app.read(TIME)).not.toContain('こちらの編集．')
  await banner.getByRole('button', { name: 'この内容で上書き' }).click()
  await expect(banner).toBeHidden()
  expect(await app.read(TIME)).toContain('こちらの編集．')
})

test('編集していなければ、ほかの変更を黙って取り込む', async ({ app, page }) => {
  await app.rewrite(TIME, 'NTPは', 'NTP（更新）は')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.manuscript).toContainText('NTP（更新）は')
  await expect(page.getByRole('alert')).toBeHidden()
})

test('Zen では原稿だけになり、いまの段落が浮かぶ', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await expect(page.getByRole('navigation', { name: '本のアウトライン' })).toBeHidden()
  const color = (text: string) => app.paragraph(text).evaluate((p) => getComputedStyle(p).opacity + getComputedStyle(p).color)
  await expect.poll(async () => (await color('逆は成り立たない')) !== (await color('NTPは'))).toBe(true)
  await page.keyboard.type('集中して書く．')
  const y = await app.paragraph('逆は成り立たない').evaluate((p) => p.getBoundingClientRect().top)
  expect(y).toBeGreaterThan(250)
  expect(y).toBeLessThan(600)
  await page.keyboard.press('Escape')
  await expect(page.locator('.app.is-zen')).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).toContain('集中して書く．')
})

test('原稿の中を探し、置き換え、1回で取り消す', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await app.caretAfter('この章では，時刻のかわりに')
  await page.keyboard.press('Meta+f')
  const bar = page.getByRole('search', { name: '本文の検索' })
  const field = bar.getByRole('textbox', { name: '検索する文字列' })
  await expect(field).toBeFocused()
  await field.fill('時刻')
  const count = bar.getByRole('status')
  // カーソルより後ろの最初の所から始まる
  await expect(count).toHaveText('3/4')
  await field.press('Enter')
  await expect(count).toHaveText('4/4')
  await page.keyboard.press('Meta+Shift+g')
  await expect(count).toHaveText('3/4')
  // 本全体では、次の章へ続く
  await field.fill('止まったプロセスと')
  await expect(count).toHaveText('見つかりません')
  await bar.getByRole('button', { name: '本全体' }).click()
  await field.press('Enter')
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe('chapters/consensus.qmd')
  await bar.getByRole('button', { name: '本全体' }).click()

  await app.show(TIME)
  await page.keyboard.press('Meta+Alt+f')
  await field.fill('時刻')
  await bar.getByRole('textbox', { name: '置換後の文字列' }).fill('時点')
  await bar.getByRole('button', { name: '章内すべて置換' }).click()
  await expect(count).toHaveText('見つかりません')
  await field.press('Escape')
  await expect(bar).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).not.toContain('時刻')
  await page.keyboard.press('Meta+z')
  await app.save()
  expect(await app.read(TIME)).toBe(before)
})

test('本全体を探して一覧から移り、まとめて置換して、まとめて取り消す', async ({ app, page }) => {
  page.on('dialog', (d) => void d.accept())
  const paths = await page.evaluate(() => window.__desk!.project.order)
  const all = async () => Promise.all(paths.map((p) => app.read(p)))
  const before = await all()
  const word = 'プロセス'
  const total = before.join('\n').split(word).length - 1
  await page.keyboard.press('Meta+Shift+f')
  const bar = page.getByRole('search', { name: '本文の検索' })
  const field = bar.getByRole('textbox', { name: '検索する文字列' })
  await field.fill(word)
  const list = bar.getByRole('list', { name: '検索結果' })
  await expect(list.locator('.group')).not.toHaveCount(0)
  expect(await list.getByRole('listitem').count()).toBeGreaterThan(3)
  // ほかの章の行を押すと、その章へ移る。一覧は残る
  await list.getByRole('listitem').last().click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).not.toBe(TIME)
  await expect(list).toBeVisible()

  await page.keyboard.press('Meta+Alt+f')
  await bar.getByRole('textbox', { name: '置換後の文字列' }).fill('ぷろせす')
  await bar.getByRole('button', { name: '本全体で置換' }).click()
  await expect(page.locator('.toast')).toContainText('か所を置換しました')
  await app.save()
  const after = (await all()).join('\n')
  expect(after.split('ぷろせす').length - 1).toBeGreaterThan(3)
  expect(after.split('ぷろせす').length + after.split(word).length - 2).toBe(total)
  await page.locator('.toast').getByRole('button', { name: '取り消す' }).click()
  await expect(page.locator('.toast')).toContainText('置換を取り消しました')
  await app.save()
  expect(await all()).toEqual(before)
})

test('数式の欄で命令の候補を選ぶ。最後まで打ったときの Enter は、欄を閉じる', async ({ app, page }) => {
  await page.evaluate(() => {
    const { project } = window.__desk!
    project.notation = { hb: { args: 0, note: '先行関係' } }
    Object.assign(project.macros, { '\\hb': '\\prec' })
  })
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Control+m')
  const list = page.getByRole('listbox', { name: '命令の候補' })
  await page.keyboard.type('e \\h')
  await expect(list.getByRole('option').first()).toContainText('先行関係')
  await page.keyboard.press('Tab')
  await page.keyboard.type(" e' \\to \\fra")
  await page.keyboard.press('Tab')
  await page.keyboard.type('a')
  await expect(page.getByRole('textbox', { name: '数式' })).toHaveValue("e \\hb e' \\to \\frac{a}{}")
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('\\rho')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: '数式' })).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).toContain("$e \\hb e' \\to \\frac{a}{\\rho}$")
})

test('書きかけの数式では、前に組めた形を残す。閉じたら、書いてあるとおりに出す', async ({ app, page }) => {
  const block = app.manuscript.locator('.math-block').first()
  await block.click()
  await page.keyboard.type(' \\fra')
  await expect(block).toHaveClass(/is-stale/)
  await expect(block.locator('.katex')).not.toHaveCount(0)
  await page.keyboard.press('Meta+Enter')
  await expect(block).not.toHaveClass(/is-stale/)
  await expect(block.locator('.broken')).toHaveText("L(e) < L(e') \\fra")
  await page.keyboard.press('Meta+z')
})

test('目次から原稿の段落を押しても、画面は動かず、押した所にカーソルが入る', async ({ app, page }) => {
  // WebKit は、`preventScroll` を付けて呼んでも、前にカーソルのあった所まで送る。Chromium で、それをまねる。
  await page.evaluate(() => {
    const { focus } = HTMLElement.prototype
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, options)
      if (this.matches('.manuscript')) this.closest('.sheet')!.scrollTop = 0
    }
  })
  await app.tree.focus()
  const p = app.manuscript.locator(':scope > p').nth(5)
  await p.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const top = () => page.evaluate(() => document.querySelector('.sheet')!.scrollTop)
  const before = await top()
  expect(before).toBeGreaterThan(100)
  const box = (await p.boundingBox())!
  await page.mouse.click(box.x + 60, box.y + 12)
  await expect(app.manuscript).toBeFocused()
  expect(await top()).toBe(before)
  expect(await p.textContent()).toContain(await page.evaluate(() => window.__desk!.state.selection.$from.parent.textContent.slice(0, 8)))
})

test('段落を押しているあいだに画面が動いて、余白で離しても、段落を足さない', async ({ app, page }) => {
  const last = app.manuscript.locator(':scope > p').last()
  await last.evaluate((el) => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
  const count = () => page.evaluate(() => window.__desk!.state.doc.childCount)
  const before = await count()
  const box = (await last.boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 12)
  await page.mouse.down()
  await page.evaluate(() => (document.querySelector('.sheet')!.scrollTop = 1e6))
  await page.mouse.up()
  expect(await count()).toBe(before)
})

test('移動した先は端から離し、端の近くの行で打っても画面を動かさない', async ({ app, page }) => {
  // 画面のほうに余白を付けると、WebKit は端の近くの行を見えていないとみなし、打つたびに中央へ送る。Chromium では起こらないので、付け方を確かめる。
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.sheet')!).scrollPaddingBottom)).toBe('auto')
  const p = app.manuscript.locator(':scope > p').last()
  const below = () => p.evaluate((el) => el.closest('.sheet')!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom)
  await page.evaluate(() => (document.querySelector('.sheet')!.scrollTop = 0))
  expect(await below()).toBeLessThan(0)
  await p.evaluate((el) => el.scrollIntoView({ block: 'nearest', behavior: 'instant' }))
  expect(await below()).toBeGreaterThan(80)
  expect(await below()).toBeLessThan(130)
})

/** 描き終わるのを待って、画面の高さと、カーソルの上下の余りを見る。 */
const look = (page: Page) =>
  page.evaluate(() => new Promise<{ top: number; above: number; below: number; line: number; text: boolean }>((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const sheet = document.querySelector<HTMLElement>('.sheet')!
    const box = sheet.getBoundingClientRect()
    const { view, state } = window.__desk!
    const caret = view.coordsAtPos(state.selection.head)
    done({ top: sheet.scrollTop, above: caret.top - box.top, below: box.bottom - caret.bottom, line: parseFloat(getComputedStyle(view.dom).lineHeight), text: state.selection.empty })
  }))))
/** カーソルの行を、画面の下端に付ける。 */
const toBottom = (page: Page) => page.evaluate(() => {
  const sheet = document.querySelector<HTMLElement>('.sheet')!
  const { view, state } = window.__desk!
  sheet.scrollTop += view.coordsAtPos(state.selection.head).bottom - sheet.getBoundingClientRect().bottom + 4
})

for (const zen of [false, true]) {
  test(`矢印キーで章を通しても、一度に数行しか送らない（${zen ? 'Zen' : 'ふだん'}）`, async ({ app, page }) => {
    await app.caretAfter('分散システムには')
    if (zen) await page.keyboard.press('Meta+.')
    if (zen) await expect(page.locator('.app.is-zen')).toBeVisible()
    for (const key of ['ArrowDown', 'ArrowUp']) {
      let last = await look(page)
      const start = last.top
      for (let i = 0; i < 45; i++) {
        await page.keyboard.press(key)
        const now = await look(page)
        // 図や擬似コードも、3行ずつ送る。
        expect(Math.abs(now.top - last.top)).toBeLessThanOrEqual(now.line * 3 + 2)
        if (now.text && now.top !== last.top) expect(Math.min(now.above, now.below)).toBeGreaterThan(0)
        last = now
      }
      expect(Math.abs(last.top - start)).toBeGreaterThan(300)
    }
  })
}

test('Zen でも、画面の端でなければ、書いても動かしても画面は動かない', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  const before = { y: await page.evaluate(() => window.__desk!.view.coordsAtPos(window.__desk!.state.selection.head).top) }
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  // 入っても、書いている行は、窓の中の同じ高さに残る。
  const now = await look(page)
  const box = await page.evaluate(() => document.querySelector('.sheet')!.getBoundingClientRect().top)
  expect(Math.abs(now.above + box - before.y)).toBeLessThan(2)
  const { top } = await look(page)
  await page.keyboard.type('書く．')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  expect((await look(page)).top).toBe(top)
})

test('変換しながら下端で打っても、画面は1行ずつしか動かない', async ({ app, page }) => {
  await app.manuscript.locator(':scope > p').nth(5).click({ position: { x: 60, y: 12 } })
  await toBottom(page)
  const cdp = await page.context().newCDPSession(page)
  let last = await look(page)
  for (let n = 5; n <= 120; n += 5) {
    await cdp.send('Input.imeSetComposition', { text: 'か'.repeat(n), selectionStart: n, selectionEnd: n })
    const now = await look(page)
    expect(now.top - last.top).toBeLessThanOrEqual(now.line * 2 + 2)
    expect(now.below).toBeGreaterThan(0)
    last = now
  }
  await cdp.send('Input.insertText', { text: 'か' })
})

test('打った直後に自分で送っても、書いていた所へ引き戻されない', async ({ app, page }) => {
  await app.caretAfter('分散システムには')
  const { top } = await look(page)
  // 忙しいと、打ったあとの後始末より先に、次の操作が届く。同じ順になるように、ひと続きに起こす。
  const moved = (jump: number) => page.evaluate((jump) => {
    const { view } = window.__desk!
    const sheet = document.querySelector<HTMLElement>('.sheet')!
    view.dom.dispatchEvent(new InputEvent('beforeinput', { bubbles: true }))
    view.dispatch(view.state.tr.insertText('あ'))
    // WebKit が、打った行を画面の中央へ飛ばすのをまねる。
    sheet.scrollTop += jump
    sheet.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 400 }))
    sheet.scrollTop += 400
  }, jump)
  await moved(0)
  expect((await look(page)).top).toBe(top + 400)
  await page.evaluate((top) => (document.querySelector('.sheet')!.scrollTop = top), top)
  await look(page)
  await moved(200)
  expect((await look(page)).top).toBe(top + 400)
})

test('下が切れた擬似コードを押しても、画面は動かない', async ({ app, page }) => {
  const code = app.manuscript.locator(':scope > .pseudocode, :scope > :has(.ps-root)').first()
  await code.evaluate((el) => {
    const sheet = el.closest('.sheet')!
    sheet.scrollTop += el.getBoundingClientRect().top - sheet.getBoundingClientRect().bottom + 60
  })
  const { top } = await look(page)
  const box = (await code.boundingBox())!
  await page.mouse.click(box.x + 200, box.y + 30)
  expect((await look(page)).top).toBe(top)
})

test('読み直しを待つあいだに章を替えても、別の章に中身が入らない', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(
    async ([time, other]) => {
      const d = window.__desk!
      const { backend } = d.project
      const real = backend.readText
      const now = (await real(time))!
      await backend.writeText(time, now.replace('NTPは', 'NTP（よその編集）は'), now)
      let go = () => {}
      const gate = new Promise<void>((done) => (go = done))
      backend.readText = async (path) => (path === time && (await gate), real(path))
      const done = d.reload(time)
      d.show(other)
      go()
      await done
      backend.readText = real
    },
    [TIME, CONSENSUS],
  )
  await expect(app.manuscript).toContainText('合意とは')
  await app.caretAfter('選んだ値は後から変わらない．')
  await page.keyboard.type('書き足す．')
  await app.save()
  const text = (await app.read(CONSENSUS))!
  expect(text).toContain('# 合意')
  expect(text).toContain('書き足す．')
  expect(text).not.toContain('NTP')
  await app.show(TIME)
  await expect(app.manuscript).toContainText('よその編集')
})

test('行の端へ移るキーは、下に大きな図があっても横取りしない', async ({ app, page }) => {
  const press = async (key: string) => {
    const fig = app.manuscript.locator(':scope > figure, :scope > :has(> figure)').first()
    await fig.evaluate((el) => {
      const { view, state } = window.__desk!
      const at = state.doc.resolve(view.posAtDOM(el, 0)).before(1)
      const Text = state.selection.constructor as unknown as { create(doc: unknown, at: number): never }
      view.focus()
      view.dispatch(state.tr.setSelection(Text.create(state.doc, at - 3)))
    })
    await toBottom(page)
    return page.evaluate((key) => {
      const sheet = document.querySelector('.sheet')!
      const { scrollTop } = sheet
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      window.__desk!.view.dom.dispatchEvent(e)
      return { taken: e.defaultPrevented, moved: sheet.scrollTop !== scrollTop }
    }, key)
  }
  expect(await press('ArrowDown')).toEqual({ taken: true, moved: true })
  expect(await press('End')).toEqual({ taken: false, moved: false })
})

test('窓の上端で書いていて Zen を出ても、書いている行が隠れない', async ({ app, page }) => {
  await app.manuscript.locator(':scope > p').nth(3).click({ position: { x: 60, y: 12 } })
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('.sheet')!
    const { view, state } = window.__desk!
    sheet.scrollTop += view.coordsAtPos(state.selection.head).top - sheet.getBoundingClientRect().top - 2
  })
  expect((await look(page)).above).toBeLessThan(5)
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeHidden()
  expect((await look(page)).above).toBeGreaterThanOrEqual(-1)
})
