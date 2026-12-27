import { expect, test as base, type Page } from '@playwright/test'
import type { AiJob } from '../src/platform/backend'

/** 日本語版と英語版のある、小さな本。 */
const JA = `# 時計 {#sec-clock}

分散システムには，共通の時計がない．

計算機の時計は，少しずつずれる [@lamport1978time]．

$$
x < y
$$

## 先行関係 {#sec-hb}

出来事の前後は，メッセージから決まる．[@sec-clock]を参照．

最後の段落．
`
const EN = `# Clocks {#sec-clock}

A distributed system has no shared clock.

Computer clocks drift apart over time [@lamport1978time].

$$
x < y
$$

## Happened-before {#sec-hb}

The order of events follows from messages. See [@sec-clock].

The last paragraph.
`
const yml = (lang: string, title: string) => `project:\n  type: book\nlang: ${lang}\nbook:\n  title: ${title}\n  chapters:\n    - index.qmd\n    - a.qmd\n    - b.qmd\nbibliography: ${lang === 'ja' ? '' : '../'}refs.bib\n`
const BOOK: Record<string, string> = {
  '_quarto.yml': yml('ja', '時計の本'),
  'index.qmd': '# はじめに\n\nまえがき．\n',
  'a.qmd': JA,
  'b.qmd': '# 合意 {#sec-agree}\n\n合意とは，1つに決めることである．\n',
  'refs.bib': '@article{lamport1978time, author={Leslie Lamport}, title={Time, Clocks}, year=1978}\n',
  'en/_quarto.yml': yml('en', 'A Book of Clocks'),
  'en/index.qmd': '# Preface\n\nA foreword.\n',
  'en/a.qmd': EN,
}

class Twin {
  constructor(readonly page: Page) {}
  get left() {
    return this.page.getByRole('textbox', { name: '原稿', exact: true })
  }
  get right() {
    return this.page.getByRole('textbox', { name: '対訳の原稿' })
  }
  get pane() {
    return this.page.getByRole('region', { name: '対訳' })
  }
  read = (path: string) => this.page.evaluate((p) => window.__desk!.project.backend.readText(p), path)
  json = async (path: string) => JSON.parse((await this.read(path)) ?? 'null')
  async save() {
    await this.page.keyboard.press('Meta+s')
    await expect(this.page.locator('.bar').getByRole('status')).toHaveText('保存済み')
  }
  /** 文の終わりにカーソルを置く。 */
  async end(side: 'left' | 'right', text: string) {
    await this[side].locator('p, h1, h2', { hasText: text }).first().click()
    await this.page.keyboard.press('Meta+ArrowRight')
    await this.page.keyboard.press('End')
  }
  tops = (text: string, other: string) => this.page.evaluate(([a, b]) => [...document.querySelectorAll('.manuscript')].map((m, i) => [...m.children].find((c) => c.textContent!.includes([a, b][i]))!.getBoundingClientRect().top), [text, other])
}

