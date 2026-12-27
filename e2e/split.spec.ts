import { CONSENSUS, expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

const RIGHT = '.split-pane .manuscript'
const pane = (page: Page) => page.getByRole('region', { name: '横に表示した章' })
const right = (page: Page) => page.getByRole('textbox', { name: '右の章' })
const path = (page: Page) => page.evaluate(() => window.__desk!.path)
const sides = (page: Page) => page.evaluate(() => window.__desk!.columns.map((c) => c.path))
/** アウトラインの章の行。 */
const row = (page: Page, path: string) => page.locator(`[data-row="${path}"]`)
const open = async (page: Page) => {
  await page.keyboard.press('Meta+5')
  await expect(right(page)).toContainText('合意とは')
}
/** 右の章の文の後ろに書く。 */
const writeRight = async (app: App, page: Page, after: string, text: string) => {
  await app.caretAfter(after, RIGHT)
  // 押した直後（20ミリ秒ほど）は、まだ画面にカーソルが出ていないことがある。
  await expect.poll(() => page.evaluate((root) => !!getSelection()?.anchorNode?.parentElement?.closest(root), RIGHT)).toBe(true)
  await page.keyboard.type(text)
  await expect(right(page)).toContainText(after + text)
}

test('左右の章を、どちらも書いて保存でき、取り消しは章ごとに効く', async ({ app, page }) => {
  await open(page)
  expect(await sides(page)).toEqual([TIME, CONSENSUS])
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('左の文．')
  await writeRight(app, page, '選んだ値は後から変わらない．', '右の文．')
  expect(await path(page)).toBe(CONSENSUS)
  await app.save()
  expect(await app.read(TIME)).toContain('左の文．')
  expect(await app.read(CONSENSUS)).toContain('右の文．')
  await page.keyboard.press('Meta+z')
  await expect(right(page)).not.toContainText('右の文．')
  await expect(app.manuscript).toContainText('左の文．')
  await app.caretAfter('左の文．')
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).not.toContainText('左の文．')
  // 閉じると左の章が残り、続けて書ける
  await page.keyboard.press('Meta+5')
  await expect(pane(page)).toBeHidden()
  await page.keyboard.type('続き．')
  await expect(app.manuscript).toContainText('離れていく．続き．')
})

test('左右を入れ替えても、欄を開いて閉じても、取り消しとやり直しは章ごとに効く', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('一の文．')
  await writeRight(app, page, '選んだ値は後から変わらない．', '二の文．')
  const has = () => page.evaluate(([time, other]) => [time, other].map((p, i) => window.__desk!.project.chapter(p).doc.textContent.includes(['一の文．', '二の文．'][i])), [TIME, CONSENSUS])
  await pane(page).getByRole('button', { name: '左右を入れ替える' }).click()
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.press('Meta+z')
  expect(await has()).toEqual([true, false])
  await page.keyboard.press('Meta+Shift+z')
  expect(await has()).toEqual([true, true])
  await app.caretAfter('一の文．', RIGHT)
  await page.keyboard.press('Meta+z')
  expect(await has()).toEqual([false, true])
  // 欄を開くと、書いていた章だけが残る。そこでやり直し、戻してからも、もう片方は動かない
  await page.keyboard.press('Meta+1')
  await expect(pane(page)).toBeHidden()
  expect(await sides(page)).toEqual([TIME])
  await page.keyboard.press('Meta+Shift+z')
  expect(await has()).toEqual([true, true])
  await page.keyboard.press('Meta+1')
  await expect(right(page)).toContainText('一の文．')
  await page.keyboard.press('Meta+z')
  expect(await has()).toEqual([false, true])
  await app.caretAfter('二の文．')
  await page.keyboard.press('Meta+z')
  expect(await has()).toEqual([false, false])
})

