import type { Page } from '@playwright/test'
import { CONSENSUS, expect, test, TIME } from './app'

test('別の章を横に出して見ながら書き、左右を入れ替える', async ({ app, page }) => {
  await app.row(/合意/).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '横に表示' }).click()
  const pane = page.getByRole('region', { name: '横に表示した章' })
  await expect(pane.locator('.manuscript')).toContainText('合意とは')
  // 開いている章は替わらず、そのまま書ける
  expect(await page.evaluate(() => window.__desk!.path)).toBe(TIME)
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.type('書き足す．')
  await app.save()
  expect(await app.read(TIME)).toContain('書き足す．')
  // 入れ替えても、カーソルは書いていた章に残る
  await pane.getByRole('button', { name: '左右を入れ替える' }).click()
  await expect(app.manuscript).toContainText('合意とは')
  await expect(pane).toContainText('書き足す．')
  await expect.poll(() => pane.locator('figure img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  await page.keyboard.type('続き．')
  await expect(pane).toContainText('書き足す．続き．')
  await page.keyboard.press('Meta+5')
  await expect(pane).toBeHidden()
  expect(await page.evaluate(() => window.__desk!.path)).toBe(CONSENSUS)
})

test('書いている章を、横に縦書きで映す', async ({ app, page }) => {
  await app.caretAfter('少しずつ離れていく．')
  await page.keyboard.press('Meta+Alt+5')
  const body = page.getByRole('region', { name: '横に表示した章' }).locator('.is-vertical')
  await expect(body).toContainText('少しずつ離れていく．')
  expect(await body.evaluate((e) => getComputedStyle(e).writingMode)).toBe('vertical-rl')
  await page.keyboard.type('書き足す．')
  await expect(body.locator('.is-now')).toContainText('書き足す．')
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  // 章を移ると、縦書きのほうも付いてくる
  await page.evaluate((path) => window.__desk!.open(path), CONSENSUS)
  await expect(body.locator('h3').first()).toHaveText('合意')
  await page.getByRole('button', { name: '縦書き', exact: true }).click()
  await expect(body).toHaveCount(0)
})

test('縦書きでは、和文に接した短い数字や1字の記号を、横に倒さず立てる', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('12月の3日，えっ!?と2026年に8.6冊，x軸．')
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.tcy').first()).toBeVisible()
  const stood = await pane.locator('.tcy').allTextContents()
  expect(stood).toEqual(expect.arrayContaining(['12', '3', '!?', '8.6', 'x', 'ρ', 'τ']))
  expect(stood).not.toEqual(expect.arrayContaining(['20']))
  // 何字並べても、1字分の高さに収まる
  for (const said of ['12', '8.6', 'ρ']) {
    const box = (await pane.locator('.tcy', { hasText: said }).first().boundingBox())!
    expect(box.height, said).toBeLessThan(box.width * 1.4)
  }
  // 倒したままの式も、前の字とのあいだが空かない
  const gap = await pane.locator('.katex-html', { hasText: '2ρτ' }).first().evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const before = document.createRange()
    const text = el.closest('.katex')!.previousSibling as Text
    before.setStart(text, text.length - 1)
    before.setEnd(text, text.length)
    const glyph = [...el.querySelectorAll('*')].find((e) => !e.childElementCount && e.textContent === '2')!
    return glyph.getBoundingClientRect().top - before.getBoundingClientRect().bottom
  })
  expect(gap).toBeLessThan(6)
  // 横書きに戻せば、ふつうの字に戻る
  await pane.getByRole('button', { name: '縦書き' }).click()
  await expect(pane.locator('.tcy')).toHaveCount(0)
})

