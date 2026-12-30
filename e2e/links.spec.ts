import { CONSENSUS, expect, test, TIME } from './app'

const META = `.fude/${TIME}.json`

test('文にメモを追加。原稿は変わらず、読み直しても同じ文に付く', async ({ app, page }) => {
  const before = await app.read(TIME)
  await app.note('往復の遅延が対称だと仮定', '出典を足す')
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  const meta = await app.json(META)
  expect(meta.notes[0]).toMatchObject({ body: '出典を足す', quote: { exact: '往復の遅延が対称だと仮定' } })

  await app.rewrite(TIME, 'NTPは時計を', 'まえに足した文．NTPは時計を')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.manuscript).toContainText('まえに足した文．')
  await expect(app.manuscript.locator('.pin-note')).toHaveText('往復の遅延が対称だと仮定')
  await expect(app.margin).toContainText('出典を足す')

  // 直して、片付けて、戻す。
  await app.margin.getByText('出典を足す').hover()
  await app.margin.getByRole('button', { name: '編集' }).click()
  await page.getByRole('textbox', { name: 'メモ', exact: true }).fill('出典は[@mattern1989virtual]')
  await page.keyboard.press('Meta+s')
  await app.save()
  expect((await app.json(META)).notes[0].body).toBe('出典は[@mattern1989virtual]')
  await app.margin.getByText('出典は').hover()
  await app.margin.getByRole('button', { name: '解決' }).click()
  await expect(app.manuscript.locator('.pin-note')).toHaveCount(0)
  await page.getByRole('button', { name: '取り消す' }).click()
  await expect(app.manuscript.locator('.pin-note')).toHaveText('往復の遅延が対称だと仮定')
})

test('Zen でメモを付けても、原稿には1文字も入らない', async ({ app, page }) => {
  const before = await app.read(TIME)
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await page.keyboard.press('Meta+Shift+m')
  await page.keyboard.type('あとで例を足す')
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.press('Meta+Shift+m')
  await page.keyboard.type('やめるメモ')
  await page.keyboard.press('Escape')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await page.keyboard.press('Meta+s')
  await page.keyboard.press('Escape')
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  expect((await app.json(META)).notes.map((n: { body: string }) => n.body)).toEqual(['あとで例を足す'])
})

test('Zen に入った直後にメモの欄を開いても、打った文は原稿に入らない', async ({ app, page }) => {
  const before = await app.read(TIME)
  await app.caretAfter('逆は成り立たない．')
  // 次の描画を待たずに、2つのキーを続けて押す
  await page.evaluate(() => {
    const press = (key: string, shiftKey = false) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === 'm' ? 'KeyM' : 'Period', metaKey: true, shiftKey, bubbles: true, cancelable: true }))
    press('.')
    press('m', true)
  })
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await page.keyboard.type('急いだメモ')
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.press('Meta+s')
  await page.keyboard.press('Escape')
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  expect((await app.json(META)).notes.map((n: { body: string }) => n.body)).toEqual(['急いだメモ'])
})

test('メモは文の高さに並び、重ならない', async ({ app, page }) => {
  for (const [text, body] of [['時計は進みも遅れもする', 'その一'], ['合わせ直すと', 'その二'], ['うるう秒', 'その三']]) await app.note(text, body)
  await expect(app.manuscript.locator('.pin-note')).toHaveText(['時計は進みも遅れもする', '合わせ直すと', 'うるう秒'])
  const { boxes, line } = await page.evaluate(() => ({
    boxes: [...document.querySelectorAll('.margin .memo')].map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.bottom]),
    line: document.querySelector('.pin-note')!.getBoundingClientRect().top,
  }))
  expect(boxes).toHaveLength(3)
  boxes.sort((a, b) => a[0] - b[0])
  for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1])
  expect(Math.abs(boxes[0][0] - line)).toBeLessThan(14)
})