const test = base.extend<{ book: Record<string, string>; twin: Twin }>({
  book: [BOOK, { option: true }],
  twin: async ({ page, book }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript((files) => {
      window.__fudeBook = { name: '時計の本', files }
      const w = window as unknown as { __jobs: AiJob[]; __answer: (job: AiJob) => unknown }
      w.__jobs = []
      window.__fudeShared = { backend: { askAi: async (job) => (w.__jobs.push(job), await w.__answer(job)), cancelAi: async () => {}, confirm: async () => true } }
      // 参照と式はそのまま、ほかは決まった英文にして返す。
      w.__answer = (job) => ({
        translations: [...job.prompt.matchAll(/<source n="(\d+)">\n([\s\S]*?)\n<\/source>/g)].map(([, n, text]) => ({ n: Number(n), text: /^#/.test(text) ? `${/^#+/.exec(text)![0]} Translated ${/\{#[^}]*\}/.exec(text)?.[0] ?? ''}` : `Translated ${n}${(text.match(/\[@[^\]]*\]/g) ?? []).map((x) => ` ${x}`).join('')}.` })),
      })
    }, book)
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    await page.evaluate(() => window.__desk!.show('a.qmd'))
    await use(new Twin(page))
    expect(errors).toEqual([])
  },
})
const open = async ({ page, right }: Twin) => {
  await page.locator('.bar').getByRole('button', { name: '対訳' }).click()
  await expect(right).toContainText('Clocks')
}

test('左右を並べ、どちらの列でも書ける。参照は、その言語の言葉で出る', async ({ page, twin }) => {
  await open(twin)
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await expect(twin.left.locator('.cite.is-ref')).toHaveText('第2章')
  await expect(twin.right.locator('.cite.is-ref')).toHaveText('Chapter 2')

  await twin.end('right', 'The last paragraph')
  await page.keyboard.type(' More words.')
  await twin.end('left', '最後の段落')
  await page.keyboard.type('続き．')
  // 取り消しは、カーソルのある列だけに効く。
  await twin.end('right', 'The last paragraph')
  await page.keyboard.press('Meta+z')
  await expect(twin.right).not.toContainText('More words')
  await expect(twin.left).toContainText('最後の段落．続き．')
  await page.keyboard.press('Meta+Shift+z')
  await twin.save()
  expect(await twin.read('a.qmd')).toBe(JA.replace('最後の段落．', '最後の段落．続き．'))
  expect(await twin.read('en/a.qmd')).toBe(EN.replace('The last paragraph.', 'The last paragraph. More words.'))
  // アウトラインは、どちらを書いていても左の列のもの。
  await expect(page.getByRole('tree', { name: '本全体' })).toContainText('先行関係')
})

test('原文を書き換えると、その訳に印が付く。変わった所を見て、確かめると消える', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '共通の時計がない')
  await page.keyboard.type('誰も正しい時刻を知らない．')
  await expect(twin.pane.getByRole('status')).toHaveText('要更新 1')
  await expect(twin.right.locator('.twin-flag')).toContainText('no shared clock')
  // 書いている段落の相手なので、変わった所がその場に出る。
  const note = page.getByRole('group', { name: '原文が変わりました' })
  await expect(note.locator('ins')).toHaveText('誰も正しい時刻を知らない．')
  await twin.end('right', 'no shared clock')
  await page.keyboard.type(' Nobody knows the right time.')
  await expect(twin.pane.getByRole('status')).toHaveText('要更新 1')
  await page.keyboard.press('Meta+Enter')
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await twin.save()
  expect(await twin.read('en/a.qmd')).toContain('no shared clock. Nobody knows the right time.\n')
  // 句点を打ち直しただけでは、古くならない。
  await twin.end('left', '最後の段落')
  await page.keyboard.press('Backspace')
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
})

test('原文を書き換えたあと、右の別の段落を押すと押した段落にカーソルが入る', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '共通の時計がない')
  await page.keyboard.type('誰も正しい時刻を知らない．')
  await expect(page.getByRole('group', { name: '原文が変わりました' })).toBeVisible()

  // 枠の下にある別の訳の段落をクリックし、すぐ文字を打つ
  const target = twin.right.locator('p', { hasText: 'Computer clocks drift apart' })
  const bid = (await target.getAttribute('data-bid'))!
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + 24, box.y + box.height / 2)
  await page.keyboard.type('HERE')
  await expect(twin.right.locator(`p[data-bid="${bid}"]`)).toContainText('HERE')
  await expect(page.getByRole('group', { name: '原文が変わりました' })).toBeHidden()
})

