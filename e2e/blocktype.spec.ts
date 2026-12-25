import { devices, test as base, type Page } from '@playwright/test'
import { CONSENSUS, expect, test, TIME, type App } from './app'

const menu = (page: Page) => page.getByRole('menu', { name: '段落の操作' })
const types = (page: Page) => page.getByRole('group', { name: 'ブロックの種類' })
const pick = (page: Page, name: string) => types(page).getByRole('menuitemradio', { name, exact: true }).click()
const field = (page: Page) => page.getByRole('textbox', { name: /^ブロックの種類とラベル/ })

/** 段落の左の6点から、種類の一覧を開く。 */
async function open(app: App, page: Page, text: string) {
  await app.caretAfter(text)
  await page.locator('.grip.is-here').click()
  await menu(page).getByRole('menuitem', { name: 'ブロックの種類' }).click()
  await expect(types(page)).toBeVisible()
}

/** ラベルのある囲みで、種類の一覧を開く。 */
async function openAt(page: Page, label: string) {
  // ラベルの一覧は、少し遅れて作り直される。
  await page.waitForFunction((l) => window.__desk!.project.labels.has(l), label)
  await page.evaluate((l) => window.__desk!.caretIn(window.__desk!.project.labels.get(l)!.block), label)
  await page.locator('.grip.is-here').click()
  await menu(page).getByRole('menuitem', { name: 'ブロックの種類' }).click()
}

test('6点のメニューで種類を替える。題と中身と、ほかの段落は変わらない', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await open(app, page, '帰納法による．')
  await expect(types(page).getByRole('menuitemradio', { checked: true })).toHaveText('証明')
  await pick(page, 'ヒント')
  await expect(types(page)).toBeHidden()
  await expect(app.manuscript.locator('.div-callout .div-label')).toHaveText('ヒント')
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('::: {.proof}', '::: {.callout-tip}'))
  await page.keyboard.press('Meta+z')
  await app.save()
  expect(await app.read(TIME)).toBe(before)
})

test('矢印と Enter で選び、Esc でやめる', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await open(app, page, '帰納法による．')
  await page.keyboard.press('ArrowDown')
  await expect(types(page).locator('.is-on')).toHaveText('例')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeHidden()
  await app.save()
  expect(await app.read(TIME)).toBe(before)

  await open(app, page, '帰納法による．')
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('::: {.proof}', '::: {.callout-note}'))
})

test('ラベルの接頭辞が替わり、別の章の参照も合う。⌘Z で両方の章が戻る', async ({ app, page }) => {
  const [time, consensus] = [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
  await openAt(page, 'def-hb')
  await pick(page, 'ノート')
  await expect(page.getByText('def-hb への参照を nte-hb に変更しました')).toBeVisible()
  await app.save()
  const swap = (s: string) => s.replace('{#def-hb', '{#nte-hb .callout-note').replaceAll('@def-hb', '@nte-hb')
  expect(await app.read(TIME)).toBe(swap(time))
  expect(await app.read(CONSENSUS)).toBe(swap(consensus))
  await expect(app.manuscript.locator('.cite.is-unknown')).toHaveCount(0)

  // 書き足してから戻しても、2つの章が揃って戻る。
  await app.caretAfter('ならば')
  await page.keyboard.type('x')
  await page.keyboard.press('Meta+z')
  await page.keyboard.press('Meta+z')
  await app.save()
  expect(await app.read(TIME)).toBe(time)
  expect(await app.read(CONSENSUS)).toBe(consensus)
})

test('証明にすると参照先がなくなることを知らせ、番号の付く種類に戻すと結び直す', async ({ app, page }) => {
  await app.show(CONSENSUS)
  const before = (await app.read(CONSENSUS))!
  await openAt(page, 'thm-flp')
  await pick(page, '証明')
  await expect(page.getByText('「証明」は参照できないため、thm-flp への参照（1件）の参照先がなくなりました')).toBeVisible()
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#proof-flp .proof'))
  await openAt(page, 'proof-flp')
  await pick(page, '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#lem-flp').replace('@thm-flp', '@lem-flp'))
  await page.getByRole('button', { name: '取り消す' }).click()
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#proof-flp .proof'))
})