test('文を消したメモは、はぐれとして残り、結び直せる', async ({ app, page }) => {
  await app.note('往復の遅延', '大事なメモ')
  await app.select('NTPは時計を合わせるための手順である．往復の遅延が対称だと仮定して，ずれを見積もる．この仮定が崩れると，見積もりは遅延の差の半分だけ狂う．')
  await page.keyboard.press('Backspace')
  const lost = page.getByRole('region', { name: 'リンク先のないメモ' })
  await expect(lost).toContainText('大事なメモ')
  await app.save()
  expect((await app.json(META)).notes[0].body).toBe('大事なメモ')
  await app.select('経過時間の計算')
  await lost.getByRole('button', { name: '選択したテキストにリンク' }).click()
  await expect(lost).toBeHidden()
  await expect(app.manuscript.locator('.pin-note')).toHaveText('経過時間の計算')
})

test('PDF の文を根拠にし、互いに行き来する', async ({ app, page }) => {
  await app.select('見積もりは遅延の差の半分だけ狂う')
  await app.bubble('根拠').click()
  const pane = app.pane('資料')
  await pane.getByRole('button', { name: /clocks\.pdf/ }).click()
  const sheet = pane.locator('[data-page="1"]')
  await expect(sheet).toHaveAttribute('data-drawn', 'true')
  await app.select('その差の半分だけ', '[data-page="1"] .textLayer')
  await pane.getByRole('button', { name: '根拠として設定' }).click()
  await expect(app.manuscript.locator('.pin-evidence')).toHaveText('見積もりは遅延の差の半分だけ狂う')
  await expect(pane.getByRole('button', { name: '根拠として設定' })).toBeHidden()
  await app.save()
  const [evidence] = (await app.json(META)).evidence
  expect(evidence).toMatchObject({ source: 'sources/clocks.pdf', target: { kind: 'text', page: 1 } })
  expect(evidence.target.quote.exact.replace(/\s/g, '')).toContain('その差の半分だけ')

  // 資料から原稿へ
  await app.show(CONSENSUS)
  await pane.getByRole('button', { name: '原稿の該当箇所を表示' }).first().click()
  await expect(app.manuscript.locator('.pin-evidence')).toBeInViewport()
  // 原稿から資料へ
  await pane.getByRole('button', { name: '← 一覧' }).click()
  await expect(pane.getByRole('button', { name: /clocks\.pdf/ })).toContainText('根拠 1')
  await page.getByRole('button', { name: /clocks\.pdf.*1ページ/ }).first().click()
  await expect(pane.locator('.mark.is-on').first()).toBeInViewport()
})

test('PDF の図と、画像の一部を領域で根拠にする', async ({ app, page }) => {
  await app.select('情報の伝わり方')
  await app.bubble('根拠').click()
  const pane = app.pane('資料')
  await pane.getByRole('button', { name: /clocks\.pdf/ }).click()
  await pane.getByRole('button', { name: '範囲を選択' }).click()
  const second = pane.locator('[data-page="2"]')
  await second.scrollIntoViewIfNeeded()
  const drag = async (el: typeof second, a: [number, number], b: [number, number]) => {
    await el.evaluate((e) => e.scrollIntoView({ block: 'start' }))
    const r = (await el.boundingBox())!
    await app.drag({ x: r.x + r.width * a[0], y: r.y + r.height * a[1] }, { x: r.x + r.width * b[0], y: r.y + r.height * b[1] })
  }
  await drag(second, [0.2, 0.15], [0.8, 0.4])
  await pane.getByRole('button', { name: '根拠として設定' }).click()

  await app.select('推移的')
  await page.keyboard.press('Meta+Shift+e')
  await pane.getByRole('button', { name: '← 一覧' }).click()
  await pane.getByRole('button', { name: /delay\.png/ }).click()
  await drag(pane.locator('[data-page="1"]'), [0.3, 0.3], [0.7, 0.6])
  await page.keyboard.press('Enter')
  await app.save()
  const { evidence } = await app.json(META)
  expect(evidence.map((e: { source: string }) => e.source)).toEqual(['sources/clocks.pdf', 'sources/delay.png'])
  await app.within('資料')
  expect(evidence[0].target).toMatchObject({ kind: 'area', page: 2 })
  const [x, y, w, h] = evidence[1].target.rect
  for (const [got, want] of [[x, 0.3], [y, 0.3], [w, 0.4], [h, 0.3]]) expect(Math.abs(got - want)).toBeLessThan(0.02)
})

