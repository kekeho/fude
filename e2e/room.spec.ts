import { expect, test as base, type Page } from '@playwright/test'

const SKELETON = `# 章 {#sec-a}

::: {.tofirst to="sec-b"}
案内．
:::

## 一

## 二

### 二の一

::: {#thm-x}
## 定理の題

中身．
:::

## 三

$$
x
$$

## 四

- 項目

## 五
`
const PATH = 'a.qmd'

const test = base.extend<{ book: Page }>({
  book: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.addInitScript((text) => (window.__fudeBook = { name: '骨組み', files: { 'a.qmd': text } }), SKELETON)
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    await use(page)
    expect(errors).toEqual([])
  },
})
const read = (page: Page) => page.evaluate((p) => window.__desk!.project.backend.readText(p), PATH)
const save = (page: Page) => page.evaluate(() => window.__desk!.save())
/** 最上位の i 番目と次のブロックの間。`near` は、上のブロックと下のブロックのどちらに寄せるか。 */
const gap = (page: Page, i: number, near: 'above' | 'below') =>
  page.evaluate(
    async ([i, near]) => {
      // 打ったあとの、高さの後始末（steady.ts）を待つ。その前に送ると、打って飛んだものとみなされて戻り、測った所とずれる。
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const { view } = window.__desk!
      const dom = (k: number) => {
        let pos = 0
        for (let n = 0; n < k; n++) pos += view.state.doc.child(n).nodeSize
        return view.nodeDOM(pos) as HTMLElement
      }
      dom(i).scrollIntoView({ block: 'center', behavior: 'instant' })
      const above = dom(i).getBoundingClientRect()
      const next = i + 1 < view.state.doc.childCount ? dom(i + 1).getBoundingClientRect().top : above.bottom + 160
      return { x: above.left + 60, y: near === 'above' ? above.bottom + 4 : next - 4 }
    },
    [i, near] as const,
  )
const shape = (page: Page) =>
  page.evaluate(() => {
    const { doc } = window.__desk!.state
    return Array.from({ length: doc.childCount }, (_, i) => `${doc.child(i).type.name} ${doc.child(i).textContent}`)
  })

for (const near of ['above', 'below'] as const) {
  test(`どの隙間を押して打っても、上のブロックのすぐ下に入る（${near === 'above' ? '上寄り' : '下寄り'}）`, async ({ book }) => {
    const before = await shape(book)
    for (let i = before.length - 1; i >= 0; i--) {
      const { x, y } = await gap(book, i, near)
      await book.mouse.click(x, y)
      await book.keyboard.type('あ')
    }
    // 箇条書きの下は、項目の続きになる。
    expect(await shape(book)).toEqual(before.flatMap((b) => (b.startsWith('bulletList') ? [`${b}あ`] : [b, 'paragraph あ'])))
    await save(book)
    expect(await read(book)).toBe(`${SKELETON.trimEnd().split(/\n\n(?=#|:::|\$|-)(?!## 定理)/).map((b) => (b.startsWith('- ') ? `${b}あ` : `${b}\n\nあ`)).join('\n\n')}\n`)
  })
}

test('空の節の線を押すと書ける。書かずに離れると、原稿は元のまま', async ({ book }) => {
  const rooms = book.locator('.manuscript .room')
  // 「一」と「五」だけ。「二」は下の節がすぐ始まるので、線を出さない。
  await expect(rooms).toHaveCount(2)
  const before = await shape(book)
  await rooms.first().click()
  expect(await shape(book)).toEqual([...before.slice(0, 3), 'paragraph ', ...before.slice(3)])
  await book.keyboard.press('Enter')
  await rooms.last().click()
  expect(await shape(book)).toEqual([...before, 'paragraph '])
  await book.locator('.manuscript h1').click()
  expect(await shape(book)).toEqual(before)
  await save(book)
  expect(await read(book)).toBe(SKELETON)
  await rooms.first().click()
  await book.keyboard.type('本文．')
  await book.locator('.manuscript h1').click()
  await expect(rooms).toHaveCount(1)
  await save(book)
  expect(await read(book)).toBe(SKELETON.replace('## 一\n', '## 一\n\n本文．\n'))
})

test('空の段落を離れても、消した文を取り消しで戻せる', async ({ book }) => {
  await book.locator('.manuscript .room').first().click()
  await book.keyboard.type('消す文')
  await book.waitForTimeout(700)
  for (let i = 0; i < 3; i++) await book.keyboard.press('Backspace')
  await book.locator('.manuscript h1').click()
  expect((await shape(book)).filter((b) => b.startsWith('paragraph'))).toEqual([])
  await book.keyboard.press('Meta+z')
  expect(await shape(book)).toContain('paragraph 消す文')
})

test('数式や囲みの後ろに続けて書ける', async ({ book }) => {



  await book.locator('.manuscript .math-block').click()
  await book.keyboard.press('Meta+Enter')
  await book.keyboard.type('である．')
  expect(await shape(book)).toContain('paragraph である．')
  // 囲みの終わりで Enter を2回押すと外に出る。3回目は何も増やさない。
  await book.locator('.manuscript .div', { hasText: '中身' }).getByText('中身．').click()
  await book.keyboard.press('Meta+ArrowRight')
  for (let i = 0; i < 3; i++) await book.keyboard.press('Enter')
  await book.keyboard.type('外の文．')
  await save(book)
  expect(await read(book)).toBe(SKELETON.replace('中身．\n:::', '中身．\n:::\n\n外の文．').replace('x\n$$', (m) => `${m}\n\nである．`))
})

test('囲みの中から、↓ と ⌘Return で外に出て書ける', async ({ book }) => {
  for (const key of ['ArrowDown', 'Meta+Enter']) {
    await book.locator('.manuscript .div', { hasText: '中身' }).getByText('中身．').click()
    await book.keyboard.press(key)
    await book.keyboard.type('あ')
  }
  expect((await shape(book)).filter((b) => b.startsWith('paragraph'))).toHaveLength(2)
  expect(await shape(book)).toContain('div 定理の題中身．')
})

test('ブロックの種類を空にすると、囲みが外れて中身が残る', async ({ book }) => {
  await book.locator('.manuscript .div', { hasText: '中身' }).locator('.div-label').click()
  await book.keyboard.press('Meta+a')
  await book.keyboard.press('Backspace')
  await book.keyboard.press('Enter')
  await save(book)
  expect(await read(book)).toBe(SKELETON.replace('::: {#thm-x}\n', '').replace('中身．\n:::', '中身．'))
})