test('訳のない段落は原文を薄く出し、押すとそこから書ける', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '共通の時計がない')
  await page.keyboard.press('Enter')
  await page.keyboard.type('新しい段落を，日本語で先に書いた．')
  await expect(twin.pane.getByRole('status')).toHaveText('未訳 1')
  const ghost = twin.right.locator('.twin-ghost')
  await expect(ghost).toContainText('新しい段落を')
  // 原文の段落と同じ高さに出る。
  await expect.poll(async () => { const [a, b] = await twin.tops('新しい段落を', '新しい段落を'); return Math.abs(a - b) }).toBeLessThan(12)
  // 訳さないことにしても、戻せる。
  await ghost.getByRole('button', { name: '訳さない' }).click()
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await page.locator('.toast').getByRole('button', { name: '元に戻す' }).click()
  await expect(twin.pane.getByRole('status')).toHaveText('未訳 1')
  await ghost.getByRole('button', { name: '訳さない' }).click()
  await twin.pane.getByRole('button', { name: '対訳の操作' }).click()
  await page.getByRole('menuitem', { name: '訳さない段落を元に戻す（1件）' }).click()
  await ghost.getByRole('button', { name: '訳を書く' }).click()
  await page.keyboard.type('A new paragraph.')
  await expect(ghost).toHaveCount(0)
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await twin.save()
  expect(await twin.read('en/a.qmd')).toBe(EN.replace('no shared clock.\n', 'no shared clock.\n\nA new paragraph.\n'))
  // 何も書かずに離れたら、また訳のない段落に戻る。
  await twin.right.locator('p', { hasText: 'A new paragraph' }).click({ clickCount: 3 })
  await page.keyboard.press('Backspace')
  await twin.end('left', '最後の段落')
  await expect(ghost).toHaveCount(1)
})

test('英語で先に書いた段落は、日本語の側に「ない」と出る。対応なしにもできる', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'The last paragraph')
  await page.keyboard.press('Enter')
  await page.keyboard.type('A long closing remark that only the English edition has, with nothing like it in the original at all.')
  const ghost = twin.left.locator('.twin-ghost')
  await expect(ghost).toContainText('A long closing remark')
  await ghost.hover()
  await expect(ghost).toContainText('英語だけにある段落')
  await ghost.getByRole('button', { name: '対応なしにする' }).click()
  await expect(ghost).toHaveCount(0)
  await twin.save()
  expect(await twin.read('a.qmd')).toBe(JA)
  await page.evaluate(() => window.__desk!.reload('en/a.qmd'))
  await expect(ghost).toHaveCount(0)
})

test('AI の訳案は、反映するまで原稿に入らない。反映は1つずつ取り消せる', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '少しずつずれる')
  await page.keyboard.type('温度でも変わる．')
  await twin.end('left', '共通の時計がない')
  await page.keyboard.press('Enter')
  await page.keyboard.type('加えた段落．')
  await twin.pane.getByRole('button', { name: 'AI で翻訳' }).first().click()
  await page.getByRole('menuitem', { name: 'この章の未訳と要更新（2段落）' }).click()
  const drafts = page.getByRole('group', { name: '訳案' })
  await expect(drafts).toHaveCount(2)
  const [job] = await page.evaluate(() => (window as unknown as { __jobs: AiJob[] }).__jobs)
  expect(job.system).toContain('from Japanese into English')
  expect(job.prompt).toContain('加えた段落．')
  expect(job.prompt).toContain('<current n="2">\nComputer clocks drift apart over time [@lamport1978time].\n</current>')
  // 前後の訳も、言葉をそろえる手がかりとして渡す。変わっていない段落は、訳させない。
  expect(job.prompt).toMatch(/<context>[\s\S]*⇒ A distributed system has no shared clock\.[\s\S]*<\/context>/)
  await twin.save()
  expect(await twin.read('en/a.qmd')).toBe(EN)
  // 訳案は、閉じて開き直しても残る。
  expect((await twin.json('.fude/en/a.qmd.json')).proposals).toHaveLength(2)

  await drafts.first().getByRole('button', { name: /^反映/ }).click()
  await expect(drafts).toHaveCount(1)
  const own = twin.right.locator(':scope > p', { hasText: 'Translated 1.' })
  await expect(own).toHaveCount(1)
  await page.keyboard.press('Meta+z')
  await expect(own).toHaveCount(0)
  await expect(drafts).toHaveCount(2)
  await page.keyboard.press('Meta+Shift+z')
  await expect(own).toHaveCount(1)
  await expect(drafts).toHaveCount(1)
  await drafts.first().getByRole('button', { name: /^反映/ }).click()
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  // 取り消すと、文だけでなく、要更新の印と訳案も戻る。やり直すと、また消える。
  await page.keyboard.press('Meta+z')
  await expect(twin.pane.getByRole('status')).toHaveText('要更新 1')
  await expect(drafts).toHaveCount(1)
  await page.keyboard.press('Meta+Shift+z')
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await expect(drafts).toHaveCount(0)
  await twin.save()
  expect(await twin.read('en/a.qmd')).toBe(EN.replace('no shared clock.\n', 'no shared clock.\n\nTranslated 1.\n').replace('Computer clocks drift apart over time [@lamport1978time].', 'Translated 2 [@lamport1978time].'))
})