test('段落をつなぎ、関連する段落をその場で読む', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.locator('.grip.is-here').click()
  await page.getByRole('menuitem', { name: /前提となる段落を追加/ }).click()
  const popup = page.getByRole('dialog', { name: '関連する段落' })
  await expect(page.getByRole('status').filter({ hasText: '前提となる段落' })).toBeVisible()
  await app.manuscript.locator('section.div', { hasText: 'のもとで' }).locator('p').first().click()
  // 結んだら、そのまま理由を書ける
  await expect(popup).toContainText('のもとで')
  await expect(popup.getByRole('textbox', { name: '論理関係の説明' })).toBeFocused()
  await page.keyboard.type('逆を考える')
  await page.keyboard.press('Escape')
  await expect(popup).toBeHidden()
  await page.getByRole('button', { name: '前提 1', exact: true }).click()
  await expect(popup).toContainText('のもとで')
  await page.keyboard.press('Escape')
  await app.save()
  const { edges } = await app.json('.fude/logic.json')
  expect(edges).toHaveLength(1)
  expect(edges[0].note).toBe('逆を考える')
})

/** 段落を文の一部で探して、つなぐ。 */
const link = (app: { page: import('@playwright/test').Page }, pairs: [string, string, string, string][]) =>
  app.page.evaluate((pairs) => {
    const { project } = window.__desk!
    const find = (file: string, text: string) => {
      let block = ''
      project.chapter(file).doc.forEach((n) => {
        if (!block && n.textContent.includes(text)) block = n.attrs.bid
      })
      if (!block) throw new Error(text)
      return { file, block }
    }
    return pairs.map(([f1, t1, f2, t2]) => project.addEdge(find(f1, t1), find(f2, t2)))
  }, pairs)

test('章をまたいでつなぎ、循環は断る', async ({ app, page }) => {
  expect(await link(app, [[TIME, 'NTPは', CONSENSUS, '非同期のシステムでは，止まった']])).toEqual([null])
  // 帰結の側から、元の段落を帰結に足そうとする。
  await app.show(CONSENSUS)
  await app.caretAfter('止まったプロセスと遅いプロセス')
  await page.getByRole('button', { name: '前提 1', exact: true }).click()
  await page.getByRole('button', { name: '帰結を追加' }).click()
  await app.row(/時間と順序/).click()
  await app.paragraph('NTPは').click()
  await expect(page.locator('.toast')).toContainText('循環するため関連付けられません')
  await app.save()
  expect((await app.json('.fude/logic.json')).edges).toHaveLength(1)

  // ほかの章の段落を選んだら、元の章に戻る
  await app.show(CONSENSUS)
  await app.caretAfter('止まったプロセスと遅いプロセス')
  await page.keyboard.press('Meta+Shift+l')
  await app.row(/時間と順序/).click()
  await app.paragraph('水晶発振器').click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
  await expect(page.getByRole('dialog', { name: '関連する段落' })).toContainText('水晶発振器')
})

