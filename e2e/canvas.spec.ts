import { expect, test, TIME } from './app'

const CANVAS_FILE = '.fude/canvas.json'

test('思考のキャンバス: カード作成・原稿段落の配置・矢印（論理とゆるい）・循環拒否・グループ', async ({ app, page }) => {
  await app.bar('キャンバス').click()
  const pane = page.locator('.side-pane')
  await expect(pane.getByText('ダブルクリックで自由に書き出せます。')).toBeVisible()

  // 1. カードを追加してフル QMD エディタでテキスト入力
  await pane.getByRole('button', { name: 'カードを追加' }).click()
  const editor = pane.locator('.canvas-card-prosemirror .ProseMirror')
  await expect(editor).toBeFocused()
  await page.keyboard.type('物理時計のずれをどう扱うか')
  await page.keyboard.press('Meta+Enter')
  const ideaCard = pane.locator('.canvas-card.is-idea').first()
  await expect(ideaCard).toContainText('物理時計のずれをどう扱うか')
  // カードを上にずらしてから原稿段落を置く
  const iBox = (await ideaCard.boundingBox())!
  await app.drag({ x: iBox.x + 40, y: iBox.y + 20 }, { x: iBox.x + 40, y: iBox.y - 120 })

  // 2. 原稿から段落を1枚追加
  await pane.getByRole('button', { name: '原稿から追加' }).click()
  await pane.locator('.canvas-picker-item').first().click()
  const paraCard = pane.locator('.canvas-card.is-paragraph').first()
  await expect(paraCard).toBeVisible()
  const pBox = (await paraCard.boundingBox())!
  await app.drag({ x: pBox.x + 40, y: pBox.y + 20 }, { x: pBox.x + 40, y: pBox.y + 120 })

  // 3. 論理の矢印で 段落 → カード を結ぶ
  await paraCard.hover()
  const fromPort = (await paraCard.locator('.canvas-port.is-n').boundingBox())!
  const toBox = (await ideaCard.boundingBox())!
  await app.drag(
    { x: fromPort.x + fromPort.width / 2, y: fromPort.y + fromPort.height / 2 },
    { x: toBox.x + toBox.width / 2, y: toBox.y + toBox.height / 2 },
  )
  await expect(pane.locator('.canvas-edge.is-logic')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // 逆向きの論理の矢印（カード → 段落）は循環のため拒否される
  await ideaCard.hover()
  const revPort = (await ideaCard.locator('.canvas-port.is-s').boundingBox())!
  const pBox2 = (await paraCard.boundingBox())!
  await app.drag(
    { x: revPort.x + revPort.width / 2, y: revPort.y + revPort.height / 2 },
    { x: pBox2.x + pBox2.width / 2, y: pBox2.y + pBox2.height / 2 },
  )
  await expect(pane.getByRole('alert')).toContainText('循環')
  await expect(pane.locator('.canvas-edge.is-logic')).toHaveCount(1)

  // 4. ゆるい矢印モードに切り替えて 2枚目を結ぶ
  await pane.getByRole('button', { name: 'ゆるい', exact: true }).click()
  await ideaCard.hover()
  const loosePort = (await ideaCard.locator('.canvas-port.is-e').boundingBox())!
  await app.drag(
    { x: loosePort.x + loosePort.width / 2, y: loosePort.y + loosePort.height / 2 },
    { x: pBox2.x + pBox2.width / 2, y: pBox2.y + pBox2.height / 2 },
  )
  await expect(pane.locator('.canvas-edge.is-loose')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // 5. グループ枠を作成して名前を付け、移動メニューからジャンプ
  await pane.getByRole('button', { name: 'グループ', exact: true }).click()
  const groupInput = pane.locator('.canvas-group-input')
  await expect(groupInput).toBeFocused()
  await groupInput.fill('時計の章')
  await page.keyboard.press('Enter')
  await expect(pane.locator('.canvas-group-title')).toHaveText('時計の章')
  await pane.getByRole('button', { name: '移動', exact: true }).click()
  await pane.getByRole('menuitem', { name: /時計の章/ }).click()

  // 保存して .fude/canvas.json が書き出されることを確認
  await app.save()
  const saved = await app.json(CANVAS_FILE)
  expect(saved.cards).toHaveLength(2)
  expect(saved.edges).toHaveLength(1)
  expect(saved.groups).toHaveLength(1)
})

test('カード内でフル QMD（/math コマンド・数式・太字・箇条書き）を編集・描画できる', async ({ app, page }) => {
  await app.bar('キャンバス').click()
  const pane = page.locator('.side-pane')
  await pane.getByRole('button', { name: 'カードを追加' }).click()
  const editor = pane.locator('.canvas-card-prosemirror .ProseMirror')
  await expect(editor).toBeFocused()

  // 1. 入力規則: 太字とインライン数式
  await page.keyboard.type('**強調** と $x^2$')
  await expect(editor.locator('strong')).toHaveText('強調')
  await expect(editor.locator('.katex')).toHaveCount(1)

  // 2. `/` スラッシュコマンドで数式ブロックを挿入
  await page.keyboard.press('Enter')
  await page.keyboard.type('/math')
  const menu = page.getByRole('listbox', { name: '挿入' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Enter')

  // 数式ポップオーバーが開くので入力して確定
  const mathInput = page.getByRole('textbox', { name: '数式' })
  await expect(mathInput).toBeFocused()
  await mathInput.fill('E = mc^2')
  await page.keyboard.press('Meta+Enter')
  await expect(editor.locator('.math-block .katex')).toHaveCount(1)

  // カード編集を確定しても、リッチ QMD（太字・数式2つ）が描画され続ける
  await page.keyboard.press('Meta+Enter')
  const card = pane.locator('.canvas-card.is-idea').first()
  await expect(card.locator('.canvas-card-rich strong')).toHaveText('強調')
  await expect(card.locator('.canvas-card-rich .katex')).toHaveCount(2)
})

test('カードを原稿に変換し、配置範囲・履歴引き継ぎ・非破壊削除を確認', async ({ app, page }) => {
  await app.bar('キャンバス').click()
  const pane = page.locator('.side-pane')

  // 段落カード（前提）を原稿から置く
  await app.caretAfter('分散システムには')
  await pane.getByRole('button', { name: 'いまの段落を置く' }).click()
  const premiseCard = pane.locator('.canvas-card.is-paragraph').first()
  await expect(premiseCard).toBeVisible()

  // 新しいカードを作成
  await pane.getByRole('button', { name: 'カード', exact: true }).click()
  await expect(pane.locator('.canvas-card-prosemirror .ProseMirror')).toBeFocused()
  await page.keyboard.type('新しい着想から生まれた段落です。')
  await page.keyboard.press('Meta+Enter')
  const ideaCard = pane.locator('.canvas-card.is-idea').first()
  const iBox = (await ideaCard.boundingBox())!
  await app.drag({ x: iBox.x + 40, y: iBox.y + 20 }, { x: iBox.x + 220, y: iBox.y + 150 })

  // 論理の矢印で 前提段落 → カード を結ぶ
  await premiseCard.hover()
  const port = (await premiseCard.locator('.canvas-port.is-e').boundingBox())!
  const target = (await ideaCard.boundingBox())!
  await app.drag(
    { x: port.x + port.width / 2, y: port.y + port.height / 2 },
    { x: target.x + target.width / 2, y: target.y + target.height / 2 },
  )
  await expect(pane.locator('.canvas-edge.is-logic')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // 「原稿に入れる…」をクリック → 論理上の配置範囲（緑の帯）が表示される
  await ideaCard.click()
  await ideaCard.getByRole('button', { name: '原稿に入れる…' }).click()
  await expect(page.locator('.canvas-valid-band')).toBeVisible()
  await expect(page.locator('.canvas-valid-bar')).toBeVisible()

  // 原稿の2段落目付近をクリックして挿入
  const secondP = app.manuscript.locator('p').nth(2)
  const spBox = (await secondP.boundingBox())!
  await page.mouse.move(spBox.x + 40, spBox.y + spBox.height - 2)
  await page.mouse.click(spBox.x + 40, spBox.y + spBox.height - 2)

  // 原稿に段落が挿入され、カードは段落カードへ変換、論理の矢印は維持される
  await expect(app.manuscript).toContainText('新しい着想から生まれた段落です。')
  await expect(pane.locator('.canvas-card.is-idea')).toHaveCount(0)
  await expect(pane.locator('.canvas-card.is-paragraph')).toHaveCount(2)
  await expect(pane.locator('.canvas-edge.is-logic')).toHaveCount(1)

  // 挿入した段落の「過去の表現」に「段落にする前」が引き継がれている
  await app.caretAfter('新しい着想から生まれた段落です。')
  await page.keyboard.press('Meta+Shift+h')
  const history = app.pane('履歴')
  await expect(history).toContainText('段落にする前')
  await expect(history).toContainText('新しい着想から生まれた段落です。')

  // 非破壊削除: 段落カードを「キャンバスから外す」しても原稿の段落は消えない
  await app.bar('キャンバス').click()
  const convertedCard = pane.locator('.canvas-card.is-paragraph', { hasText: '新しい着想から生まれた段落です。' })
  await convertedCard.hover()
  await convertedCard.getByRole('button', { name: 'キャンバスから外す' }).click()
  await expect(pane.locator('.canvas-card.is-paragraph')).toHaveCount(1)
  await expect(app.manuscript).toContainText('新しい着想から生まれた段落です。')
})

test('キャンバスの ⌘Z / ⇧⌘Z は原稿の編集を取り消さず、広く表示も切り替えられる', async ({ app, page }) => {
  // 先に原稿へ文字を足しておく
  await app.caretAfter('分散システムには')
  await page.keyboard.type('【原稿の編集】')
  await expect(app.manuscript).toContainText('【原稿の編集】')

  // キャンバスを開いてカードを作る
  await app.bar('キャンバス').click()
  const pane = page.locator('.side-pane')
  await pane.getByRole('button', { name: 'カードを追加' }).click()
  await expect(pane.locator('.canvas-card-prosemirror .ProseMirror')).toBeFocused()
  await page.keyboard.type('カード1')
  await page.keyboard.press('Meta+Enter')
  await expect(pane.locator('.canvas-card.is-idea')).toHaveCount(1)

  // キャンバス上で ⌘Z → カード1の編集・追加が戻っても、原稿の【原稿の編集】は残る
  await pane.locator('.canvas-stage').click({ position: { x: 400, y: 400 } })
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  await expect(pane.locator('.canvas-card.is-idea')).toHaveCount(0)
  await expect(app.manuscript).toContainText('【原稿の編集】')

  // ⇧⌘Z でやり直す
  await page.keyboard.press('Meta+Shift+z')
  await expect(pane.locator('.canvas-card.is-idea')).toHaveCount(1)

  // 広く表示 ⇔ 原稿と並べる の切り替え
  await pane.getByRole('button', { name: '広く表示' }).click()
  await expect(page.locator('.side-pane.is-expanded')).toBeVisible()
  await pane.getByRole('button', { name: '原稿と並べる' }).click()
  await expect(page.locator('.side-pane.is-expanded')).toHaveCount(0)

  // 保存しても問題ない
  await app.save()
  expect(await app.read(TIME)).toContain('【原稿の編集】')
})
