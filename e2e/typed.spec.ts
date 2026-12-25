import { expect, test, TIME, type App } from './app'

/** 節の終わりに新しい段落を作り、1文字ずつ打つ。保存した原稿の、その部分を返す。 */
async function type(app: App, text: string, after?: () => Promise<void>): Promise<string> {
  const { page } = app
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  await page.keyboard.type(text)
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape')
  await after?.()
  await app.save()
  const saved = (await app.read(TIME))!
  const at = saved.indexOf('因果**で順序を考える．') + '因果**で順序を考える．'.length
  return saved.slice(at, saved.indexOf('## 時計はずれる')).trim()
}

test('行の中の記法は、打ち終えた所で変わる', async ({ app, page }) => {
  const kinds = () => page.evaluate(() => {
    const out: string[] = []
    window.__desk!.state.doc.nodesBetween(0, window.__desk!.state.selection.from, (n) => void (n.isInline && !n.isText && out.push(n.type.name)))
    return out.slice(-6)
  })
  const text = 'A[@lamport1978time]，B^[これは注]，C[^n]，H~2~O，10^3^，語\\index{ご@語}と~~消す~~'
  expect(await type(app, text)).toBe(text)
  expect(await kinds()).toEqual(['cite', 'rawInline', 'rawInline', 'rawInline', 'rawInline', 'rawInline'])
})

test('ただの角括弧やメールアドレスは、文字のまま', async ({ app }) => {
  expect(await type(app, '配列[1]と[a@example.com]と10^3と~約，3~5個，7~9個，a^2とb^3')).toBe('配列[1]と[a@example.com]と10\\^3と\\~約，3\\~5個，7\\~9個，a\\^2とb\\^3')
})

test('`[@` と打ってから候補を選んでも、括弧が二重にならない', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  await page.keyboard.type('先行研究[@matt')
  await page.keyboard.press('Enter')
  await page.keyboard.type('による．')
  await app.save()
  expect(await app.read(TIME)).toContain('\n先行研究[@mattern1989virtual]による．\n')
})

const BLOCKS: [string, string, string][] = [
  ['::: {#thm-foo}', '主張．', '::: {#thm-foo}\n主張．\n:::'],
  ['::: proof', '証明．', '::: proof\n証明．\n:::'],
  ['```python', 'x = 1', '```python\nx = 1\n```'],
  ['![説明](../figures/spacetime.svg){#fig-again}', '本文．', '![説明](../figures/spacetime.svg){#fig-again}\n\n本文．'],
  ['---', '次．', '---\n\n次．'],
  ['$$', 'a < b', '$$\na < b\n$$'],
  ['| 名前 | 値 |', '甲', '| 名前 | 値   |\n|:-----|:-----|\n| 甲   |      |\n|      |      |'],
  ['見出し {#sec-new}', '本文．', '見出し {#sec-new}\n\n本文．'],
]
for (const [first, then, saved] of BLOCKS)
  test(`「${first}」で Enter`, async ({ app, page }) => {
    expect(await type(app, first, async () => {
      await page.keyboard.press('Enter')
      await page.keyboard.type(then)
      if (await page.locator('.field, .table-field').count()) await page.keyboard.press('Meta+Enter')
    })).toBe(saved)
  })

test('見出しの後ろに打ったラベルは、離れるとラベルになる', async ({ app, page }) => {
  expect(await type(app, '## 新しい節 {#sec-fresh}', async () => {
    await page.keyboard.press('Enter')
    await page.keyboard.type('本文．')
  })).toBe('## 新しい節 {#sec-fresh}\n\n本文．')
  expect(await page.evaluate(() => window.__desk!.project.labels.get('sec-fresh')?.title)).toBe('新しい節')
})