test('全体図で選び、並べて読み、引いてつなぐ', async ({ app, page }) => {
  await link(app, [
    [TIME, '水晶発振器', TIME, 'NTPは'],
    [TIME, 'NTPは', TIME, '時刻を使わずに'],
    [TIME, '水晶発振器', CONSENSUS, '合意とは'],
  ])
  await app.bar('論理関係').click()
  const pane = app.pane('論理関係')
  await app.within('論理関係')
  await expect(pane.locator('.node')).toHaveCount(4)
  await pane.locator('.node', { hasText: '時刻を使わずに' }).click()
  await pane.locator('.node', { hasText: '水晶発振器' }).click({ modifiers: ['Shift'] })
  await pane.getByRole('button', { name: '選択した2段落を並べて表示' }).click()
  const units = pane.locator('.unit .reading')
  await expect(units).toHaveCount(2)
  await expect(units.first()).toContainText('水晶発振器') // 前提が先
  await expect(units.first().locator('.katex').first()).toBeVisible()

  await pane.getByRole('button', { name: '全体図' }).click()
  const node = (t: string) => pane.locator('[data-node]', { hasText: t })
  const key = await node('時刻を使わずに').getAttribute('data-node')
  const port = (await pane.locator(`[data-port="${key}"]`).boundingBox())!
  const to = (await node('合意とは').boundingBox())!
  await app.drag({ x: port.x + port.width / 2, y: port.y + port.height / 2 }, { x: to.x + 20, y: to.y + 20 })
  await expect(pane.locator('[data-edge]')).toHaveCount(4)
  // 逆向きに引くと循環になるので断る
  const key2 = await node('合意とは').getAttribute('data-node')
  const port2 = (await pane.locator(`[data-port="${key2}"]`).boundingBox())!
  const back = (await node('水晶発振器').boundingBox())!
  await app.drag({ x: port2.x + port2.width / 2, y: port2.y + port2.height / 2 }, { x: back.x + 20, y: back.y + 20 })
  await expect(pane.getByRole('alert')).toContainText('循環')
  await expect(pane.locator('[data-edge]')).toHaveCount(4)

  await node('NTPは').dblclick()
  await expect(pane.locator('.unit.is-focus')).toContainText('NTPは')
  await expect(pane.locator('.unit')).toHaveCount(3)
})

test('右の欄やメモを出し入れしても、本文の幅と、いま書いている行の高さは動かない', async ({ app, page }) => {
  await link(app, [[TIME, '水晶発振器', TIME, 'NTPは']])
  await app.caretAfter('逆は成り立たない．')
  const measure = () =>
    page.evaluate(() => {
      const sheet = document.querySelector('.sheet')!.getBoundingClientRect()
      const { view, state } = window.__desk!
      return {
        width: document.querySelector('.manuscript')!.getBoundingClientRect().width,
        y: view.coordsAtPos(state.selection.head).top,
        marks: [...document.querySelectorAll('.link-mark')].map((m) => m.getBoundingClientRect().left - sheet.left),
      }
    })
  for (const width of [1440, 1240, 1100]) {
    await page.setViewportSize({ width, height: 860 })
    const bare = await measure()
    expect(bare.width).toBe(612)
    for (const key of ['1', '2', '3']) {
      await page.keyboard.press(`Meta+${key}`)
      await expect(page.locator('.side-pane')).toBeVisible()
      const now = await measure()
      expect(now.width).toBe(612)
      expect(Math.abs(now.y - bare.y)).toBeLessThanOrEqual(1)
      expect(now.marks.length).toBeGreaterThan(0)
      for (const left of now.marks) expect(left).toBeGreaterThanOrEqual(0)
      await page.keyboard.press(`Meta+${key}`)
      await expect(page.locator('.side-pane')).toBeHidden()
    }
    await page.keyboard.press('Meta+\\')
    expect((await measure()).width).toBe(612)
    expect(Math.abs((await measure()).y - bare.y)).toBeLessThanOrEqual(1)
    await page.keyboard.press('Meta+\\')
  }
})

test('ラベルを替えると、本の中の参照も替わる。取り消せる', async ({ app, page }) => {
  const uses = async () => (await app.read(TIME))!.split('[@def-hb]').length - 1
  const before = await uses()
  expect(before).toBeGreaterThan(1)
  const definition = app.manuscript.locator('.div', { hasText: '次のいずれかが成り立つとき' }).first()
  await definition.hover()
  await definition.locator('.tag', { hasText: 'def-hb' }).first().click()
  const field = page.getByRole('textbox', { name: /ブロックの種類とラベル/ })
  await field.fill('{#def-before}')
  await field.press('Enter')
  await expect(page.locator('.toast')).toContainText('def-hb への参照を def-before に変更しました')
  await app.save()
  expect(await uses()).toBe(0)
  expect((await app.read(TIME))!.split('[@def-before]').length - 1).toBe(before)
  await page.locator('.toast').getByRole('button', { name: '取り消す' }).click()
  await app.save()
  expect(await uses()).toBe(before)
})