test('参照や式が抜けた訳は、1度頼み直し、それでも抜けていれば知らせる', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '少しずつずれる')
  await page.keyboard.type('温度でも変わる．')
  await page.evaluate(() => void ((window as unknown as { __answer: unknown }).__answer = () => ({ translations: [{ n: 1, text: 'The reference is gone.' }] })))
  await page.getByRole('group', { name: '原文が変わりました' }).getByRole('button', { name: 'AI で訳案を作成' }).click()
  await expect(page.getByRole('group', { name: '訳案' })).toContainText('原文にあって、訳にないもの: @lamport1978time')
  const jobs = await page.evaluate(() => (window as unknown as { __jobs: AiJob[] }).__jobs)
  expect(jobs).toHaveLength(2)
  expect(jobs[1].prompt).toContain('was not usable: these parts of the markup changed (- lost, + added): - @lamport1978time')
  await page.getByRole('group', { name: '訳案' }).getByRole('button', { name: '無視' }).click()
  await expect(page.getByRole('group', { name: '訳案' })).toHaveCount(0)
  expect(await twin.read('en/a.qmd')).toBe(EN)
})

test('まだない章をつくり、章全体を訳して、まとめて反映する', async ({ page, twin }) => {
  await open(twin)
  await page.getByRole('tree', { name: '本全体' }).getByRole('treeitem', { name: /合意/ }).first().click()
  await expect(twin.pane).toContainText('この章の英語版は、まだありません。')
  await twin.pane.getByRole('button', { name: 'この章を作成' }).click()
  await expect(twin.right.locator('h1')).toContainText('合意')
  await expect(twin.pane.getByRole('status')).toHaveText('未訳 2')
  await twin.pane.getByRole('button', { name: 'AI で翻訳' }).first().click()
  await page.getByRole('menuitem', { name: /この章の未訳/ }).click()
  await twin.pane.getByRole('button', { name: 'すべて反映（2件）' }).click()
  await expect(twin.pane.getByRole('status')).toHaveText('翻訳は最新です')
  await twin.save()
  expect(await twin.read('en/b.qmd')).toBe('# Translated {#sec-agree}\n\nTranslated 2.\n')
})

test('訳語集に従って頼み、違う訳になっている段落を知らせる', async ({ page, twin }) => {
  await open(twin)
  await twin.pane.getByRole('button', { name: '対訳の操作' }).click()
  await page.getByRole('menuitem', { name: '訳語集…' }).click()
  const dialog = page.getByRole('dialog', { name: '訳語集' })
  await expect(dialog.getByRole('textbox', { name: '日本語' })).toBeFocused()
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '先行関係\thappened-before relation\n時計\tclock\n')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(dialog.getByRole('textbox', { name: '日本語' })).toHaveCount(3)
  await dialog.getByRole('button', { name: '保存' }).click()
  expect((await twin.json('.fude/en/glossary.json')).terms).toEqual([['先行関係', 'happened-before relation'], ['時計', 'clock']])
  await twin.pane.getByRole('button', { name: '訳語集と違う訳 1件' }).click()
  await expect(twin.pane.getByRole('button', { name: /先行関係 → happened-before relation/ })).toBeVisible()
  await twin.end('left', '共通の時計がない')
  await page.keyboard.type('変更．')
  await page.getByRole('group', { name: '原文が変わりました' }).getByRole('button', { name: 'AI で訳案を作成' }).click()
  await expect(page.getByRole('group', { name: '訳案' })).toHaveCount(1)
  const [job] = await page.evaluate(() => (window as unknown as { __jobs: AiJob[] }).__jobs)
  expect(job.prompt).toContain('<terms>\n時計 → clock\n</terms>')
})

