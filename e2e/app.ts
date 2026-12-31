import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test as base, expect, type Page } from '@playwright/test'
import type { Desk } from '../src/desk'

declare global {
  interface Window {
    __desk?: Desk
    __said: string[]
    __next: () => void
    __prompts: string[]
  }
}

export const TIME = 'chapters/time.qmd'
export const CONSENSUS = 'chapters/consensus.qmd'

/** テストで開く本。`sample/` は読みものとして書き直すことがあるので、テスト用の写しを使う。資料だけは `sample/sources/` のもの。 */
const root = fileURLToPath(new URL('./book/', import.meta.url))
const files = Object.fromEntries((readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.(qmd|yml|bib|svg)$/.test(f)).map((f) => [f, readFileSync(root + f, 'utf8')]))

/** 本を開いた画面。エラーが出たら、そのテストは失敗にする。 */
export class App {
  constructor(readonly page: Page) {}

  get manuscript() {
    return this.page.getByRole('textbox', { name: '原稿' })
  }
  pane(name: 'キャンバス' | '資料' | '論理関係' | '校正' | '履歴') {
    return this.page.getByRole('region', { name, exact: true })
  }
  bar(name: string) {
    return this.page.locator('.bar').getByRole('button', { name, exact: true })
  }
  bubble(name: string) {
    return this.page.getByRole('toolbar', { name: '選択したテキスト' }).getByRole('button', { name, exact: true })
  }

  /** 右の欄のボタンや入力欄が、欄からはみ出していないか。名前の重なったスタイルで崩れると、ここで分かる。 */
  async within(name: Parameters<App['pane']>[0]) {
    const out = await this.pane(name).evaluate((pane) => {
      const p = pane.getBoundingClientRect()
      return [...pane.querySelectorAll<HTMLElement>('button, input, textarea, [role="button"]')]
        .filter((el) => el.getClientRects().length)
        .filter((el) => {
          const r = el.getBoundingClientRect()
          return r.left < p.left - 1 || r.right > p.right + 1
        })
        .map((el) => el.outerHTML.slice(0, 120))
    })
    expect(out, `${name}の欄からはみ出しているもの`).toEqual([])
  }

  /** 吹き出しの「…」の中の操作。 */
  async more(name: string) {
    await this.bubble('その他の操作').click()
    await this.page.getByRole('menuitem', { name }).click()
  }

  /** 選んだ文にメモを追加。 */
  async note(text: string, body: string) {
    await this.select(text)
    await this.bubble('メモ').click()
    await expect(this.page.getByRole('textbox', { name: '新しいメモ' })).toBeFocused()
    await this.page.keyboard.type(body)
    await this.page.keyboard.press('Meta+Enter')
    await expect(this.page.getByRole('dialog', { name: 'メモを追加' })).toBeHidden()
  }
  get margin() {
    return this.page.getByRole('complementary', { name: '余白のメモ' })
  }
  get tree() {
    return this.page.getByRole('tree', { name: '本全体' })
  }
  row(name: string | RegExp) {
    return this.tree.getByRole('treeitem', typeof name === 'string' ? { name, exact: true } : { name })
  }
  async depth(name: string) {
    await this.page.getByRole('button', { name: '表示する階層' }).click()
    await this.page.getByRole('menuitemradio', { name, exact: true }).click()
  }

  async show(path: string) {
    await this.page.evaluate((p) => window.__desk!.show(p), path)
  }
  read(path: string) {
    return this.page.evaluate((p) => window.__desk!.project.backend.readText(p), path)
  }
  /** ほかの道具による書き換え。 */
  async rewrite(path: string, from: string, to: string) {
    await this.page.evaluate(
      async ([p, a, b]) => {
        const { backend } = window.__desk!.project
        const now = (await backend.readText(p))!
        if (!now.includes(a)) throw new Error(`見つからない: ${a}`)
        await backend.writeText(p, now.replace(a, b), now)
      },
      [path, from, to],
    )
  }
  async json(path: string) {
    const text = await this.read(path)
    return text === null ? null : JSON.parse(text)
  }
  async save() {
    await this.page.keyboard.press('Meta+s')
    await expect(this.page.getByRole('status').first()).toHaveText('保存済み')
  }