test('前提の文を書き換えると、頼っている段落が校正に出て、確かめると消える', async ({ app, page }) => {
  await page.evaluate(
    ([time, consensus]) => {
      const { project } = window.__desk!
      const at = (file: string, text: string) => project.chapter(file).doc.children.find((n) => n.type.name === 'paragraph' && n.textContent.includes(text))!.attrs.bid as string
      project.addEdge({ file: time, block: at(time, '少しずつ離れていく') }, { file: consensus, block: project.chapter(consensus).doc.children.find((n) => n.type.name === 'paragraph')!.attrs.bid as string })
    },
    ['chapters/time.qmd', 'chapters/consensus.qmd'],
  )
  await page.keyboard.press('Meta+3')
  const pane = app.pane('校正')
  const fold = pane.getByRole('button', { name: '前提が書き換わった段落 1件' })
  await expect(pane).toBeVisible()
  await expect(fold).toHaveCount(0)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('ただし温度で変わる．')
  await fold.click()
  const item = pane.locator('.finding', { hasText: '次のように変わりました' })
  await expect(item.locator('ins')).toContainText('ただし温度で変わる')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await item.getByRole('button', { name: '確認済みにする' }).click()
  await expect(fold).toHaveCount(0)
})

test('資料の名前が変わっても、根拠をつなぎ直せる', async ({ app, page }) => {
  await expect(app.manuscript).toBeVisible()
  await page.evaluate(() => {
    const { project, path } = window.__desk!
    const block = project.chapter(path).doc.child(1).attrs.bid
    for (const source of ['sources/古い名前.pdf', 'sources/古い名前.pdf', 'sources/clocks.pdf']) project.addEvidence(path, { block, quote: null }, { source, target: { kind: 'area', page: 1, rect: [0, 0, 1, 1] } })
  })
  const sources = () => page.evaluate(() => window.__desk!.project.chapter(window.__desk!.path).sidecar.evidence.map((e) => e.source))
  await page.keyboard.press('Meta+3')
  const review = app.pane('校正')
  await review.getByRole('button', { name: '見つからない資料 1件' }).click()
  await expect(review).toContainText('この資料は、sources フォルダにありません。2か所で根拠になっています。')
  await review.getByLabel('古い名前.pdf の代わりの資料').selectOption('sources/delay.png')
  expect(await sources()).toEqual(['sources/delay.png', 'sources/delay.png', 'sources/clocks.pdf'])
  await expect(review.getByRole('button', { name: /見つからない資料/ })).toHaveCount(0)
  await page.getByRole('button', { name: '元に戻す' }).click()
  expect(await sources()).toEqual(['sources/古い名前.pdf', 'sources/古い名前.pdf', 'sources/clocks.pdf'])
  await expect(review.getByRole('button', { name: '見つからない資料 1件' })).toBeVisible()
})