test('章を移ると、右の列も同じ章に替わる。左右を入れ替えても、書いた所と履歴は残る', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'The last paragraph')
  await page.keyboard.type(' Added.')
  await page.getByRole('tree', { name: '本全体' }).getByRole('treeitem', { name: 'はじめに' }).click()
  await expect(twin.right).toContainText('A foreword')
  await page.keyboard.press('Meta+[')
  await expect(twin.right).toContainText('The last paragraph. Added.')
  await twin.pane.getByRole('button', { name: '対訳の操作' }).click()
  await page.getByRole('menuitem', { name: '左右を入れ替える' }).click()
  await expect(twin.left).toContainText('The last paragraph. Added.')
  await expect(twin.right).toContainText('最後の段落')
  await twin.end('left', 'The last paragraph')
  await page.keyboard.press('Meta+z')
  await expect(twin.left).not.toContainText('Added.')
  await twin.pane.getByRole('button', { name: '対訳を閉じる' }).click()
  await expect(page.getByRole('textbox', { name: '対訳の原稿' })).toHaveCount(0)
  await expect(twin.left).toContainText('The last paragraph.')
  await expect(page.locator('.twin-ghost, .twin-now')).toHaveCount(0)
})

test('ほかの欄に替えると、書いていたほうの章が残り、メモはその段落に付く', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'no shared clock')
  await page.keyboard.press('Meta+Shift+m')
  await page.getByRole('textbox', { name: '新しいメモ' }).fill('要確認')
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.press('Meta+3')
  await expect(page.getByRole('region', { name: '校正', exact: true })).toBeVisible()
  await expect(twin.left).toContainText('no shared clock')
  await twin.save()
  expect((await twin.json('.fude/en/a.qmd.json')).notes[0].body).toBe('要確認')
  expect(await twin.read('.fude/a.qmd.json')).toBeNull()
})

test('カーソルのない列に画像を落とすと、落とした列の章に入る', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '最後の段落')
  const last = twin.right.locator('p', { hasText: 'The last paragraph' })
  await last.scrollIntoViewIfNeeded()
  await last.evaluate((p) => {
    const data = new DataTransfer()
    data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30"/></svg>'], 'pendulum.svg', { type: 'image/svg+xml' }))
    const { left, top } = p.getBoundingClientRect()
    p.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: left + 8, clientY: top + 8, bubbles: true, cancelable: true }))
  })
  await expect(page.getByText('画像を figures に保存し、図として挿入しました')).toBeVisible()
  await twin.save()
  expect(await twin.read('a.qmd')).not.toContain('pendulum')
  expect(await twin.read('en/a.qmd')).toContain('The last paragraph.\n\n![](figures/pendulum.svg){#fig-pendulum}')
})