  /** 原稿の中の文字列の、端の画面座標。 */
  private ends(text: string, root = '.manuscript') {
    return this.page.evaluate(
      ([text, root]) => {
        const walker = document.createTreeWalker(document.querySelector(root)!, NodeFilter.SHOW_TEXT)
        const nodes: { node: Text; at: number }[] = []
        let all = ''
        while (walker.nextNode()) {
          const node = walker.currentNode as Text
          if (node.parentElement!.closest('.tag, .head, .katex-mathml')) continue
          nodes.push({ node, at: all.length })
          all += node.data
        }
        const start = all.indexOf(text)
        if (start < 0) throw new Error(`画面に見つからない: ${text}`)
        const rect = (at: number) => {
          const hit = nodes.findLast((n) => n.at <= at)!
          const r = document.createRange()
          r.setStart(hit.node, at - hit.at)
          r.setEnd(hit.node, at - hit.at + 1)
          return { r: r.getBoundingClientRect(), el: hit.node.parentElement! }
        }
        rect(start).el.scrollIntoView({ block: 'center', behavior: 'instant' })
        const a = rect(start).r
        const b = rect(start + text.length - 1).r
        return { from: { x: a.left + a.width / 8, y: a.top + a.height / 2 }, to: { x: b.right - b.width / 4, y: b.top + b.height / 2 } }
      },
      [text, root] as const,
    )
  }
  /** マウスで引いて選ぶ。 */
  async select(text: string, root?: string) {
    const { from, to } = await this.ends(text, root)
    await this.page.mouse.move(from.x, from.y)
    await this.page.mouse.down()
    await this.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 3 })
    await this.page.mouse.move(to.x, to.y, { steps: 3 })
    await this.page.mouse.up()
  }
  /** 文字列のすぐ後ろにカーソルを置く。 */
  async caretAfter(text: string, root?: string) {
    const { to } = await this.ends(text, root)
    await this.page.mouse.click(to.x, to.y)
  }
  async drag(a: { x: number; y: number }, b: { x: number; y: number }) {
    await this.page.mouse.move(a.x, a.y)
    await this.page.mouse.down()
    await this.page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 })
    await this.page.mouse.move(b.x, b.y, { steps: 4 })
    await this.page.mouse.up()
  }
  /** 本文が決まった文だけの段落。 */
  paragraph(text: string) {
    return this.manuscript.locator('p', { hasText: text }).first()
  }
}

export const test = base.extend<{ app: App }>({
  page: async ({ page }, use) => {
    await page.addInitScript((files) => void (window.__fudeBook ??= { name: '見本の本', files }), files)
    // `NEAR=0` で、遠い段落を組まない仕組み（editor/near.ts）を、短い章でも働かせる。
    if (process.env.NEAR) await page.addInitScript((n) => localStorage.setItem('fude.near', n), process.env.NEAR)
    // `SLOW=6` で、6分の1の速さの機械で試す。時間差で起こる不具合が見つかる。
    if (process.env.SLOW) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.SLOW) })
    await use(page)
  },
  app: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.addInitScript(() => {
      // 音は出さず、読んだ文だけを控える。
      window.__said = []
      window.__fudeVoice = { speak: (text, _rate, done) => (window.__said.push(text), (window.__next = done)), cancel() {} }
    })
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    const app = new App(page)
    await app.show(TIME)
    await expect(app.manuscript).toContainText('分散システムには')
    // 図や書体が届くと下の文が動く。押す場所を測る前に待つ。
    await page.evaluate(() => document.fonts.ready.then(() => {}))
    await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.querySelectorAll<HTMLImageElement>('.manuscript figure img')].every((i) => i.complete && i.naturalWidth > 0))
    await use(app)
    expect(errors).toEqual([])
  },
})
export { expect }