test('縦書きで立てた数字と記号は、漢字と同じ中心に並ぶ', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('国1国50国8.6国x国')
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.tcy', { hasText: '8.6' })).toBeVisible()
  // ずれは1字の1割ほどなので、大きくして測る
  await page.addStyleTag({ content: '.chapter-pane .reading { font-size: 60px !important; color: #000 !important } .chapter-pane, .chapter-pane * { background: #fff !important }' })
  await page.evaluate(() => document.fonts.ready)
  await pane.locator('.tcy', { hasText: 'x' }).first().scrollIntoViewIfNeeded()
  // 残りの段落を描き足し、書いている所へ送り終わるまで、字の場所は動く。
  await pane.locator('.tcy', { hasText: '8.6' }).evaluate(async (el) => {
    for (let same = 0, last = ''; same < 20; ) {
      await new Promise((r) => requestAnimationFrame(r))
      const { x, y } = el.getBoundingClientRect()
      same = `${x} ${y}` === last ? same + 1 : 0
      last = `${x} ${y}`
    }
  })
  const spots = await pane.locator('.tcy', { hasText: '8.6' }).evaluate((el) => {
    const out: { said: string; x: number; y: number; width: number; height: number }[] = []
    const put = (said: string, r: DOMRect) => out.push({ said, x: r.x + r.width / 2 - 45, y: r.y, width: 90, height: r.height })
    el.parentElement!.childNodes.forEach((n) => {
      if (n instanceof HTMLElement && n.matches('.tcy')) return put(n.textContent!, n.getBoundingClientRect())
      if (!(n instanceof Text)) return
      ;[...n.data].forEach((c, i) => {
        if (c !== '国') return
        const range = document.createRange()
        range.setStart(n, i)
        range.setEnd(n, i + 1)
        put(c, range.getBoundingClientRect())
      })
    })
    return out
  })
  /** 描かれた字の、左右の中心の x。 */
  const middle = async ({ x, y, width, height }: (typeof spots)[number]) => {
    const png = (await page.screenshot({ clip: { x, y, width, height } })).toString('base64')
    const at = await page.evaluate(async (png) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const canvas = document.createElement('canvas')
      ;[canvas.width, canvas.height] = [image.width, image.height]
      const c = canvas.getContext('2d')!
      c.drawImage(image, 0, 0)
      const { data } = c.getImageData(0, 0, image.width, image.height)
      const inked = [...Array(image.width).keys()].filter((i) => [...Array(image.height).keys()].some((j) => data[(j * image.width + i) * 4] < 128))
      return (inked[0] + inked.at(-1)! + 1) / 2
    }, png)
    return x + at
  }
  const seen = spots.filter((s) => s.y > 0 && s.y + s.height < 900)
  const kanji: number[] = []
  for (const s of seen) if (s.said === '国') kanji.push(await middle(s))
  const stood = seen.filter((s) => s.said !== '国')
  expect(stood.length).toBeGreaterThan(2)
  for (const s of stood) {
    const at = await middle(s)
    expect(Math.min(...kanji.map((k) => Math.abs(k - at))), s.said).toBeLessThan(3)
  }
})

test('縦書きで横に倒した欧文と数字は、漢字と同じ中心に並ぶ', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('国ABC国2026国hello国')
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.is-vertical')).toContainText('国ABC国2026国hello国')
  await page.addStyleTag({ content: '.chapter-pane .reading { font-size: 60px !important; color: #000 !important } .chapter-pane, .chapter-pane * { background: #fff !important }' })
  await page.evaluate(() => document.fonts.ready)
  const target = pane.locator('.is-vertical .reading', { hasText: '国ABC国2026国hello国' }).first()
  await target.evaluate(async (el) => {
    for (let same = 0, last = ''; same < 20; ) {
      await new Promise((r) => requestAnimationFrame(r))
      const { x, y } = el.getBoundingClientRect()
      same = `${x} ${y}` === last ? same + 1 : 0
      last = `${x} ${y}`
    }
    const view = el.closest('.is-vertical')!
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const n = walk.currentNode as Text
      const i = n.data.indexOf('国ABC国2026国hello国')
      if (i < 0) continue
      const range = document.createRange()
      range.setStart(n, i)
      range.setEnd(n, i + '国ABC国2026国hello国'.length)
      const [r, v] = [range.getBoundingClientRect(), view.getBoundingClientRect()]
      view.scrollLeft += (r.left + r.right) / 2 - (v.left + v.right) / 2
      break
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  const { view, spots } = await target.evaluate((el) => {
    const v = el.closest('.is-vertical')!.getBoundingClientRect()
    const out: { said: string; x: number; y: number; width: number; height: number }[] = []
    const put = (said: string, r: DOMRect) => out.push({ said, x: r.x + r.width / 2 - 50, y: r.y, width: 100, height: r.height })
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const n = walk.currentNode as Text
      for (const m of n.data.matchAll(/国|ABC|2026|hello/g)) {
        const range = document.createRange()
        range.setStart(n, m.index)
        range.setEnd(n, m.index + m[0].length)
        put(m[0], range.getBoundingClientRect())
      }
    }
    return { view: { left: v.left, right: v.right, top: v.top, bottom: v.bottom }, spots: out }
  })
  const middle = async ({ x, y, width, height }: (typeof spots)[number]) => {
    const png = (await page.screenshot({ clip: { x, y, width, height } })).toString('base64')
    const at = await page.evaluate(async (png) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const canvas = document.createElement('canvas')
      ;[canvas.width, canvas.height] = [image.width, image.height]
      const c = canvas.getContext('2d')!
      c.drawImage(image, 0, 0)
      const { data } = c.getImageData(0, 0, image.width, image.height)
      const inked = [...Array(image.width).keys()].filter((i) => [...Array(image.height).keys()].some((j) => data[(j * image.width + i) * 4] < 128))
      return (inked[0] + inked.at(-1)! + 1) / 2
    }, png)
    return x + at
  }
  const seen = spots.filter((s) => s.x >= view.left && s.x + s.width <= view.right && s.y >= view.top && s.y + s.height <= view.bottom && s.height > 1)
  const kanji: number[] = []
  for (const s of seen) if (s.said === '国') kanji.push(await middle(s))
  expect(kanji.length).toBeGreaterThan(0)
  const sideways = seen.filter((s) => s.said !== '国')
  expect(sideways.map((s) => s.said)).toEqual(expect.arrayContaining(['ABC', '2026', 'hello']))
  for (const s of sideways) {
    const at = await middle(s)
    expect(Math.min(...kanji.map((k) => Math.abs(k - at))), s.said).toBeLessThan(3)
  }
})