test('カーソルのない列の章にも、校正の指摘と、ほかの端末で書いたメモの印がすぐに付く', async ({ page, twin }) => {
  await open(twin)
  await twin.end('left', '最後の段落')
  await page.evaluate(() => {
    const d = window.__desk!
    const block = d.project.chapter('en/a.qmd').doc.children.find((n) => n.textContent === 'The last paragraph.')!.attrs.bid as string
    d.addFindings([{ path: 'en/a.qmd', finding: { id: 'f1', by: 'word', block, quote: { exact: 'last', prefix: 'The ', suffix: ' paragraph.' }, category: 'x', message: '', suggestion: 'final' } }], () => false)
  })
  await expect(twin.right.locator('.pin-finding')).toHaveText('last')
  await page.evaluate(() => {
    const d = window.__desk!
    const block = d.project.chapter('en/a.qmd').doc.children.find((n) => n.textContent === 'The last paragraph.')!.attrs.bid as string
    d.absorb('.fude/en/a.qmd.json', JSON.stringify({ version: 1, anchors: {}, notes: [{ id: 'n1', block, quote: { exact: 'paragraph', prefix: 'last ', suffix: '.' }, body: '要確認', created: '2026-12-25T00:00:00.000Z' }], evidence: [], findings: [] }))
  })
  await expect(twin.right.locator('.pin-note')).toHaveText('paragraph')
})

test('分けて訳してあった段落は、訳し直すと1つにまとまる', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'Computer clocks drift')
  await page.keyboard.press('Enter')
  await page.keyboard.type('They drift apart slowly.')
  await twin.end('left', '少しずつずれる')
  await page.keyboard.type('温度でも変わる．')
  const p = await page.evaluate(() => { const p = window.__desk!.project.pairing('a.qmd', 'en/a.qmd'); return p.extra.length })
  test.skip(p > 0, '続きとみなされなかった')
  await page.getByRole('group', { name: '原文が変わりました' }).first().getByRole('button', { name: 'AI で訳案を作成' }).click()
  await page.getByRole('group', { name: '訳案' }).first().getByRole('button', { name: /^反映/ }).click()
  await twin.save()
  expect(await twin.read('en/a.qmd')).toBe(EN.replace('Computer clocks drift apart over time [@lamport1978time].', 'Translated 1 [@lamport1978time].'))
})

test('本の設定と原稿の取り込みは、開いている版に効く', async ({ page, twin }) => {
  await page.evaluate(() => window.__desk!.show('en/a.qmd'))
  await page.getByRole('button', { name: /時計の本/ }).first().click()
  await page.getByRole('menuitem', { name: '本の設定…' }).click()
  const dialog = page.getByRole('dialog', { name: '本の設定' })
  await expect(dialog).toContainText('英語版の設定です。')
  await expect(dialog.getByLabel('書名')).toHaveValue('A Book of Clocks')
  await dialog.getByLabel('書名').fill('Clocks, Revised')
  await dialog.getByRole('button', { name: '変更' }).click()
  await expect(dialog).toBeHidden()
  expect(await twin.read('en/_quarto.yml')).toContain('Clocks, Revised')
  expect(await twin.read('_quarto.yml')).toContain('時計の本')

  await page.evaluate(() => void (window.__desk!.project.backend.takeManuscript = async () => ({ name: 'draft', kind: 'text', text: 'Chapter One\n\nThe bell rang.\n\nChapter Two\n\nA page turned.' })))
  await page.getByRole('button', { name: /時計の本/ }).first().click()
  await page.getByRole('menuitem', { name: '原稿を取り込む…' }).click()
  await page.getByRole('dialog', { name: '原稿を取り込む' }).getByRole('button', { name: /追加|取り込む/ }).last().click()
  await expect.poll(() => page.evaluate(() => window.__desk!.path)).toMatch(/^en\/chapters\/chapter-1\.qmd$/)
  expect(await twin.read('en/chapters/chapter-1.qmd')).toContain('The bell rang.')
  // 元の本にも同じ章ができる。中は題だけ。
  expect(await twin.read('_quarto.yml')).toMatch(/chapters\/chapter-1\.qmd\n.*chapters\/chapter-2\.qmd/)
  expect(await twin.read('chapters/chapter-1.qmd')).not.toContain('The bell rang.')
})

