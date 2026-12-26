import { expect, test, type Page } from '@playwright/test'
import './app'

/** 長い章。遠い段落は、近づくまで組まない（`src/editor/near.ts`）。 */
const LONG = `# 長い章\n\n${Array.from({ length: 200 }, (_, i) => `第${i}段落の目印．${'この段落には，続きの文が入る．'.repeat(8)}`).join('\n\n')}\n`

test('検索の色は、遠い段落には付けず、近づいたら付ける', async ({ page }) => {
  await page.addInitScript((text) => (window.__fudeBook = { name: '長い本', files: { 'a.qmd': text } }), LONG)
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.locator('.manuscript').click({ position: { x: 200, y: 60 } })
  await page.keyboard.press('Meta+f')
  await page.getByRole('textbox', { name: '検索する文字列' }).fill('目印')
  await expect(page.getByRole('search', { name: '本文の検索' }).getByRole('status')).toHaveText(/\/200$/)
  const colored = () => page.evaluate(() => [...((CSS.highlights.get('found') ?? []) as Iterable<Range>)].map((r) => Number(/第(\d+)段落/.exec(r.startContainer.textContent!)![1])))
  const first = await colored()
  expect(first).toContain(0)
  expect(first).not.toContain(199)
  await page.evaluate(() => { const s = document.querySelector('.sheet')!; s.scrollTop = s.scrollHeight })
  await expect.poll(colored).toContain(199)
})

const open = async (page: Page, files: Record<string, string>) => {
  await page.addInitScript((files) => (window.__fudeBook = { name: '長い本', files }), files)
  await page.goto('/')
  await page.waitForFunction(() => window.__desk)
  await page.evaluate(() => document.fonts.ready.then(() => {}))
}
const MATH = `# 長い章\n\n${Array.from({ length: 120 }, (_, i) => `第${i}段落．${'続きの文が入る．'.repeat(8)}\n\n$$\nx_{${i}} = 1\n$$`).join('\n\n')}\n`

test('遠い数式を選んだまま近づけても、選んだ印が残る', async ({ page }) => {
  await open(page, { 'a.qmd': MATH })
  const selected = await page.evaluate(async () => {
    const d = window.__desk!
    const math = d.state.doc.children.filter((n) => n.type.name === 'mathBlock').at(-5)!
    const dom = d.blockElement(math.attrs.bid)!
    const late = dom.classList.contains('is-late')
    d.reveal(d.path, { block: math.attrs.bid, quote: null })
    // 滑らかに送り終わって、組まれるまで待つ。
    for (let i = 0; i < 100 && dom.classList.contains('is-late'); i++) await new Promise((r) => setTimeout(r, 50))
    return { late, now: dom.classList.contains('is-late'), selected: dom.classList.contains('is-selected') }
  })
  expect(selected).toEqual({ late: true, now: false, selected: true })
})

test('窓を縦に広げると、送らなくても、見えた数式が組まれる', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 300 })
  await open(page, { 'a.qmd': MATH })
  await page.waitForTimeout(300)
  await page.setViewportSize({ width: 1200, height: 1400 })
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll('.manuscript .is-late')].filter((e) => e.getBoundingClientRect().top < innerHeight).length))
    .toBe(0)
})

const YML = (lang: string) => `project:\n  type: book\nlang: ${lang}\nbook:\n  title: 本\n  chapters:\n    - a.qmd\n    - b.qmd\n`
const BOTH = { '_quarto.yml': YML('ja'), 'a.qmd': LONG, 'b.qmd': LONG, 'en/_quarto.yml': YML('en'), 'en/a.qmd': LONG, 'en/b.qmd': LONG }

test('章の途中で対訳を開くと、原稿に焦点がなくても、右も同じ段落まで送る', async ({ page }) => {
  await open(page, BOTH)
  await page.evaluate(() => {
    const sheet = document.querySelector('.sheet')!
    sheet.scrollTop = sheet.scrollHeight / 2
    ;(document.activeElement as HTMLElement | null)?.blur()
  })
  await page.waitForTimeout(300)
  await page.keyboard.press('Meta+Alt+t')
  await expect.poll(() => page.evaluate(() => document.querySelector('.twin-sheet')?.scrollTop ?? 0)).toBeGreaterThan(1000)
})

test('右の章が画面に出る前に保存しても、その章の記法が変わることを知らせる', async ({ page }) => {
  await open(page, BOTH)
  await page.keyboard.press('Meta+Alt+t')
  await expect(page.locator('.twin-pane .manuscript > p').first()).toBeVisible()
  const status = await page.evaluate(async () => {
    const d = window.__desk!
    const real = d.project.faithful.bind(d.project)
    d.project.faithful = (path) => path !== 'en/b.qmd' && real(path)
    d.show('b.qmd')
    const waiting = !!d.arriving
    const saving = d.save()
    // 保存が先に終わるように、右の章が来るのを止めておく。
    d.arriving?.()
    await saving
    return { waiting, unfaithful: d.status.unfaithful }
  })
  expect(status).toEqual({ waiting: true, unfaithful: true })
})