test('同じラベルがあるときは番号を付け、参照もそれに合わせる', async ({ app, page }) => {
  await app.show(CONSENSUS)
  await app.rewrite(CONSENSUS, '[@def-hb]で定めた', '::: {#lem-flp}\nべつの補題．\n:::\n\n[@def-hb]で定めた')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.manuscript).toContainText('べつの補題．')
  await openAt(page, 'thm-flp')
  await pick(page, '補題')
  await app.save()
  const now = (await app.read(CONSENSUS))!
  expect(now).toContain('{#lem-flp-2')
  expect(now).toContain('[@lem-flp-2]は，')
})

test('入力欄からも種類を選べる。証明を定理にすると、続けて名前を書ける', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await app.manuscript.locator('.div-proof .div-label').click()
  await expect(field(page)).toHaveValue('{.proof}')
  await page.getByRole('button', { name: '種類を変更…' }).click()
  await pick(page, '定理')
  await expect(field(page)).toHaveValue('{#thm-}')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('mono')
  await page.keyboard.press('Enter')
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('::: {.proof}', '::: {#thm-mono}'))
})

test('書きかけのラベルから種類を替えても、参照は新しいラベルに合う', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await app.manuscript.locator('.div-def .div-label').click()
  await field(page).fill('{#def-before}')
  await page.getByRole('button', { name: '種類を変更…' }).click()
  await page.keyboard.press('Escape')
  await expect(field(page)).toBeFocused()
  await page.getByRole('button', { name: '種類を変更…' }).click()
  await pick(page, '命題')
  await expect(app.manuscript.locator('.div-prp')).toBeVisible()
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('{#def-hb', '{#prp-before').replaceAll('@def-hb', '@prp-before'))
  expect(await app.read(CONSENSUS)).toContain('[@prp-before]で定めた')
})

test('ふつうの段落のメニューには、種類を出さない', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.locator('.grip.is-here').click()
  await expect(menu(page)).toBeVisible()
  await expect(menu(page).getByRole('menuitem', { name: 'ブロックの種類' })).toHaveCount(0)
})

/** 見本の章の、ある所の前に文を加える。 */
async function add(app: App, page: Page, text: string) {
  await app.show(CONSENSUS)
  await app.rewrite(CONSENSUS, '[@def-hb]で定めた', `${text}\n\n[@def-hb]で定めた`)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => page.evaluate((p) => window.__desk!.project.chapter(p).disk, CONSENSUS)).toContain(text)
  return (await app.read(CONSENSUS))!
}
const retype = async (page: Page, label: string, name: string) => {
  await openAt(page, label)
  await pick(page, name)
}

test('自分のラベルを属性で参照していても、替えた種類が残る', async ({ app, page }) => {
  const before = await add(app, page, '::: {#thm-self to="thm-self"}\n自分を指す定理．\n:::')
  await retype(page, 'thm-self', '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-self to="thm-self"}', '{#lem-self to="lem-self"}'))
})

test('証明にして参照先を失った参照を、名前の似た別の囲みに結び直さない', async ({ app, page }) => {
  const other = '::: {#proof-flp .proof}\n別の証明．\n:::'
  const before = await add(app, page, other)
  await retype(page, 'thm-flp', '証明')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#proof-flp-2 .proof'))
  // 別の証明を定理や補題にしても、参照は動かず、その囲みを指すこともない。
  await retype(page, 'proof-flp', '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#proof-flp-2 .proof').replace('{#proof-flp .proof}', '{#lem-flp}'))
  await retype(page, 'lem-flp', '定理')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#thm-flp', '{#proof-flp-2 .proof').replace('{#proof-flp .proof}', '{#thm-flp-2}'))
  // もとの囲みは、もとのラベルに戻り、参照も結ばれる。
  await retype(page, 'proof-flp-2', '定理')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replace('{#proof-flp .proof}', '{#thm-flp-2}'))
})

test('接頭辞の違う同じ名前の囲みを両方とも証明にしても、参照は取り違えない', async ({ app, page }) => {
  const before = await add(app, page, '::: {#lem-flp}\n補題．\n:::\n\n[@lem-flp]を使う．')
  await retype(page, 'thm-flp', '証明')
  await retype(page, 'lem-flp', '証明')
  await retype(page, 'proof-flp-2', '定義')
  await retype(page, 'proof-flp', '系')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replaceAll('lem-flp', 'def-flp').replaceAll('thm-flp', 'cor-flp'))
})

