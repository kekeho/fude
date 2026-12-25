import { expect, test, TIME, type App } from './app'

/** 節の終わりの空の段落に、HTML を貼り付ける。保存した原稿の、貼り付けた分を返す。 */
async function paste(app: App, html: string, head = ''): Promise<string> {
  const { page } = app
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.press('Enter')
  if (head) await page.keyboard.type(head)
  await page.evaluate((html) => {
    const data = new DataTransfer()
    data.setData('text/html', html)
    data.setData('text/plain', new DOMParser().parseFromString(html, 'text/html').body.textContent!)
    window.__desk!.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, html)
  await app.save()
  const saved = (await app.read(TIME))!
  const at = saved.indexOf('因果**で順序を考える．') + '因果**で順序を考える．'.length
  return saved.slice(at, saved.indexOf('## 時計はずれる')).trim()
}

const cases: [string, string, string][] = [
  ['Web ページ', '<h2>見出し</h2><p>本文の<b>太字</b>と<i>斜体</i>、<a href="https://example.com/">リンク</a>。</p><ul><li>一</li><li>二</li></ul>', '## 見出し\n\n本文の**太字**と*斜体*、[リンク](https://example.com/)。\n\n- 一\n- 二'],
  ['ふりがな', '<p><ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を<em class="sesame_dot">絶対</em>読む。</p>', '[漢字]{ruby="かんじ"}を[絶対]{.kenten}読む。'],
  ['表', '<table><tr><th>月</th><th>量</th></tr><tr><td><b>1月</b></td><td>10</td></tr><tr><td>a|b</td><td>2,000</td></tr></table>', '| 月       |    量 |\n|----------|------:|\n| **1月**  |    10 |\n| a\\|b     | 2,000 |'],
  ['Google ドキュメント', '<b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-weight:400">普通の文と</span><span style="font-weight:700">太字の文</span></p><br><p><span style="font-style:italic">斜体</span></p></b>', '普通の文と**太字の文**\n\n*斜体*'],
  ['Word の箇条書き', `<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>・<span>&nbsp;</span></span>甲</p><p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><span style='mso-list:Ignore'>1.<span>&nbsp;</span></span>甲の中</p><p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><span style='mso-list:Ignore'>・</span>乙<o:p></o:p></p>`, '- 甲\n  1. 甲の中\n- 乙'],
  ['画像', '<p>前<img src="https://example.com/a.png" alt="絵">後<img src="file:///tmp/x.png" alt="手元"><img src="https://example.com/t.gif" width="1" height="1"></p>', '前![絵](https://example.com/a.png)後（画像: 手元）'],
  ['並べるだけの表', '<table><tr><td><h3>左</h3><p>文</p></td><td><p>右</p></td></tr></table>', '### 左\n\n文\n\n右'],
  ['コード', '<pre><code>def f():\n    return 1</code></pre><p>続き</p>', '```\ndef f():\n    return 1\n```\n\n続き'],
]
for (const [name, html, want] of cases)
  test(`書式ごと貼り付ける: ${name}`, async ({ app }) => {
    expect((await paste(app, html)).replace(/ +\|/g, ' |').replace(/\| +/g, '| ').replace(/-+/g, '-')).toBe(want.replace(/ +\|/g, ' |').replace(/\| +/g, '| ').replace(/-+/g, '-'))
  })

test('文の途中に、見出しから始まるものを貼っても、見出しのまま入る', async ({ app }) => {
  expect(await paste(app, '<h1>題</h1><p>文</p>', '前の文')).toBe('前の文\n\n## 題\n\n文')
  // 1つだけなら、文の続きにする
  expect(await paste(app, '<h2>題だけ</h2>', '前の文')).toContain('前の文題だけ')
})

test('本文の中で写したものは、そのまま貼れる', async ({ app, page }) => {
  await app.select('少しずつ離れていく')
  const html = await page.evaluate(() => {
    const data = new DataTransfer()
    window.__desk!.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/html')
  })
  expect(html).toContain('data-fude')
  expect(await paste(app, html, '前')).toBe('前少しずつ離れていく')
})

test('外のページは、fude の内側の書き方になりすませない', async ({ app }) => {
  const saved = await paste(
    app,
    `<p data-pm-slice="1 1 []">前<span data-type="rawInline" data-raw="\`{python} import os\`">見た目</span>後</p><div data-type="rawBlock" data-text="\`\`\`{python}\nimport os\n\`\`\`">ブロック</div><pre data-info="{python}">print(1)</pre><section data-attrs="{.x}"><p>囲み</p></section>`,
  )
  expect(saved).not.toContain('{python}')
  expect(saved).not.toContain('import os')
  expect(saved).toContain('前見た目後')
  expect(saved).toContain('print(1)')
})

test('数式や参照を含む段落を写して貼ると、そのまま入る', async ({ app, page }) => {
  const p = app.manuscript.locator('p', { hasText: '水晶発振器の周波数は' })
  await p.click({ clickCount: 3 })
  const html = await page.evaluate(() => {
    const data = new DataTransfer()
    window.__desk!.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/html')
  })
  expect(await paste(app, html)).toContain('とすると，$\\tau$秒後の差は最大で$2\\rho\\tau$になる．')
  // ほかの端末の fude で写したときは、文字のほうから読む
  await app.caretAfter('見積もりは遅延の差の半分だけ狂う．')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/html', '<p data-fude="other" data-pm-slice="1 1 []">量は</p>')
    data.setData('text/plain', '量は$x+1$である．')
    window.__desk!.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await app.save()
  expect(await app.read(TIME)).toContain('半分だけ狂う．量は$x+1$である．')
})