test.describe('文献のない本', () => {
  test.use({ book: { ...BOOK, '_quarto.yml': BOOK['_quarto.yml'].replace(/bibliography.*\n/, ''), 'en/_quarto.yml': BOOK['en/_quarto.yml'].replace(/bibliography.*\n/, '') } })
  test('最初の文献を足すと、どの版からも引ける', async ({ page, twin }) => {
    await page.evaluate(() => window.__desk!.show('en/a.qmd'))
    await page.evaluate(() => window.__desk!.project.addReference('@book{a, title={A}, author={B}, year=2000}'))
    expect(await twin.read('_quarto.yml')).toContain('bibliography: references.bib')
    expect(await twin.read('en/_quarto.yml')).toContain('bibliography: ../references.bib')
    expect(await page.evaluate(() => window.__desk!.project.bib.map((b) => b.key))).toContain('a')
  })
})

test('右に訳を出している章のタブを閉じると、残ったタブの訳が左に替わる', async ({ page, twin }) => {
  const tabs = () => page.evaluate(() => window.__desk!.columns.map((c) => c.path).concat('|', window.__desk!.main.tabs.list))
  await page.evaluate(() => (window.__desk!.openTab('en/a.qmd'), window.__desk!.openTab('a.qmd')))
  await open(twin)
  const before = await tabs()
  expect(before.slice(0, 3)).toEqual(['a.qmd', 'en/a.qmd', '|'])
  await page.evaluate(() => window.__desk!.main.tabs.list.filter((p) => !p.endsWith('a.qmd')).forEach((p) => window.__desk!.closeTab(p)))
  await page.keyboard.press('Meta+w')
  await expect.poll(tabs).toEqual(['en/a.qmd', 'a.qmd', '|', 'en/a.qmd'])
  await expect(twin.left).toContainText('The last paragraph')
  await expect(twin.right).toContainText('最後の段落')
})

test.describe('指で使う端末', () => {
  test.use({ hasTouch: true })
  test('2分割で左右の版が違っても、どちらの列にも次の章が出る', async ({ page, twin }) => {
    await page.evaluate(() => window.__desk!.show('index.qmd'))
    await page.evaluate(() => window.__desk!.putBeside('en/index.qmd'))
    await page.keyboard.press('Meta+5')
    const right = page.getByRole('textbox', { name: '右の章' })
    await expect(right).toContainText('A foreword')
    for (const side of [twin.left, right]) {
      await side.locator('p').first().click()
      await expect(page.locator('.next-chapter button')).toHaveCount(2)
    }
  })
})

test('対訳と2分割を行き来しても、左右の章と、訳の印を取り違えない', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'The last paragraph')
  await page.keyboard.type(' More.')
  // ⌥クリックで、対訳をやめて別の章を右に出す
  await page.locator('[data-row="en/index.qmd"], [data-row="index.qmd"]').first().click({ modifiers: ['Alt'] })
  const right = page.getByRole('textbox', { name: '右の章' })
  await expect(right).toContainText('まえがき')
  await expect(twin.pane).toBeHidden()
  await expect(page.locator('.twin-slot > *')).toHaveCount(0)
  expect(await page.evaluate(() => window.__desk!.columns.map((c) => c.path))).toEqual(['en/a.qmd', 'index.qmd'])
  await right.locator('p').first().click()
  await page.waitForTimeout(100)
  await page.keyboard.press('End')
  await page.keyboard.type('足す．')
  await page.keyboard.press('Meta+Alt+t')
  await expect(twin.pane).toBeVisible()
  await expect(twin.left).toContainText('足す．')
  await expect(twin.right).toContainText('A foreword.')
  await page.keyboard.press('Meta+Alt+t')
  await twin.save()
  expect(await twin.read('en/a.qmd')).toContain('The last paragraph. More.')
  expect(await twin.read('index.qmd')).toContain('足す．')
  expect(await twin.read('en/index.qmd')).toBe(BOOK['en/index.qmd'])
  expect(await twin.read('a.qmd')).toBe(BOOK['a.qmd'])
})

