import { devices } from '@playwright/test'
import { expect, test, TIME } from './app'

// iPhone と iPad の画面。指で押せる大きさか、欄が原稿を隠したままにならないかを見る。
const touch = { hasTouch: true, isMobile: true, deviceScaleFactor: 1, userAgent: devices['iPhone 15'].userAgent }

test.describe('iPhone の幅', () => {
  test.use({ ...touch, viewport: { width: 402, height: 874 } })

  test('読む状態で開き、触ってもキーボードを出さない', async ({ app, page }) => {
    const editable = () => page.evaluate(() => window.__desk!.view.editable)
    const block = () => page.evaluate(() => window.__desk!.wordingHere()?.block)
    const before = await block()
    await app.manuscript.locator('p', { hasText: 'NTPは' }).tap()
    expect(await editable()).toBe(false)
    expect(await page.evaluate(() => window.__desk!.view.hasFocus())).toBe(false)
    // メモや過去の表現のために、押した段落が「いまの段落」になる。
    expect(await block()).not.toBe(before)
    // 参照を押すと、直す欄ではなく、相手の題と移るボタンが出る。
    await app.manuscript.locator('.cite.is-ref').first().tap()
    await expect(page.locator('.cited').first()).toBeVisible()
    await expect(page.locator('.field textarea')).toHaveCount(0)
    await app.manuscript.locator('h1').tap()
    await expect(page.locator('.cited')).toHaveCount(0)
    await page.getByRole('button', { name: '編集', exact: true }).tap()
    expect(await editable()).toBe(true)
    await expect(page.getByRole('toolbar', { name: '編集ツール' })).toBeVisible()
    await expect(page.getByRole('button', { name: '編集', exact: true })).toBeHidden()
  })

  test('読むだけの画面では、文を選んでも、原稿を変える操作を出さない', async ({ app, page }) => {
    await expect(app.manuscript).toBeVisible()
    await page.evaluate(() => {
      const d = window.__desk!
      const at = d.state.doc.children.slice(0, 2).reduce((n, x) => n + x.nodeSize, 0) + 1
      d.editor.commands.setTextSelection({ from: at, to: at + 8 })
    })
    const bar = page.getByRole('toolbar', { name: '編集ツール' })
    await expect(bar.getByRole('button', { name: 'メモ' })).toBeVisible()
    await bar.getByRole('button', { name: 'その他の操作' }).tap()
    await expect(page.getByRole('menuitem', { name: '選択範囲を読み上げ' })).toBeVisible()
    for (const name of ['斜体', '上へ移動', '下へ移動', '原稿から外してメモに残す', 'ルビを追加…']) await expect(page.getByRole('menuitem', { name })).toHaveCount(0)
  })

  test('つながりの印が、本文の文字に重ならない', async ({ app, page }) => {
    await page.evaluate((file) => {
      const { project } = window.__desk!
      const [a, b] = ['水晶発振器', 'NTPは'].map((text) => {
        let block = ''
        project.chapter(file).doc.forEach((n) => void (n.textContent.includes(text) && (block ||= n.attrs.bid)))
        return { file, block }
      })
      return project.addEdge(a, b)
    }, TIME)
    const mark = page.locator('.link-mark').first()
    await expect(mark).toBeVisible()
    const text = (await app.manuscript.locator('p', { hasText: 'NTPは' }).boundingBox())!
    const box = (await mark.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(text.x)
  })

  test('章の終わりから次の章へ進み、前の場所へ戻れる', async ({ app, page }) => {
    const back = page.locator('.bar').getByRole('button', { name: '戻る' })
    await expect(back).toHaveCount(0)
    const next = page.locator('.next-chapter button')
    await next.scrollIntoViewIfNeeded()
    const name = (await next.locator('span').textContent())!.trim().split(' ').at(-1)!
    await next.tap()
    await expect(app.manuscript.locator('h1')).toContainText(name)
    await back.tap()
    await expect(app.manuscript.locator('h1')).toContainText('時間と順序')
  })

  test('いまの節のメモを1行で見せ、シートで全文を読み、片付ける', async ({ app, page }) => {
    await page.evaluate(() => {
      const desk = window.__desk!
      for (const body of [`一つ目の覚え書き${'長い'.repeat(40)}`, '二つ目の覚え書き']) desk.addNote({ block: desk.wordingHere()!.block, quote: null }, body, 'memo')
    })
    const line = page.locator('.notes-line')
    await expect(line).toContainText('一つ目の覚え書き')
    await expect(line).toContainText('ほか1')
    // 長いメモでも、画面を押し広げない。
    expect(await page.locator('.bar').evaluate((el) => el.getBoundingClientRect().width)).toBe(402)
    await line.tap()
    const sheet = page.getByRole('dialog', { name: 'この節のメモ' })
    await sheet.locator('.memo', { hasText: '一つ目' }).getByRole('button', { name: '解決' }).tap()
    await expect(sheet.getByRole('region', { name: '解決済みのメモ' })).toContainText('一つ目')
    await sheet.locator('.memo', { hasText: '二つ目' }).getByRole('button', { name: '編集' }).tap()
    await sheet.getByRole('textbox', { name: 'メモ' }).fill('直した覚え書き')
    await sheet.getByRole('button', { name: '追加' }).tap()
    await sheet.getByRole('button', { name: '閉じる' }).tap()
    await expect(line).toContainText('直した覚え書き')
  })

  test('横にはみ出さず、押すものは指で押せる大きさ', async ({ app, page }) => {
    await page.getByRole('button', { name: '編集', exact: true }).tap()
    const bar = page.getByRole('toolbar', { name: '編集ツール' })
    await expect(bar).toBeVisible()
    const small = async () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.bar button, .touch-bar button, .side button, .side .row.chapter, .pulldown button')]
          .filter((el) => el.getClientRects().length)
          .map((el) => ({ el, r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.height < 33 || r.width < 33 || r.left < 0 || (r.right > innerWidth + 1 && r.left < innerWidth))
          .map(({ el, r }) => `${el.className} ${el.textContent} ${Math.round(r.width)}×${Math.round(r.height)}`),
      )
    expect(await small()).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.locator('.touch-menu > button').tap()
    expect(await small()).toEqual([])
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'サイドバーを表示' }).tap()
    expect(await small()).toEqual([])
    // 章を選ぶと、サイドバーは閉じて原稿が見える。
    await app.row(/合意/).first().tap()
    await expect(page.getByRole('navigation', { name: '本のアウトライン' })).toBeHidden()
    await expect(app.manuscript.locator('h1')).toContainText('合意')
  })

  test('右の欄は画面いっぱいに出て、段落へ移ると閉じる', async ({ app, page }) => {
    await page.getByRole('button', { name: '編集', exact: true }).tap()
    await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
    await page.keyboard.type('甲．')
    await page.locator('.touch-menu > button').tap()
    await page.getByRole('menuitem', { name: '履歴' }).tap()
    const pane = app.pane('履歴')
    await pane.getByRole('button', { name: /最初のコミットを作成/ }).tap()
    await expect(pane).toContainText('前回のコミットから変更はありません。')
    await page.evaluate(() => window.__desk!.save())
    expect(await page.locator('.side-pane').evaluate((el) => el.getBoundingClientRect().width)).toBe(402)
    await page.getByRole('button', { name: '閉じる' }).first().tap()
    await expect(pane).toBeHidden()

    await page.locator('.touch-menu > button').tap()
    await page.getByRole('menuitem', { name: '校正' }).tap()
    // AI は API で使える。textlint は、コマンドなので Mac だけ。
    await expect(app.pane('校正').getByRole('button', { name: 'AI で校正' })).toBeVisible()
    await expect(app.pane('校正').getByRole('button', { name: 'textlint を実行' })).toHaveCount(0)
    await page.evaluate((p) => window.__desk!.reveal(p, { block: window.__desk!.state.doc.child(1).attrs.bid, quote: null }), TIME)
    await expect(app.pane('校正')).toBeHidden()
  })

  test('下の帯から、定理を入れ、文にメモを付け、取り消す', async ({ app, page }) => {
    await page.getByRole('button', { name: '編集', exact: true }).tap()
    await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
    const bar = page.getByRole('toolbar', { name: '編集ツール' })
    // 選ばずにやめたら、入れた文字も段落も残さない。
    const blocks = () => page.evaluate(() => window.__desk!.state.doc.childCount)
    const before = await blocks()
    await bar.getByRole('button', { name: '挿入' }).tap()
    await page.getByRole('listbox').getByRole('button', { name: '閉じる' }).tap()
    expect(await blocks()).toBe(before)
    await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
    await bar.getByRole('button', { name: '参照' }).tap()
    await expect(page.getByRole('listbox')).toBeVisible()
    await app.caretAfter('NTPは時計を合わせるための手順である．')
    expect(await page.evaluate(() => window.__desk!.state.doc.textContent.includes('@'))).toBe(false)

    await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
    await bar.getByRole('button', { name: '挿入' }).tap()
    await page.getByRole('option', { name: '定理' }).first().tap()
    const theorems = app.manuscript.locator('.div-label', { hasText: '定理' })
    await expect(theorems.first()).toBeVisible()
    // 名前の欄が開いているあいだ、帯は隠れる。閉じると戻り、取り消すと、入れた定理がなくなる。
    await page.locator('.field').getByRole('button', { name: '完了' }).tap()
    const count = await theorems.count()
    await expect(bar.getByRole('button', { name: '取り消す' })).toBeEnabled()
    for (let i = 0; i < 4 && (await theorems.count()) === count; i++) await bar.getByRole('button', { name: '取り消す' }).tap()
    await expect(theorems).toHaveCount(count - 1)

    await page.evaluate(() => {
      const { view, state } = window.__desk!
      let at = 0
      state.doc.descendants((n, pos) => void (n.isText && n.text!.includes('NTPは') && (at ||= pos + n.text!.indexOf('NTPは'))))
      view.focus()
      const range = document.createRange()
      const [a, b] = [view.domAtPos(at), view.domAtPos(at + 4)]
      range.setStart(a.node, a.offset)
      range.setEnd(b.node, b.offset)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    })
    await expect(bar.getByRole('button', { name: '根拠' })).toBeVisible()
    // 選んだ所の上には、iOS のメニューが出る。fude の吹き出しは重ねない。
    await expect(page.getByRole('toolbar', { name: '選択したテキスト' })).toHaveCount(0)
    await bar.getByRole('button', { name: 'メモ' }).tap()
    await page.getByRole('textbox', { name: '新しいメモ' }).fill('指で付けた')
    await page.keyboard.press('Meta+Enter')
    await expect.poll(() => page.evaluate((p) => window.__desk!.project.chapter(p).sidecar.notes.some((n) => n.body === '指で付けた'), TIME)).toBe(true)
  })
})