test('OS の「取り消す」でも、別の章の参照がまとめて戻る', async ({ app, page }) => {
  const [time, consensus] = [await app.read(TIME), await app.read(CONSENSUS)]
  await retype(page, 'def-hb', '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).not.toBe(consensus)
  await page.evaluate(() => window.__desk!.view.dom.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })))
  await app.save()
  expect(await app.read(TIME)).toBe(time)
  expect(await app.read(CONSENSUS)).toBe(consensus)
})

test('Tab で移った種類が、Enter で選ばれる', async ({ app, page }) => {
  await openAt(page, 'thm-lamport')
  await types(page).getByRole('menuitemradio', { name: 'ノート', exact: true }).focus()
  await expect(types(page).locator('.is-on')).toHaveText('ノート')
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await expect(types(page).getByRole('menuitemradio', { name: '警告', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByText('def-lamport')).toBeAttached()
  await expect(app.manuscript.locator('.div-thm')).toHaveCount(0)
})

test('入力欄でいまの種類を選び直しても、続けて原稿に書ける', async ({ app, page }) => {
  await app.manuscript.locator('.div-proof .div-label').click()
  await page.getByRole('button', { name: '種類を変更…' }).click()
  await pick(page, '証明')
  await expect(field(page)).toBeHidden()
  await expect(app.manuscript).toBeFocused()
})

test.describe('低い画面', () => {
  test.use({ viewport: { width: 700, height: 250 } })
  test('種類の一覧は、入力欄からも6点のメニューからも、画面に収まる', async ({ app, page }) => {
    const fits = async (box: ReturnType<Page['locator']>) => {
      const r = (await box.boundingBox())!
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.y + r.height).toBeLessThanOrEqual(250)
    }
    await app.manuscript.locator('.div-proof .div-label').click()
    await page.getByRole('button', { name: '種類を変更…' }).click()
    await fits(page.locator('.field'))
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.locator('.grip.is-here').click()
    await fits(menu(page))
    await menu(page).getByRole('menuitem', { name: 'ブロックの種類' }).click()
    await fits(menu(page))
  })
})

test('番号の付かない種類を替え、取り消してからも、元の参照に結び直す', async ({ app, page }) => {
  await app.show(CONSENSUS)
  const before = (await app.read(CONSENSUS))!
  await retype(page, 'thm-flp', '証明')
  // 注釈は一覧にないので、同じ処理を直に呼んで替える。
  await page.evaluate(async () => {
    const d = window.__desk!
    const { changeType } = (await import(/* @vite-ignore */ `${location.origin}/src/editor/blocktype.ts`)) as typeof import('../src/editor/blocktype')
    changeType(d, d.unitHere()!.block, 'remark')
  })
  await page.keyboard.press('Meta+z')
  await retype(page, 'proof-flp', '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(before.replaceAll('thm-flp', 'lem-flp'))
})

test('ほかのアプリが証明を差し替えたら、元の参照を、差し替わった証明には結ばない', async ({ app, page }) => {
  await app.show(CONSENSUS)
  await retype(page, 'thm-flp', '証明')
  // メモを付けて、読み直しても同じ段落とみなされるようにする。
  await page.evaluate((p) => {
    const d = window.__desk!
    d.project.addNote(p, { block: d.unitHere()!.block, quote: null }, 'メモ')
  }, CONSENSUS)
  await app.save()
  const now = (await app.read(CONSENSUS))!
  const block = /::: \{#proof-flp \.proof\}[\s\S]*?\n:::/.exec(now)![0]
  await app.rewrite(CONSENSUS, block, '::: {#proof-flp .proof}\nまったく別の証明．\n:::')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(app.manuscript).toContainText('まったく別の証明．')
  await retype(page, 'proof-flp', '補題')
  await app.save()
  expect(await app.read(CONSENSUS)).toBe(now.replace(block, '::: {#lem-flp}\nまったく別の証明．\n:::'))
})

test.describe('2つの言語版', () => {
  const text = (thm: string, see: string) => `# 章\n\n::: {#thm-a}\n${thm}\n:::\n\n${see}[@thm-a]\n`
  const yml = (lang: string) => `project:\n  type: book\nlang: ${lang}\nbook:\n  title: Book\n  chapters:\n    - index.qmd\n    - a.qmd\n`
  const files: Record<string, string> = { '_quarto.yml': yml('ja'), 'index.qmd': '# はじめに\n', 'a.qmd': text('定理の文．', '次を見る．'), 'en/_quarto.yml': yml('en'), 'en/index.qmd': '# Preface\n', 'en/a.qmd': text('A theorem.', 'See ') }
  base('もう一方の版で同じラベルの種類を替えても、元の参照に結び直す', async ({ page }) => {
    await page.addInitScript((files) => void (window.__fudeBook = { name: 'Book', files }), files)
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    const to = async (path: string, label: string, key: string) => {
      await page.evaluate((p) => window.__desk!.show(p), path)
      await page.waitForFunction((l) => window.__desk!.project.labels.has(l), label)
      await page.evaluate((l) => window.__desk!.caretIn(window.__desk!.project.labels.get(l)!.block), label)
      await page.locator('.grip.is-here').click()
      await menu(page).getByRole('menuitem', { name: 'ブロックの種類' }).click()
      await pick(page, key)
    }
    await to('a.qmd', 'thm-a', '証明')
    await to('en/a.qmd', 'thm-a', '証明')
    await to('a.qmd', 'proof-a', '補題')
    await to('en/a.qmd', 'proof-a', '系')
    await page.evaluate(() => window.__desk!.save())
    const read = (p: string) => page.evaluate((p) => window.__desk!.project.backend.readText(p), p)
    expect(await read('a.qmd')).toBe(files['a.qmd'].replaceAll('thm-a', 'lem-a'))
    expect(await read('en/a.qmd')).toBe(files['en/a.qmd'].replaceAll('thm-a', 'cor-a'))
  })
})

for (const [name, viewport] of [['iPhone', { width: 375, height: 812 }], ['iPad', { width: 834, height: 700 }]] as const)
  test.describe(name, () => {
    test.use({ hasTouch: true, isMobile: true, deviceScaleFactor: 1, userAgent: devices['iPhone 15'].userAgent, viewport })
    test('指でも種類を替えられ、メニューは画面に収まる', async ({ app, page }) => {
      const before = (await app.read(TIME))!
      const edit = page.getByRole('button', { name: '編集', exact: true })
      if (name === 'iPhone') await edit.tap()
      const fits = async (box: ReturnType<Page['locator']>) => {
        const r = (await box.boundingBox())!
        expect(r.y).toBeGreaterThanOrEqual(0)
        expect(r.y + r.height).toBeLessThanOrEqual(viewport.height)
      }
      await app.manuscript.locator('.div-proof .div-label').tap()
      await page.getByRole('button', { name: '種類を変更…' }).tap()
      await fits(page.locator('.field'))
      await types(page).getByRole('menuitemradio', { name: 'ヒント', exact: true }).tap()
      const toast = page.getByText('ブロックの種類を「ヒント」に変更しました')
      await expect(toast).toBeVisible()
      expect((await toast.boundingBox())!.height).toBeLessThan(60)
      if (name === 'iPad') {
        // 札から替えたあとは、その囲みにカーソルが入る。
        await page.locator('.grip.is-here').tap()
        await fits(menu(page))
        await expect(menu(page).getByRole('menuitem', { name: 'ブロックの種類' })).toBeVisible()
        await page.keyboard.press('Escape')
      }
      await page.getByRole('button', { name: '取り消す' }).last().tap()
      await expect(app.manuscript.locator('.div-proof')).toBeVisible()
      await page.evaluate(() => window.__desk!.save())
      expect(await app.read(TIME)).toBe(before)
    })
  })

test('`/` の一覧は、前の版での名前でも見つかる', async ({ app, page }) => {
  await app.caretAfter('逆は成り立たない．')
  await page.keyboard.press('End')
  await page.evaluate(() => {
    const { view, state } = window.__desk!
    const at = state.selection.$from.after()
    view.dispatch(state.tr.insert(at, state.schema.node('paragraph')))
    window.__desk!.editor.commands.setTextSelection(at + 1)
  })
  const list = page.getByRole('listbox', { name: '挿入' })
  await page.keyboard.type('/')
  for (const [old, name] of [['演習', '練習'], ['補足', 'ノート'], ['注意', '警告']]) {
    await page.keyboard.insertText(old)
    await expect(list.getByRole('option')).toHaveText([name])
    for (const _ of old) await page.keyboard.press('Backspace')
  }
})