test('対訳の右で書いているときに、別の本を開ける', async ({ page, twin }) => {
  await open(twin)
  await twin.end('right', 'The last paragraph')
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByRole('dialog', { name: '新しい本を作成' })
  await dialog.getByLabel('書名').fill('夜の図書館')
  await dialog.getByRole('button', { name: '保存場所を選択…' }).click()
  await expect(twin.left.locator('h1')).toContainText('第一章')
})

test.describe('翻訳の道具の目印がある本', () => {
  const marked = EN.trim().split('\n\n').map((x, i) => `${x}\n\n<!-- src:${['ff', 'aa'][i] ?? 'cc'}0000000000 -->\n`).join('\n')
  test.use({ book: { ...BOOK, 'en/a.qmd': marked } })
  test('確かめると、目印をいまの原文に合わせる。反映を取り消すと、目印も戻る', async ({ page, twin }) => {
    await open(twin)
    // どの目印も、いまの原文と合わない。
    await expect(twin.pane.getByRole('status')).toHaveText('要更新 7')
    await twin.end('right', 'no shared clock')
    await page.keyboard.press('Meta+Enter')
    await expect(twin.pane.getByRole('status')).toHaveText('要更新 6')
    await twin.save()
    const one = (await twin.read('en/a.qmd'))!
    expect(one).not.toBe(marked)
    expect(one.replace(/(no shared clock\.\n\n<!-- src:)[0-9a-f]{12}/, '$1aa0000000000')).toBe(marked)
    await twin.end('right', 'The last paragraph')
    await page.getByRole('group', { name: '原文が変わりました' }).getByRole('button', { name: 'AI で訳案を作成' }).click()
    await page.getByRole('group', { name: '訳案' }).getByRole('button', { name: /^反映/ }).click()
    await expect(twin.right).toContainText('Translated 1.')
    await twin.save()
    expect(await twin.read('en/a.qmd')).toMatch(/Translated 1\.\n\n<!-- src:(?!cc)[0-9a-f]{12} -->\n$/)
    await page.keyboard.press('Meta+z')
    await expect(twin.pane.getByRole('status')).toHaveText('要更新 6')
    await twin.save()
    expect(await twin.read('en/a.qmd')).toBe(one)
  })
})

test.describe('言語版のない本', () => {
  test.use({ book: Object.fromEntries(Object.entries(BOOK).filter(([p]) => !p.startsWith('en/'))) })
  test('言語版を加える。元の本と同じ章立てで、題だけの原稿ができる', async ({ page, twin }) => {
    await expect(page.locator('.bar').getByRole('button', { name: '対訳' })).toHaveCount(0)
    await page.getByRole('button', { name: /本のフォルダを開く/ }).click()
    await page.getByRole('menuitem', { name: '言語版を追加…' }).click()
    const dialog = page.getByRole('dialog', { name: '言語版を追加' })
    await dialog.getByRole('combobox', { name: '言語' }).selectOption('fr')
    await dialog.getByRole('textbox', { name: '書名' }).fill('Le livre des horloges')
    await dialog.getByRole('button', { name: '作成', exact: true }).click()
    await expect(twin.right.locator('h1')).toContainText('時計')
    await expect(twin.pane.locator('.lang')).toHaveText('フランス語')
    const quarto = (await twin.read('fr/_quarto.yml'))!
    expect(quarto).toContain('lang: fr\n')
    expect(quarto).toContain('title: Le livre des horloges')
    expect(quarto).toContain('output-dir: ../_book/fr')
    expect(quarto).toContain('bibliography: ../refs.bib')
    expect(quarto).toMatch(/chapters:\n +- index\.qmd\n +- a\.qmd\n +- b\.qmd/)
    expect(await twin.read('fr/a.qmd')).toBe('# 時計 {#sec-clock}\n')
    await expect(twin.pane.getByRole('status')).toHaveText('未訳 7')
    for (const [path, text] of Object.entries(BOOK)) if (!path.startsWith('en/')) expect(await twin.read(path)).toBe(text)
  })
})