test('開閉をくり返しても、部品は増えず、カーソルのある章に付く', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  for (const key of ['Meta+1', 'Meta+3', 'Meta+4', 'Meta+2', 'Meta+.', 'Meta+1']) {
    await page.keyboard.press(key)
    await expect(pane(page)).toBeHidden()
    expect(await sides(page)).toEqual([CONSENSUS])
    await page.keyboard.press(key)
    await expect(right(page)).toContainText('合意とは')
    expect(await sides(page)).toEqual([TIME, CONSENSUS])
    expect(await path(page)).toBe(CONSENSUS)
  }
  expect(await page.evaluate(() => ['.host', '.manuscript', '.finder', '.section-notes'].map((s) => document.querySelectorAll(s).length))).toEqual([2, 2, 0, 0])
  // 検索は右の章だけ
  await page.keyboard.press('Meta+f')
  await page.getByRole('textbox', { name: '検索する文字列' }).fill('合意')
  await expect(pane(page).locator('.finder input').first()).toBeVisible()
  await expect(page.locator('.finder .count')).toHaveText(/^\d+\/\d+$/)
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.press('Escape')
  // 校正の指摘は、左右それぞれの章に付く
  await page.evaluate(([time, other]) => {
    const d = window.__desk!
    const of = (path: string, exact: string) => ({ path, finding: { id: path, by: 'word' as const, block: d.project.chapter(path).doc.children.find((n) => n.textContent.includes(exact))!.attrs.bid, quote: { exact, prefix: '', suffix: '' }, category: 'x', message: '', suggestion: '直した語' } })
    d.addFindings([of(time, '水晶発振器'), of(other, '複数のプロセス')], () => false)
  }, [TIME, CONSENSUS])
  await expect(app.manuscript.locator('.pin-finding')).toHaveText('水晶発振器')
  await expect(right(page).locator('.pin-finding')).toHaveText('複数のプロセス')
  await right(page).locator('.pin-finding').click()
  await page.keyboard.press('Meta+3')
  await expect(app.pane('校正')).toBeVisible()
  expect(await sides(page)).toEqual([CONSENSUS])
})

test('右で書いた文も、ほかのアプリに移るときと、別の本を開くときに残る', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('左の文．')
  await writeRight(app, page, '選んだ値は後から変わらない．', '右の文．')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect.poll(() => app.read(CONSENSUS), { timeout: 1000 }).toContain('右の文．')
  expect(await app.read(TIME)).toContain('左の文．')
  // 右にカーソルのあるまま、別の本へ
  await page.keyboard.press('Meta+Shift+n')
  const dialog = page.getByRole('dialog', { name: '新しい本を作成' })
  await dialog.getByLabel('書名').fill('夜の図書館')
  await dialog.getByRole('button', { name: '保存場所を選択…' }).click()
  await expect(app.manuscript.locator('h1')).toContainText('第一章')
  await expect(pane(page)).toBeHidden()
  await page.keyboard.type('書き始める。')
  await app.save()
  expect(await app.read('chapters/chapter-1.qmd')).toContain('書き始める。')
})

test('アウトラインで選んだ章は、カーソルのある列に開く。もう出ている章なら、その列へ移る', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  await expect(row(page, CONSENSUS)).toHaveClass(/is-current/)
  await expect(row(page, TIME)).toHaveClass(/is-beside/)
  await row(page, 'index.qmd').click()
  expect(await sides(page)).toEqual([TIME, 'index.qmd'])
  await row(page, TIME).click()
  expect(await sides(page)).toEqual([TIME, 'index.qmd'])
  expect(await path(page)).toBe(TIME)
  // ⌥クリックは、いつも右に開く
  await row(page, CONSENSUS).click({ modifiers: ['Alt'] })
  expect(await sides(page)).toEqual([TIME, CONSENSUS])
  expect(await path(page)).toBe(TIME)
  await row(page, 'index.qmd').click({ modifiers: ['Alt'] })
  expect(await sides(page)).toEqual([TIME, 'index.qmd'])
  // 戻る、進むは、左右のどちらの章へも届く
  await app.caretAfter('少しずつ離れていく．')
  await row(page, CONSENSUS).click()
  expect(await sides(page)).toEqual([CONSENSUS, 'index.qmd'])
  await page.keyboard.press('Meta+[')
  expect(await sides(page)).toEqual([TIME, 'index.qmd'])
})