for (const where of ['下へ', '上へ'] as const)
  test(`段落の高さが見積もりと違っても、離れた見出しや段落まで届く（${where}）`, async ({ page }) => {
    // 書体などの違いで、見積もりが外れたときと同じにする。
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>.manuscript > p { padding-bottom: 60px }</style>')))
    await open(page, { 'a.qmd': LONG })
    const go = (i: number) =>
      page.evaluate((i) => {
        const d = window.__desk!
        const { bid } = d.state.doc.children.filter((n) => n.type.name === 'paragraph')[i].attrs
        d.reveal(d.path, { block: bid, quote: null })
        ;(window as unknown as { __to: Element }).__to = d.blockElement(bid)!
      }, i)
    /** 画面の中ほどからの、ずれ。 */
    const off = () => page.evaluate(() => { const r = (window as unknown as { __to: Element }).__to.getBoundingClientRect(), s = document.querySelector('.sheet')!.getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - s.top - s.height / 2) })
    if (where === '上へ') { await page.evaluate(() => { const s = document.querySelector('.sheet')!; s.scrollTop = s.scrollHeight }); await page.waitForTimeout(500) }
    for (const i of where === '下へ' ? [6, 40, 150] : [190, 150, 20]) {
      await go(i)
      await page.waitForTimeout(1500)
      expect(await off()).toBeLessThan(60)
    }
  })

test('長い章に戻ったとき、カーソルのある段落は遠くても組んであり、カーソルが置き直してある', async ({ page }) => {
  // WebKit は、組んでいない段落に置いたカーソルを、段落の頭のものと覚える。Chromium では起こらないので、組んだあとで置き直すことを確かめる。
  const text = `# 長い章\n\n${Array.from({ length: 150 }, (_, i) => `${i}番目の段落です。`).join('\n\n')}\n`
  await open(page, { 'a.qmd': text, 'b.qmd': '# 次の章\n\n本文。\n' })
  await expect(page.locator('.sheet .manuscript')).toBeVisible()
  const got = await page.evaluate(async () => {
    const desk = window.__desk!
    const wait = () => new Promise((r) => setTimeout(r, 200))
    desk.show('a.qmd')
    let at = 0
    desk.state.doc.forEach((n, pos) => void (n.textContent.startsWith('120番目') && (at = pos + 5)))
    const { constructor: Text } = desk.state.selection as unknown as { constructor: { create(doc: unknown, at: number): never } }
    desk.view.focus()
    desk.view.dispatch(desk.state.tr.setSelection(Text.create(desk.state.doc, at)))
    desk.sheet!.scrollTop = 0
    await wait()
    desk.show('b.qmd')
    await wait()
    let set = 0
    const { setBaseAndExtent } = Selection.prototype
    Selection.prototype.setBaseAndExtent = function (...a) {
      set++
      return setBaseAndExtent.apply(this, a)
    }
    desk.show('a.qmd')
    await wait()
    const result = { far: desk.on.near.isFarAt(at), others: desk.on.near.isFarAt(at - 300), set, caret: desk.state.selection.head === at }
    Selection.prototype.setBaseAndExtent = setBaseAndExtent
    return result
  })
  expect(got).toEqual({ far: false, others: true, set: expect.any(Number), caret: true })
  expect(got.set).toBeGreaterThan(0)
  await page.keyboard.type('字')
  await expect(page.locator('.manuscript > p', { hasText: '120番' }).first()).toHaveText('120番字目の段落です。')
})

test('遠くへ移った直後に自分で送ったら、カーソルの所へ引き戻さない', async ({ page }) => {
  await open(page, { 'a.qmd': LONG })
  await expect(page.locator('.sheet .manuscript')).toBeVisible()
  const got = await page.evaluate(async (stay) => {
    const { view, state } = window.__desk!
    const sheet = window.__desk!.sheet!
    const Text = state.selection.constructor as unknown as { create(doc: unknown, at: number): never }
    let at = 0
    state.doc.forEach((n, pos) => void (n.textContent.startsWith('第150段落') && (at = pos + 5)))
    view.focus()
    view.dom.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText' }))
    view.dispatch(view.state.tr.setSelection(Text.create(view.state.doc, at)))
    sheet.scrollTop = 5000
    await new Promise((r) => requestAnimationFrame(r))
    const arrived = sheet.scrollTop
    sheet.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 600 }))
    // カーソルを、画面の上へ追い出す。
    sheet.scrollTop += stay
    const left = sheet.scrollTop
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r))
    return { arrived, drift: Math.abs(sheet.scrollTop - left) }
  }, 1200)
  expect(got.arrived).toBeGreaterThan(6000)
  expect(got.drift).toBeLessThan(400)
})