test('論理関係の操作を ⌘Z で取り消し、⇧⌘Z でやり直せ、原稿は戻らない', async ({ app, page }) => {
  await link(app, [
    [TIME, '水晶発振器', TIME, 'NTPは'],
    [TIME, 'NTPは', TIME, '時刻を使わずに'],
    [TIME, '水晶発振器', CONSENSUS, '合意とは'],
  ])
  // 1. 原稿を書き換える
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('追記した文．')
  await expect(app.manuscript).toContainText('追記した文．')

  // 2. 論理関係の全体図で矢印をつなぐ
  await app.bar('論理関係').click()
  const pane = app.pane('論理関係')
  await expect(pane.locator('[data-edge]')).toHaveCount(3)
  const node = (t: string) => pane.locator('[data-node]', { hasText: t })
  const key = await node('時刻を使わずに').getAttribute('data-node')
  const port = (await pane.locator(`[data-port="${key}"]`).boundingBox())!
  const to = (await node('合意とは').boundingBox())!
  await app.drag({ x: port.x + port.width / 2, y: port.y + port.height / 2 }, { x: to.x + 20, y: to.y + 20 })
  await expect(pane.locator('[data-edge]')).toHaveCount(4)

  // 3. ⌘Z で矢印が消え、原稿は変わらない
  await page.keyboard.press('Meta+z')
  await expect(pane.locator('[data-edge]')).toHaveCount(3)
  await expect(app.manuscript).toContainText('追記した文．')

  // 4. ⇧⌘Z で矢印をやり直す
  await page.keyboard.press('Meta+Shift+z')
  await expect(pane.locator('[data-edge]')).toHaveCount(4)
  await expect(app.manuscript).toContainText('追記した文．')

  // 5. 説明を入力して閉じたあと、⌘Z / ⇧⌘Z で説明が戻り・やり直せる
  await pane.locator('[data-edge]').last().click({ force: true })
  const noteField = pane.getByRole('textbox', { name: '論理関係の説明' })
  await expect(noteField).toBeFocused()
  await noteField.fill('大事な理由')
  await pane.getByRole('button', { name: '閉じる' }).click()
  await page.keyboard.press('Meta+z')
  await expect(pane).not.toContainText('大事な理由')
  await page.keyboard.press('Meta+Shift+z')
  await expect(pane).toContainText('大事な理由')

  // 6. 解除したときは「取り消す」ボタンでも ⌘Z でも説明ごと復元でき、原稿は変わらない
  await pane.locator('[data-edge]').last().click({ force: true })
  await pane.getByRole('button', { name: '解除' }).click()
  await expect(pane.locator('[data-edge]')).toHaveCount(3)
  await expect(page.locator('.toast')).toContainText('論理関係を解除しました')
  await page.locator('.toast').getByRole('button', { name: '取り消す' }).click()
  await expect(pane.locator('[data-edge]')).toHaveCount(4)
  await expect(pane).toContainText('大事な理由')
  await pane.locator('[data-edge]').last().click({ force: true })
  await pane.getByRole('button', { name: '解除' }).click()
  await expect(pane.locator('[data-edge]')).toHaveCount(3)
  await page.keyboard.press('Meta+z')
  await expect(pane.locator('[data-edge]')).toHaveCount(4)
  await expect(app.manuscript).toContainText('追記した文．')

  // 7. 履歴が空になるまで ⌘Z を押し続けても、原稿は変わらない
  for (let i = 0; i < 8; i++) await page.keyboard.press('Meta+z')
  await expect(pane.locator('[data-edge]')).toHaveCount(0)
  await expect(app.manuscript).toContainText('追記した文．')

  // 8. ⇧⌘Z で最初の矢印を戻せる
  await page.keyboard.press('Meta+Shift+z')
  await expect(pane.locator('[data-edge]')).toHaveCount(1)

  // 9. 原稿に戻って ⌘Z を押すと、原稿の編集が取り消される
  await app.caretAfter('追記した文．')
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).not.toContainText('追記した文．')
})

test('関連する段落の小窓で解除したあとも ⌘Z で戻り、原稿は変わらない', async ({ app, page }) => {
  await link(app, [[TIME, '水晶発振器', TIME, 'NTPは']])
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.type('残る文．')
  await expect(app.manuscript).toContainText('残る文．')

  await page.locator('.link-mark').first().click()
  const popup = page.getByRole('dialog', { name: '関連する段落' })
  await expect(popup).toBeVisible()
  await popup.getByRole('button', { name: '解除' }).click()
  await expect(popup.locator('[data-unit]')).toHaveCount(0)
  await expect(page.locator('.toast')).toContainText('論理関係を解除しました')
  await page.keyboard.press('Meta+z')
  await expect(popup.locator('[data-unit]')).toHaveCount(1)
  await expect(app.manuscript).toContainText('残る文．')
})