test('列を出し入れしても、見ていた段落は上端から動かない', async ({ app, page }) => {
  /** 先行関係の見出しの、列の上端からの高さ。 */
  const at = (root: string) =>
    page.evaluate((root) => {
      const head = [...document.querySelectorAll(`${root} h2`)].find((h) => h.textContent!.includes('先行関係'))!
      return Math.round(head.getBoundingClientRect().top - head.closest('.sheet')!.getBoundingClientRect().top)
    }, root)
  await app.caretAfter('Lamportはこの考えを次の形に定めた')
  await page.evaluate((now) => document.querySelector('.sheet')!.scrollBy({ top: now + 6, behavior: 'instant' }), await at('.manuscript'))
  const near = (root: string) => expect.poll(async () => Math.abs((await at(root)) + 6)).toBeLessThanOrEqual(3)
  await near('.manuscript')
  await open(page)
  await near('.manuscript')
  await page.keyboard.press('Meta+5')
  await expect(pane(page)).toBeHidden()
  await near('.manuscript')
  await open(page)
  await pane(page).getByRole('button', { name: '左右を入れ替える' }).click()
  await expect(right(page)).toContainText('分散システムには')
  await near(RIGHT)
  await page.keyboard.press('Meta+1')
  await expect(pane(page)).toBeHidden()
  await near('.manuscript')
  await page.keyboard.press('Meta+1')
  await expect(right(page)).toContainText('分散システムには')
  await near(RIGHT)
})

test('ほかの欄や Zen のあいだは、書いている章だけになり、終えると元の左右に戻る', async ({ app, page }) => {
  await open(page)
  await writeRight(app, page, '選んだ値は後から変わらない．', '右の文．')
  await page.keyboard.press('Meta+1')
  await expect(app.pane('資料')).toBeVisible()
  await expect(pane(page)).toBeHidden()
  expect(await sides(page)).toEqual([CONSENSUS])
  await app.caretAfter('右の文．')
  await page.keyboard.type('欄の横で．')
  await page.keyboard.press('Meta+1')
  await expect(right(page)).toContainText('右の文．欄の横で．')
  expect(await sides(page)).toEqual([TIME, CONSENSUS])
  expect(await path(page)).toBe(CONSENSUS)
  await page.keyboard.type('戻って．')
  await expect(right(page)).toContainText('欄の横で．戻って．')

  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  expect(await sides(page)).toEqual([CONSENSUS])
  await page.keyboard.type('禅．')
  await expect(app.manuscript).toContainText('戻って．禅．')
  await page.keyboard.press('Meta+.')
  await expect(right(page)).toContainText('戻って．禅．')
  expect(await sides(page)).toEqual([TIME, CONSENSUS])
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.split-pane .manuscript'))).toBe(true)
  await page.keyboard.type('戻る．')
  await expect(right(page)).toContainText('禅．戻る．')
  await expect(app.manuscript).not.toContainText('戻る．')
  // Zen から章を選ぶと、書いていた右の列に開く
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await page.keyboard.press('Meta+t')
  const box = pane(page).getByRole('combobox', { name: '開く章を検索' })
  await expect(box).toBeFocused()
  await box.fill('はじめに')
  await page.keyboard.press('Enter')
  await expect.poll(() => sides(page)).toEqual([TIME, 'index.qmd'])
})

test('メモ、検索、縦書きは、カーソルのある章に付く', async ({ app, page }) => {
  await open(page)
  await app.select('逆に，合意を繰り返せば', RIGHT)
  await app.bubble('メモ').click()
  await expect(page.getByRole('textbox', { name: '新しいメモ' })).toBeFocused()
  await page.keyboard.type('例を足す')
  await page.keyboard.press('Meta+Enter')
  await expect(right(page).locator('.pin-note')).toHaveText('逆に，合意を繰り返せば')
  // 余白に出せないので、その章の列の下に出す
  await expect(pane(page).getByRole('note', { name: 'この節の構想メモ' })).toContainText('例を足す')
  await app.save()
  expect((await app.json(`.fude/${CONSENSUS}.json`)).notes[0].body).toBe('例を足す')

  // 本全体を探して列を移っても、検索の欄は打ち続けられる
  await page.keyboard.press('Meta+f')
  const field = page.getByRole('textbox', { name: '検索する文字列' })
  await expect(field).toBeFocused()
  await expect(pane(page).locator('.finder input').first()).toBeVisible()
  await page.keyboard.press('Meta+Shift+f')
  await field.fill('巻き戻る')
  await expect(page.locator('.finder .hits')).toContainText('巻き戻る')
  await page.keyboard.press('Enter')
  await expect.poll(() => path(page)).toBe(TIME)
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('巻き戻る')
  await expect(pane(page).locator('.finder')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(field).toBeHidden()

  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  await page.keyboard.press('Meta+Alt+5')
  const body = pane(page).locator('.is-vertical')
  await expect(body).toContainText('合意とは')
  expect(await sides(page)).toEqual([CONSENSUS])
  await pane(page).getByRole('button', { name: '縦書き', exact: true }).click()
  await pane(page).getByRole('combobox', { name: '横に表示する章' }).selectOption(TIME)
  await expect(right(page)).toContainText('分散システムには')
  expect(await sides(page)).toEqual([CONSENSUS, TIME])
})

test('左と同じ章は、右に読むだけの形で映す', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('少しずつ離れていく．')
  await row(page, TIME).click({ modifiers: ['Alt'] })
  await expect(pane(page).locator('.reading').first()).toContainText('時間と順序')
  await expect(right(page)).toHaveCount(0)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('左の文．')
  await expect(pane(page)).toContainText('離れていく．左の文．')
  // 左が別の章に移ると、右も書けるようになる
  await page.evaluate((p) => window.__desk!.open(p), CONSENSUS)
  await expect(right(page)).toContainText('離れていく．左の文．')
  await writeRight(app, page, '左の文．', '右の文．')
})