test.describe('iPad の幅', () => {
  test.use({ ...touch, viewport: { width: 834, height: 1210 } })

  test('空の節の線を押すと、見出しではなく、その下に書ける', async ({ page }) => {
    await page.addInitScript(() => (window.__fudeBook = { name: '本', files: { 'index.qmd': '# 題\n\n本文\n\n## 節\n\n## 次の節\n\n文\n' } }))
    await page.goto('/')
    const line = page.locator('.manuscript div.room').first()
    await line.scrollIntoViewIfNeeded()
    await line.tap()
    await page.keyboard.type('書いた')
    const { parent, before } = await page.evaluate(() => {
      const { $from } = window.__desk!.state.selection
      return { parent: `${$from.parent.type.name}:${$from.parent.textContent}`, before: $from.doc.child($from.index(0) - 1).type.name }
    })
    expect([parent, before]).toEqual(['paragraph:書いた', 'heading'])
  })

  test('原稿と欄を並べ、読むだけならキーボードを出さない', async ({ app, page }) => {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    const measure = () => app.manuscript.evaluate((el) => el.getBoundingClientRect().width)
    const wide = await measure()
    await app.bar('論理関係').tap()
    await expect(app.pane('論理関係')).toBeVisible()
    // 欄は下に出て、本文の幅は変わらない。
    expect(await measure()).toBe(wide)
    expect(await page.locator('.side-pane').evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(500)
    await app.bar('論理関係').tap()
    // 幕を押して閉じても、下の原稿には届かない。
    const caret = () => page.evaluate(() => window.__desk!.state.selection.from)
    const at = await caret()
    await page.getByRole('button', { name: 'サイドバーを表示' }).tap()
    await page.locator('.veil').tap({ position: { x: 600, y: 500 } })
    await expect(page.locator('.side')).toHaveCount(0)
    expect(await caret()).toBe(at)
    await page.getByRole('button', { name: 'サイドバーを表示' }).tap()
    await app.row(/合意/).first().tap()
    // 章を開いただけでは、原稿に焦点を移さない（画面のキーボードが出てしまうため）。
    expect(await page.evaluate(() => window.__desk!.view.hasFocus())).toBe(false)
  })

  test('キーボードが出ていても、通知の「元に戻す」が隠れない', async ({ app, page }) => {
    await expect(app.manuscript).toBeVisible()
    // 画面のキーボードは試験では出せないので、出たときの印だけを付ける。
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--tall', '700px')
      document.documentElement.toggleAttribute('data-keys', true)
      window.__desk!.say('試し', { name: '元に戻す', run: () => {} })
    })
    const box = (await page.locator('.toast').boundingBox())!
    expect(box.y + box.height).toBeLessThan(610)
    expect(box.y).toBeGreaterThan(400)
  })

  test('文を外してメモに残し、章を縦書きで確かめられる', async ({ app, page }) => {
    await page.evaluate(() => {
      const d = window.__desk!
      const at = d.state.doc.children.slice(0, 2).reduce((n, x) => n + x.nodeSize, 0) + 1
      d.editor.commands.setTextSelection({ from: at, to: at + 25 })
      d.view.focus()
    })
    const gone = '分散システムには，全員が同じ時刻を読める時計がない'
    await page.getByRole('toolbar', { name: '編集ツール' }).getByRole('button', { name: 'その他の操作' }).tap()
    await page.getByRole('menuitem', { name: '原稿から外してメモに残す' }).tap()
    await expect(app.manuscript).not.toContainText(gone)
    expect(await page.evaluate(() => window.__desk!.project.chapter(window.__desk!.path).sidecar.notes.at(-1)!.body)).toBe(gone)
    await page.getByRole('button', { name: '元に戻す' }).tap()
    await expect(app.manuscript).toContainText(gone)
    await page.locator('.touch-menu').getByRole('button', { name: 'その他の操作' }).tap()
    await page.getByRole('menuitem', { name: '縦書きで確認' }).tap()
    await expect(page.locator('.chapter-pane')).toBeVisible()
    expect(await page.locator('.chapter-pane').evaluate((el) => [...el.querySelectorAll('*')].some((x) => getComputedStyle(x).writingMode === 'vertical-rl'))).toBe(true)
  })

  test('過去の表現に戻したら、取り消すボタンが出る', async ({ app, page }) => {
    await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
    await page.evaluate(() => window.__desk!.sayUndoable('戻しました'))
    await page.keyboard.type('甲．')
    await expect(app.manuscript).toContainText('甲．')
    await page.locator('.toast').getByRole('button', { name: '取り消す' }).tap()
    await expect(app.manuscript).not.toContainText('甲．')
  })

  test('iCloud からダウンロード間は待ち、やめられる', async ({ page }) => {
    await page.addInitScript(() => {
      let left = 3
      const files = { 'index.qmd': '# 題\n\n本文\n' }
      window.__fudeBook = { name: '雲の本', files }
      const info = (away: number) => ({ name: '雲の本', path: '/雲の本', files: ['index.qmd'], quarto: null, away })
      window.__fudeShared = { backend: { currentProject: async () => info(3), awaited: async () => --left, openRecent: async () => info(0) } }
    })
    await page.goto('/')
    const dialog = page.getByRole('dialog', { name: 'iCloud からダウンロード' })
    await expect(dialog).toContainText('残り 3ファイル')
    await expect(page.getByRole('textbox', { name: '原稿' })).toContainText('本文')
    await expect(dialog).toBeHidden()
  })
})
