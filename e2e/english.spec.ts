import { test as base, expect, type Page } from '@playwright/test'

const JA = '[\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef]'
const QUARTO = `project:
  type: book
book:
  title: Small Book
  author: [Ada Writer, Ben Editor]
  chapters:
    - index.qmd
    - part: "Part I: Basics"
      chapters: [time.qmd, order.qmd]
  appendices: [math.qmd]
bibliography: refs.bib
metadata-files: [en.yml]
format:
  html: default
  pdf: default
`
const TIME = `# Time {#sec-time}

::: {.plan}
Explain why clocks are not enough.
:::

There is no shared clock in a distributed system.
Each process has its own, and clocks drift.

## Clocks drift {#sec-drift}

A quartz clock drifts by about a second in ten days. See [@lamport1978] and @thm-order.

::: {.memo}
Add a figure of drift.
:::

::: {#thm-order}
## Total order
Logical clocks extend the causal order to a total order.
:::

$$
C(a) < C(b)
$$ {#eq-clock}

| Clock | Drift |
|---|---|
| quartz | 1 s |

\`\`\`pseudocode
#| label: alg-tick
\\begin{algorithm}
\\caption{Tick}
\\begin{algorithmic}
\\State $c \\gets c + 1$
\\end{algorithmic}
\\end{algorithm}
\`\`\`

## Synchronization

::: {.todo}
Decide how much of NTP to cover.
:::
`
const files = {
  '_quarto.yml': QUARTO,
  'en.yml': 'lang: en\n',
  'refs.bib': '@article{lamport1978,\n  author = {Lamport, Leslie},\n  title = {Time, Clocks, and the Ordering of Events},\n  year = {1978}\n}\n',
  'index.qmd': '# Preface {.unnumbered}\n\nThis book is short.\n',
  'time.qmd': TIME,
  'order.qmd': '# Order {#sec-order}\n\nEvents are partially ordered. @sec-time explains why.\n\n## Causality\n\nA message is sent before it is received.\n',
  'math.qmd': '# Notation {#sec-notation}\n\nWe write $a \\to b$.\n',
}