test('前提の段落を、もう片方の列から選ぶ', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.press('Meta+Shift+l')
  await expect(page.locator('.app.is-picking')).toBeVisible()
  await right(page).getByText('選んだ値は後から変わらない．').click()
  await expect(page.locator('.app.is-picking')).toHaveCount(0)
  const edge = await page.evaluate(() => window.__desk!.project.logic.edges.at(-1)!)
  expect([edge.from.file, edge.to.file]).toEqual([CONSENSUS, TIME])
  expect(await sides(page)).toEqual([TIME, CONSENSUS])
  expect(await path(page)).toBe(TIME)
})

test('ほかの変更とぶつかった章の列に、知らせが出る', async ({ app, page }) => {
  await open(page)
  await writeRight(app, page, '選んだ値は後から変わらない．', '右の文．')
  await app.caretAfter('少しずつ離れていく．')
  await app.rewrite(CONSENSUS, '合意とは，', '合意（よその編集）とは，')
  await page.keyboard.press('Meta+s')
  const banner = pane(page).getByRole('alert')
  await expect(banner).toContainText('「合意」が別のアプリで変更されました')
  expect(await path(page)).toBe(TIME)
  await page.keyboard.type('左の文．')
  await expect.poll(() => app.read(TIME), { timeout: 6000 }).toContain('左の文．')
  await banner.getByRole('button', { name: '編集を破棄して再読み込み' }).click()
  await expect(banner).toBeHidden()
  await expect(right(page)).toContainText('よその編集')
  await expect(app.manuscript).toContainText('左の文．')
  // 右の章を上書きしても、左の章は書き替わらない
  await writeRight(app, page, '選んだ値は後から変わらない．', '残す文．')
  await app.caretAfter('左の文．')
  await app.rewrite(CONSENSUS, 'よその編集', 'また別の編集')
  await page.keyboard.press('Meta+s')
  const before = await app.read(TIME)
  await banner.getByRole('button', { name: 'この内容で上書き' }).click()
  await expect(banner).toBeHidden()
  expect(await app.read(CONSENSUS)).toContain('残す文．')
  expect(await app.read(CONSENSUS)).not.toContain('また別の編集')
  expect(await app.read(TIME)).toBe(before)
})

test('読み直しを待つあいだに右で書き始めたら、書いた文を残して知らせる', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  await app.rewrite(CONSENSUS, '合意とは，', '合意（よその編集）とは，')
  // 変わったと分かったあと、読み直しの途中で止める
  await page.evaluate((path) => {
    const w = window as unknown as { __go: () => void; __checked: Promise<void>; __waiting: boolean }
    const { backend } = window.__desk!.project
    const real = backend.readText
    let reads = 0
    backend.readText = async (p) => {
      const text = await real(p)
      if (p === path && ++reads === 2) {
        w.__waiting = true
        await new Promise<void>((done) => (w.__go = done))
      }
      return text
    }
    w.__checked = window.__desk!.checkDisk().finally(() => (backend.readText = real))
  }, CONSENSUS)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __waiting: boolean }).__waiting)).toBe(true)
  await page.keyboard.type('待つあいだの文．')
  await page.evaluate(() => {
    const w = window as unknown as { __go: () => void; __checked: Promise<void> }
    w.__go()
    return w.__checked
  })
  await expect(pane(page).getByRole('alert')).toContainText('「合意」が別のアプリで変更されました')
  await expect(right(page)).toContainText('待つあいだの文．')
  expect(await app.read(CONSENSUS)).toContain('よその編集')
})

