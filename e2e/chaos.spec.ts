import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from './app'

/**
 * でたらめな順で操作を重ねても、原稿とメモが壊れないこと。
 * 種を変えて試すときは CHAOS=種,種,… を付ける。落ちたら、メッセージの操作の並びをたどる。
 */
const seeds = (process.env.CHAOS ?? '1,2,3').split(',').map(Number)
for (const seed of seeds)
  test(`でたらめな操作 ${seed}`, async ({ app, page }) => {
    test.setTimeout(90_000)
    await expect(app.manuscript).toBeVisible()
    const wrong = await page.evaluate(async (seed) => (await import('/e2e/chaos-run.ts' as string)).chaos(seed), seed)
    expect(wrong).toBe('')
  })

/** 2分割にしたり戻したりしながら、同じことをする。`SPLIT=種,種` で種を変える。 */
for (const seed of (process.env.SPLIT ?? '1,2,3').split(',').map(Number))
  test(`2分割で、でたらめな操作 ${seed}`, async ({ app, page }) => {
    test.setTimeout(90_000)
    await expect(app.manuscript).toBeVisible()
    const wrong = await page.evaluate(async (seed) => (await import('/e2e/chaos-run.ts' as string)).chaos(seed, 400, true), seed)
    expect(wrong).toBe('')
  })

/** 日本語版と英語版のある本で、左右を行き来しながら同じことをする。`TWIN=種,種` で種を変える。 */
const read = (dir: string, to = '') => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(qmd|yml|bib|svg)$/.test(f)).map((f) => [to + f, readFileSync(dir + f, 'utf8')]))
test.describe('対訳', () => {
  for (const seed of (process.env.TWIN ?? '1,2,3').split(',').map(Number))
    test(`対訳を開いたまま、でたらめな操作 ${seed}`, async ({ page }) => {
      test.setTimeout(150_000)
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.addInitScript((files) => void (window.__fudeBook = { name: '見本の本', files }), { ...read('sample/'), ...read('site/book-en/', 'en/') })
      await page.goto('/')
      await page.waitForFunction(() => window.__desk)
      const wrong = await page.evaluate(async (seed) => (await import('/e2e/chaos-run.ts' as string)).chaos(seed), seed)
      expect(wrong).toBe('')
      expect(errors).toEqual([])
    })
})