/** 画面に出ている日本語と、枠からはみ出した言葉。 */
async function wrong(page: Page, where: string) {
  const found = await page.evaluate((ja) => {
    const JA = new RegExp(ja)
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true })
    const out: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const n = walker.currentNode as Text
      const el = n.parentElement!
      // 言語を選ぶ所の「日本語」だけは、日本語のまま出す。
      if (JA.test(n.data) && n.data !== '日本語' && !el.closest('script, style') && seen(el)) out.push(`文字: ${n.data.trim()}`)
    }
    for (const el of document.querySelectorAll('*')) {
      if (!seen(el)) continue
      for (const name of ['aria-label', 'title', 'placeholder', 'alt', 'data-placeholder']) if (JA.test(el.getAttribute(name) ?? '')) out.push(`${name}: ${el.getAttribute(name)}`)
      for (const p of ['::before', '::after']) if (JA.test(getComputedStyle(el, p).content)) out.push(`CSS: ${getComputedStyle(el, p).content}`)
    }
    for (const el of document.querySelectorAll<HTMLElement>('button, legend, label, h2, h3, h4, .group')) {
      if (!seen(el) || el.closest('.manuscript, .tree, [role="tree"]')) continue
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== 'inline') out.push(`はみ出し: ${el.className} ${el.textContent}`)
    }
    return [...new Set(out)]
  }, JA)
  expect(found, where).toEqual([])
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${where}.png` })
}

const test = base.extend<{ book: Page }>({
  locale: 'en-US',
  book: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.addInitScript((files) => {
      window.__fudeBook = { name: 'small-book', files }
      window.__said = []
      window.__fudeVoice = { speak: (text, _rate, done) => (window.__said.push(text), (window.__next = done)), cancel() {} }
    }, files)
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    await use(page)
    expect(errors).toEqual([])
  },
})

test('英語の端末で英語の本を開くと、どの画面にも日本語が出ない', async ({ book: page }) => {
  await wrong(page, '01-move')
  await page.getByRole('button', { name: 'Preview Changes' }).click()
  await wrong(page, '02-move-detail')
  await page.getByRole('button', { name: 'Move to Notes' }).click()
  await expect(page.getByText('Moved 3 notes')).toBeVisible()
  await page.evaluate(() => window.__desk!.show('time.qmd'))
  const text = page.getByRole('textbox', { name: 'Manuscript' })
  await expect(text).toContainText('Theorem')
  await expect(text.locator('.cite').last()).toHaveText('Theorem “Total order”')
  await wrong(page, '03-chapter')

  await page.getByRole('button', { name: 'Outline level' }).click()
  await wrong(page, '04-depth')
  await page.keyboard.press('Escape')
  for (const [key, name] of [['1', 'Sources'], ['2', 'Logic'], ['3', 'Review'], ['4', 'History']]) {
    await page.keyboard.press(`Meta+${key}`)
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible()
    await wrong(page, `05-${name}`)
  }
  await page.getByRole('button', { name: /Make First Commit/ }).click()
  await expect(page.getByText(/^Committed/)).toBeVisible()
  await text.getByText('Each process').click()
  await page.keyboard.type(' Really. ')
  await page.keyboard.press('Meta+s')
  await expect(page.getByRole('region', { name: 'History', exact: true })).toContainText('1 paragraph')
  await wrong(page, '06-changed')
  await page.getByRole('button', { name: 'This paragraph' }).click()
  await expect(page.getByText(/1 past wording\./)).toBeVisible()
  await wrong(page, '07-past')
  await page.keyboard.press('Meta+4')

  await page.keyboard.press('Meta+f')
  await page.keyboard.type('clock')
  await page.getByRole('button', { name: 'Show replace' }).click()
  await wrong(page, '08-find')
  await page.keyboard.press('Escape')

  await text.getByText('There is no shared clock').dblclick()
  await page.getByRole('button', { name: 'More actions' }).click()
  await wrong(page, '09-selection')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+m')
  await wrong(page, '10-note')
  await page.keyboard.press('Escape')
  await text.locator('.math-block').click()
  await wrong(page, '11-math')
  await page.keyboard.press('Escape')

  await text.getByText('Logical clocks extend').click()
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.type('/')
  await expect(page.getByRole('listbox', { name: 'Insert' })).toBeVisible()
  await wrong(page, '11-insert')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await page.locator('.link-mark, .grip').first().click()
  await wrong(page, '11-paragraph')
  await page.keyboard.press('Escape')

  await page.keyboard.press('Meta+,')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await wrong(page, '12-settings')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.__desk!.openCover())
  await expect(page.getByText('Crossing lines')).toBeVisible()
  await wrong(page, '13-cover-start')
  // 縦に組む案は、英語の題には出さない。
  await expect(page.getByText('Vertical text')).toHaveCount(0)
  await page.getByText('Crossing lines').click()
  await wrong(page, '14-cover')
  for (const layer of ['Small Book', 'Crossing lines']) {
    await page.getByRole('complementary', { name: 'Properties' }).getByText(layer, { exact: true }).last().click()
    await wrong(page, `15-${layer}`)
  }
  await page.getByRole('button', { name: 'Pattern' }).click()
  await wrong(page, '16-patterns')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Use as Book Cover…' }).click()
  await expect(page.getByRole('dialog', { name: 'Use as book cover' })).toBeVisible()
  await wrong(page, '17-insert')
})

test('同期の画面にも日本語が出ない', async ({ page }) => {
  await page.addInitScript(() => {
    const text = '# Time\n\nThere is no shared clock.\n'
    window.__fudeBook = { name: 'small-book', files: { '_quarto.yml': 'lang: en\nbook:\n  title: Small Book\n  chapters: [index.qmd]\n', 'index.qmd': text } }
    window.__fudeShared = {
      git: { state: async () => ({ repo: true, branch: 'main', head: null, ahead: 2, behind: 1, changes: [], busy: null, identity: true, remote: 'https://example.invalid/book.git', exposed: true }), sync: async () => ({ pulled: 1, sent: 0, clashes: [{ path: 'index.qmd', ours: text, theirs: `${text}\nMore words.\n`, base: text }] }) },
      backend: { rivals: async () => [{ path: 'index.qmd', device: 'iPad', at: 1_790_000_000, text: `${text}\nOther words.\n` }] },
    }
  })
  await page.goto('/')
  await expect(page.locator('.banner')).toContainText('was edited on iPad')
  await page.keyboard.press('Meta+4')
  await expect(page.getByRole('button', { name: 'Move History Out of iCloud' })).toBeVisible()
  await wrong(page, '18-history')
  await page.getByRole('button', { name: 'Sync', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'The same passage was changed on the remote' })).toBeVisible()
  await wrong(page, '19-clash')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Compare…' }).click()
  await wrong(page, '20-rival')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Change remote' }).click()
  await wrong(page, '21-remote')
})

test('数式と参照を、英語で読み上げる', async ({ book: page }) => {
  await page.getByRole('button', { name: 'Don’t Move' }).click()
  await page.evaluate(() => window.__desk!.show('math.qmd'))
  await page.getByRole('button', { name: /Read aloud/ }).click()
  await page.evaluate(() => window.__next())
  expect(await page.evaluate(() => window.__said)).toEqual(['Notation', 'We write a to b .'])
})

test('設定で言語を替えると、その場で画面が替わり、原稿は残る', async ({ book: page }) => {
  await page.getByRole('button', { name: 'Don’t Move' }).click()
  await page.evaluate(() => window.__desk!.show('order.qmd'))
  await page.locator('.manuscript').getByText('Events are').click()
  await page.keyboard.type('Yes. ')
  await page.keyboard.press('Meta+,')
  await page.getByRole('radio', { name: '日本語' }).click()
  await expect(page.getByRole('dialog', { name: '設定' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja')
  const text = page.getByRole('textbox', { name: '原稿' })
  await expect(text).toContainText('Yes. ')
  await expect(text).toHaveAttribute('lang', 'en')
  // 本に載る言葉は、本の言語のまま。
  await expect(text.locator('.cite')).toHaveText('Chapter 1')
  await page.reload()
  await expect(page.getByRole('button', { name: '設定' })).toBeVisible()
})

test('あとから足した窓にも、日本語が残らず、はみ出さない', async ({ book: page }) => {
  await page.getByRole('button', { name: 'Move to Notes' }).click()
  await page.evaluate(() => window.__desk!.show('time.qmd'))
  const dialog = page.getByRole('dialog')
  const shut = async () => (await page.keyboard.press('Escape'), await expect(dialog).toHaveCount(0))
  await page.keyboard.press('Meta+Shift+n')
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Title').fill('The Night Library')
  await wrong(page, '30-new-book')
  await shut()
  const menu = async (item: string) => {
    await page.getByRole('button', { name: /^Open a book folder/i }).click()
    await wrong(page, `31-menu-${item}`)
    await page.getByRole('menuitem', { name: item }).click()
    await expect(dialog).toBeVisible()
  }
  await menu('Book Settings…')
  await wrong(page, '32-book-settings')
  await shut()
  await page.evaluate(() => void (window.__desk!.project.backend.takeManuscript = async () => ({ name: 'draft', kind: 'text', text: 'Chapter One\n\nThe bell rang.\n\nChapter Two\n\nA page turned.' })))
  await menu('Import Manuscript…')
  await wrong(page, '33-import')
  await shut()
  await page.evaluate(() => {
    const d = window.__desk!
    const bid = (text: string) => d.state.doc.children.find((n) => n.type.name === 'paragraph' && n.textContent.includes(text))!.attrs.bid as string
    d.addNote({ block: bid('no shared clock'), quote: null }, 'From the survey')
    d.project.addEdge({ file: 'time.qmd', block: bid('no shared clock') }, { file: 'time.qmd', block: bid('A quartz clock') })
    let at = 0
    d.state.doc.descendants((n, pos) => void (n.isText && n.text!.includes('no shared clock') && (at = pos)))
    d.view.dispatch(d.state.tr.insertText('Remember: ', at))
    d.view.dispatch(d.state.tr.setSelection((d.state.selection.constructor as never as { near: (p: unknown) => never }).near(d.state.doc.resolve(at + 3))))
    d.view.focus()
  })
  await page.keyboard.press('Meta+Alt+r')
  await expect(dialog).toBeVisible()
  await wrong(page, '34-reasons')
  await shut()
  await page.keyboard.press('Meta+3')
  await page.getByRole('button', { name: '1 paragraph with a changed premise' }).click()
  await wrong(page, '35-stale')
  await page.keyboard.press('Meta+3')
  await page.getByRole('button', { name: 'Progress' }).click()
  await dialog.getByLabel('Goal in words').fill('80000')
  await dialog.getByLabel('Deadline').fill('2099-12-31')
  await wrong(page, '36-goal')
  await shut()
  // 章を1行に並べて書いた本なので、章を分ける項目は出ない。
  for (const item of ['Move to Another Chapter…']) {
    await page.locator('.side').getByText('Clocks drift', { exact: true }).click({ button: 'right' })
    await wrong(page, '37-row-menu')
    await page.getByRole('menuitem', { name: item }).click()
    await expect(dialog).toBeVisible()
    await wrong(page, `38-${item}`)
    await shut()
  }
  await page.keyboard.press('Meta+Alt+e')
  await expect(dialog.getByRole('button', { name: 'Export as Markdown' })).toBeVisible()
  await wrong(page, '39-export')
})