test('縦書きで長い段落を書いても、画面は行き来せず、書いている所が見えている', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.evaluate(() => {
    const d = window.__desk!
    d.view.dispatch(d.state.tr.insertText('長い段落の文が続いていく．'.repeat(70)))
  })
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.is-now')).toBeVisible()
  const lefts: number[] = []
  for (const c of 'かきくけこ') {
    await page.keyboard.type(c)
    // 手が止まってから、縦書きに合わさる。
    await expect(pane.locator('.is-now')).toContainText(`．${'かきくけこ'.slice(0, 'かきくけこ'.indexOf(c) + 1)}`)
    await page.waitForTimeout(100)
    lefts.push(await pane.locator('.is-vertical').evaluate((el) => el.scrollLeft))
    // 段落の終わりは、左の端にある。
    const [now, view] = [(await pane.locator('.is-now').boundingBox())!, (await pane.locator('.is-vertical').boundingBox())!]
    expect(now.x).toBeGreaterThan(view.x)
    expect(now.x).toBeLessThan(view.x + view.width)
  }
  expect(new Set(lefts).size).toBe(1)
})

/** 「ここに書いた」の字が、縦書きの枠の中に見えているか。 */
const wrote = (page: Page) =>
  page.locator('.chapter-pane .is-vertical').evaluate((view) => {
      const walk = document.createTreeWalker(view.querySelector('.is-now')!, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) {
        const text = walk.currentNode as Text
        const i = text.data.indexOf('ここに書いた')
        if (i < 0) continue
        const range = document.createRange()
        range.setStart(text, i)
        range.setEnd(text, i + 6)
        const [a, b] = [range.getBoundingClientRect(), view.getBoundingClientRect()]
        return a.left >= b.left && a.right <= b.right
      }
      return false
    })

test('縦書きで、改行の多い長い段落でも、書いている所が見えている', async ({ app, page }) => {
  // 縦書きでは、1行が2列に折り返す高さ。
  await page.setViewportSize({ width: 1440, height: 520 })
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  // 長い行が続いたあとに、短い行が続く。
  await page.evaluate(() => {
    const d = window.__desk!
    const { schema } = d.state
    const at = d.state.selection.from
    const lines = [...Array.from({ length: 14 }, () => '長い行の文字が続いていく．'.repeat(3)), ...Array.from({ length: 24 }, () => '短い行')]
    d.view.dispatch(d.state.tr.insert(at, lines.flatMap((x) => [schema.nodes.hardBreak.create(), schema.text(x)])))
    d.editor.commands.setTextSelection(at + 14 * (1 + '長い行の文字が続いていく．'.length * 3))
  })
  await page.keyboard.press('Alt+Meta+Digit5')
  await expect(page.locator('.chapter-pane .is-now')).toBeVisible()
  await page.keyboard.type('ここに書いた')
  await expect(page.locator('.chapter-pane .is-now')).toContainText('ここに書いた')
  await expect.poll(() => wrote(page)).toBe(true)
  await page.waitForTimeout(400)
  expect(await wrote(page)).toBe(true)
})

test('縦書きで、数式の多い長い段落でも、書いている所が見えている', async ({ app, page }) => {
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  // 前半は字だけ、後半は長い式だけの段落。境目に書く。
  await page.evaluate(() => {
    const d = window.__desk!
    const { schema } = d.state
    const at = d.state.selection.from
    const formulas = Array.from({ length: 110 }, (_, i) => schema.nodeFromJSON({ type: 'mathInline', attrs: { tex: `x_{${i}} + y_{${i}} + z_{${i}} \\leq a_{${i}} + b_{${i}} + c_{${i}}` } }))
    d.view.dispatch(d.state.tr.insert(at, [schema.text('字だけの文が続いていく．'.repeat(42)), ...formulas]))
    const caret = at + '字だけの文が続いていく．'.repeat(42).length
    d.editor.commands.setTextSelection(caret)
  })
  await page.keyboard.press('Alt+Meta+Digit5')
  const pane = page.locator('.chapter-pane')
  await expect(pane.locator('.is-now')).toBeVisible()
  await page.keyboard.type('ここに書いた')
  await expect(pane.locator('.is-now')).toContainText('ここに書いた')
  const seen = () => wrote(page)
  await expect.poll(seen).toBe(true)
  await page.waitForTimeout(400)
  expect(await seen()).toBe(true)
})