test('読み上げは、もう片方の列へ移っても続く', async ({ app, page }) => {
  await open(page)
  await app.caretAfter('NTPは時計を')
  await app.bar('読み上げ').click()
  const player = page.getByRole('group', { name: '読み上げ' })
  await expect(player).toBeVisible()
  await writeRight(app, page, '選んだ値は後から変わらない．', '右の文．')
  // 声の言語も、カーソルのある章ではなく、読んでいる章に合わせる
  const spoken = await page.evaluate(() => {
    const { project } = window.__desk!
    const real = project.speaking
    let of = ''
    project.speaking = (path, f) => ((of = path), real(path, f))
    window.__next()
    project.speaking = real
    return of
  })
  expect(spoken).toBe(TIME)
  await expect(player.locator('.now')).toHaveText('往復の遅延が対称だと仮定して，ずれを見積もる．')
  expect(await page.evaluate(() => [...(CSS.highlights.get('reading') ?? [])].map((r) => (r as Range).toString()).join(''))).toBe('往復の遅延が対称だと仮定して，ずれを見積もる．')
  // 読んでいる章が画面からなくなったら止める
  await app.caretAfter('少しずつ離れていく．')
  await row(page, 'index.qmd').click()
  await expect(player).toBeHidden()
})

test.describe('細い窓', () => {
  test.use({ viewport: { width: 740, height: 900 } })
  test('上下に並べて、どちらも書ける', async ({ app, page }) => {
    await open(page)
    const [a, b] = await Promise.all([app.manuscript, right(page)].map((x) => x.evaluate((el) => el.closest('.sheet')!.getBoundingClientRect().toJSON())))
    expect(b.top).toBeGreaterThanOrEqual(a.bottom)
    expect(b.width).toBeGreaterThan(700)
    await writeRight(app, page, '選んだ値は後から変わらない．', '下の文．')
    await app.caretAfter('少しずつ離れていく．')
    await page.keyboard.type('上の文．')
    await app.save()
    expect(await app.read(TIME)).toContain('上の文．')
    expect(await app.read(CONSENSUS)).toContain('下の文．')
  })
})

test('右の列でカーソルから離れた所を読んでいて Zen に入っても、読んでいた所が残る', async ({ app, page }) => {
  // 章の終わりで止まると、測り損ねても合ってしまう。窓を低くして、前後に余裕を持たせる。
  await page.setViewportSize({ width: 1440, height: 420 })
  await open(page)
  await app.caretAfter('選んだ値は後から変わらない．', RIGHT)
  const seen = () => page.evaluate(() => {
    const { view, state, sheet } = window.__desk!
    const { top } = sheet!.getBoundingClientRect()
    const el = [...view.dom.children].find((x) => x.getBoundingClientRect().bottom > top)!
    return { text: el.textContent!.slice(0, 12), y: Math.round(el.getBoundingClientRect().top), caret: view.coordsAtPos(state.selection.head).bottom - top }
  })
  // Zen では画面が縦に広がる。終わりまで送ると、その分を送れないので、手前で止める。
  await page.evaluate(() => {
    const sheet = window.__desk!.sheet!
    sheet.scrollTop = sheet.scrollHeight - sheet.clientHeight - 260
    // いちばん上の段落の途中を、画面の上端に合わせる。頭にそろえると、測り損ねても、たまたま合う。
    const { top } = sheet.getBoundingClientRect()
    sheet.scrollTop += [...window.__desk!.view.dom.children].find((x) => x.getBoundingClientRect().top > top)!.getBoundingClientRect().top - top + 30
  })
  const before = await seen()
  expect(before.caret).toBeLessThan(0)
  await page.keyboard.press('Meta+.')
  await expect(page.locator('.app.is-zen')).toBeVisible()
  await expect(pane(page)).toBeHidden()
  const y = await page.evaluate((text) => Math.round([...window.__desk!.view.dom.children].find((x) => x.textContent!.startsWith(text))!.getBoundingClientRect().top), before.text)
  expect(Math.abs(y - before.y)).toBeLessThanOrEqual(2)
})
