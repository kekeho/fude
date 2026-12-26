import { expect, test, TIME } from './app'
import type { Choice, Rival, Synced } from '../src/platform/backend'

declare global {
  interface Window {
    __calls: { secret: string | null; choices: Record<string, Choice> }[]
    __answers: (Synced | string)[]
    __rivals: Rival[]
    __settled: string[]
  }
}

// 送り先と、ほかの端末は、答えを決めておいた代わりを使う。本物の git と iCloud は Rust の側で確かめる。
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__calls = []
    window.__answers = []
    window.__rivals = []
    window.__settled = []
    window.__fudeShared = {
      git: {
        sync: async (secret, choices) => {
          window.__calls.push({ secret, choices })
          const answer = window.__answers.shift() ?? { pulled: 0, sent: 0, clashes: [] }
          if (typeof answer === 'string') throw answer
          return answer
        },
      },
      backend: {
        rivals: async () => window.__rivals,
        settle: async (path) => {
          window.__settled.push(path)
          window.__rivals = window.__rivals.filter((r) => r.path !== path)
        },
      },
    }
  })
})

test('送り先を決めて、記録を合わせる', async ({ app, page }) => {
  await page.keyboard.press('Meta+4')
  const pane = app.pane('履歴')
  await pane.getByRole('button', { name: 'リモートを設定…' }).click()
  const dialog = page.getByRole('dialog', { name: 'リモートリポジトリ' })
  await expect(dialog.getByRole('textbox', { name: 'URL' })).toBeFocused()
  await page.keyboard.type('https://example.invalid/book.git')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await page.evaluate(() => (window.__answers = [{ pulled: 2, sent: 1, clashes: [] }, 'git: つながりません']))
  const sync = pane.getByRole('button', { name: '同期', exact: true })
  await sync.click()
  await expect(page.locator('.toast')).toContainText('2件取得し、1件プッシュしました')
  await sync.click()
  await expect(pane.getByRole('alert')).toContainText('つながりません')
  await app.within('履歴')
})

test('トークンを求められたら尋ね、入れたものを渡す', async ({ app, page }) => {
  await page.evaluate(() => window.__desk!.project.backend.git.setRemote('https://example.invalid/book.git'))
  await page.keyboard.press('Meta+4')
  await page.evaluate(() => (window.__answers = ['NEEDS_TOKEN', 'NEEDS_TOKEN', { pulled: 0, sent: 1, clashes: [] }]))
  await app.pane('履歴').getByRole('button', { name: '同期', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'アクセストークン' })
  await dialog.getByLabel('トークン').fill('wrong')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('このトークンでは接続できませんでした')
  await dialog.getByLabel('トークン').fill('right')
  await page.keyboard.press('Enter')
  await expect(page.locator('.toast')).toContainText('1件プッシュしました')
  expect(await page.evaluate(() => window.__calls.map((c) => c.secret))).toEqual([null, 'wrong', 'right'])
})

test('同じ所がぶつかったら、見比べて選ぶ。メモは両方残す', async ({ app, page }) => {
  await page.evaluate((path) => {
    const { backend } = window.__desk!.project
    void backend.git.setRemote('https://example.invalid/book.git')
    const meta = (...ids: string[]) => JSON.stringify({ version: 1, anchors: {}, notes: ids.map((id) => ({ id, block: 'x', quote: null, body: id, created: '' })), evidence: [], findings: [] })
    return backend.readText(path).then((text) => {
      window.__answers = [
        {
          pulled: 1,
          sent: 0,
          clashes: [
            { path, ours: text, theirs: text!.replace('NTPは時計を合わせるための手順である', 'NTPは時計を合わせる約束である'), base: text },
            { path: `.fude/${path}.json`, ours: meta('a', 'b'), theirs: meta('a', 'c'), base: meta('a') },
          ],
        },
        { pulled: 1, sent: 1, clashes: [] },
      ]
    })
  }, TIME)
  await page.keyboard.press('Meta+4')
  await app.pane('履歴').getByRole('button', { name: '同期', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '同じ箇所がリモートでも変更されています' })
  await expect(dialog.locator('.diff')).toContainText('NTPは時計を合わせる')
  const use = dialog.getByRole('button', { name: 'この内容で同期' })
  await expect(use).toBeDisabled()
  await dialog.getByRole('radio', { name: 'リモートの内容' }).check()
  await use.click()
  await expect(page.locator('.toast')).toContainText('取得し')
  const { choices } = await page.evaluate(() => window.__calls[1])
  expect(choices[TIME]).toBe('theirs')
  const merged = JSON.parse((choices[`.fude/${TIME}.json`] as { text: string }).text)
  expect(merged.notes.map((n: { id: string }) => n.id)).toEqual(['a', 'b', 'c'])
})

test('iCloud で同じ章がぶつかったら知らせ、選ばなかった版も残す', async ({ app, page }) => {
  // 次に調べるまで十数秒待つので、遅い機械では、ふつうの制限に収まらない。
  test.setTimeout(45_000)
  const text = (await app.read(TIME))!
  await page.evaluate(
    ([path, text]) => {
      window.__rivals = [{ path, device: 'iPad', at: 1_790_000_000, text }]
      window.dispatchEvent(new Event('focus'))
    },
    [TIME, text.replace('NTPは時計を合わせるための手順である', 'NTPは時計を合わせる約束である')],
  )
  // 開いたときに一度調べているので、次に調べるまで少し待つ。
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.banner')).toContainText('iPadでも同時に編集されていました', { timeout: 500 })
  }).toPass({ timeout: 18_000 })
  await page.getByRole('button', { name: '比較して選択…' }).click()
  const dialog = page.getByRole('dialog', { name: '同じ章が2台のデバイスで編集されています' })
  await dialog.getByRole('radio', { name: /iPadのバージョン/ }).check()
  await dialog.getByRole('button', { name: 'この内容で同期' }).click()
  await expect(app.manuscript).toContainText('NTPは時計を合わせる約束である')
  await expect(page.locator('.banner')).toHaveCount(0)
  await expect.poll(() => app.read(TIME)).toContain('約束である')
  expect(await page.evaluate(() => window.__settled)).toEqual([TIME])
  const folder = /\.fude\/backup\/[\d-]+/.exec((await page.locator('.toast').textContent())!)![0]
  expect(await app.read(`${folder}/${TIME}`)).toBe(text)
  // ふつうの編集なので、取り消せる。
  await app.manuscript.focus()
  await page.keyboard.press('Meta+z')
  await expect(app.manuscript).toContainText('NTPは時計を合わせるための手順である')
})
