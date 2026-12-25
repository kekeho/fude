import { CONSENSUS, expect, test, TIME, type App } from './app'
import type { Page } from '@playwright/test'

/** ほかのアプリが、保存されたファイルを書き換える。 */
const outside = (page: Page, path: string, extra: string) =>
  page.evaluate(async ([path, extra]) => {
    const { backend } = window.__desk!.project
    const text = (await backend.readText(path))!
    await backend.writeText(path, `${text.trimEnd()}\n\n${extra}\n`, text)
  }, [path, extra] as const)
const discard = (page: Page) => page.getByRole('button', { name: '編集を破棄して再読み込み' }).click()
/** 書くものが残っていないところまで待つ。 */
const settled = async (app: App) => {
  await expect(app.page.getByRole('alert')).toBeHidden()
  await app.save()
  await expect.poll(() => app.page.evaluate(() => window.__desk!.project.dirty)).toBe(false)
}
const NTP = 'NTPは時計を合わせるための手順である．'

/** `from` の、題が `title` の節を移す。 */
const move = (page: Page, title: string, from: string, to: string) =>
  page.evaluate(([title, from, to]) => {
    const d = window.__desk!
    const bid = d.project.chapter(from).doc.children.find((n) => n.type.name === 'heading' && n.textContent.includes(title))!.attrs.bid
    return !!d.moveSection(bid, from, to)
  }, [title, from, to] as const)

test('節を移した先がぶつかり、読み直しても、節は消えない', async ({ app, page }) => {
  expect(await app.read(TIME)).toContain(NTP)
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  expect(await move(page, '時計はずれる', TIME, CONSENSUS)).toBe(true)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
  expect(consensus).toContain('ほかのアプリで足した文．')
  expect((time + consensus).split(NTP).length - 1).toBe(1)
})

test('節を移した先が、続けて2回ぶつかっても、節は消えない。メモも付いていく', async ({ app, page }) => {
  await page.evaluate(([path, words]) => {
    const { project } = window.__desk!
    const block = project.chapter(path).doc.children.find((n) => n.textContent.includes(words))!.attrs.bid
    project.addNote(path, { block, quote: null }, '節に付けたメモ')
  }, [TIME, NTP] as const)
  await app.save()
  await outside(page, CONSENSUS, '1つ目の文．')
  await move(page, '時計はずれる', TIME, CONSENSUS)
  // 保存を1度に済ませず、読み直した直後にも書き換える。
  await page.evaluate(async ([path]) => {
    const d = window.__desk!
    await d.save()
    await d.reload(path)
    const text = (await d.project.backend.readText(path))!
    await d.project.backend.writeText(path, `${text}\n2つ目の文．\n`, text)
    await d.save()
  }, [CONSENSUS])
  await discard(page)
  await settled(app)
  const [time, consensus] = [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
  for (const said of ['1つ目の文．', '2つ目の文．']) expect(consensus).toContain(said)
  expect(consensus.split(NTP)).toHaveLength(2)
  expect(time).not.toContain(NTP)
  const noted = await page.evaluate((path) => {
    const { sidecar, doc } = window.__desk!.project.chapter(path)
    const note = sidecar.notes.find((n) => n.body === '節に付けたメモ')
    return doc.children.find((n) => n.attrs.bid === note?.block)?.textContent ?? ''
  }, CONSENSUS)
  expect(noted).toContain(NTP)
})

test('節を移した元がぶつかり、読み直しても、節は二重にならない', async ({ app, page }) => {
  await outside(page, TIME, 'ほかのアプリで足した文．')
  await move(page, '時計はずれる', TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
  expect(time).toContain('ほかのアプリで足した文．')
  expect(time).not.toContain(NTP)
  expect(consensus.split(NTP)).toHaveLength(2)
})

test('移した節をほかのアプリが直していたら、その文も消さない', async ({ app, page }) => {
  await app.rewrite(TIME, NTP, `${NTP}よその直し．`)
  await move(page, '時計はずれる', TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  expect(await app.read(TIME)).toContain('よその直し．')
  expect(await app.read(CONSENSUS)).toContain(NTP)
})

test('移動を取り消してから読み直しても、節は元の章に1つだけある', async ({ app, page }) => {
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await move(page, '時計はずれる', TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await expect(page.getByRole('alert')).toContainText('別のアプリで変更されました')
  await page.evaluate(() => window.__desk!.undo())
  await discard(page)
  await settled(app)
  expect((await app.read(TIME))!.split(NTP)).toHaveLength(2)
  expect(await app.read(CONSENSUS)).not.toContain(NTP)
})

for (const where of ['参照のある章', 'ラベルのある章'] as const)
  test(`ラベルを替えて、${where}を読み直しても、参照先はなくならない`, async ({ app, page }) => {
    // 合意の章から、時間の章の定理を参照する。
    const label = await page.evaluate((path) => [...window.__desk!.project.labels.values()].find((l) => l.path === path && l.label.startsWith('thm-'))!.label, TIME)
    await app.show(CONSENSUS)
    await app.caretAfter('選んだ値は後から変わらない．')
    await page.evaluate((label) => window.__desk!.cite(label), label)
    await app.save()
    const clashing = where === '参照のある章' ? CONSENSUS : TIME
    await outside(page, clashing, 'ほかのアプリで足した文．')
    await page.evaluate(([path, label]) => {
      const d = window.__desk!
      d.rename(label, 'thm-changed', d.project.order, (state, p) => {
        const tr = state.tr
        if (p === path) state.doc.descendants((n, pos) => void (typeof n.attrs.attrs === 'string' && n.attrs.attrs.includes(`#${label}`) && tr.setNodeAttribute(pos, 'attrs', n.attrs.attrs.replace(`#${label}`, '#thm-changed'))))
        return tr
      })
    }, [TIME, label] as const)
    await page.keyboard.press('Meta+s')
    await discard(page)
    await settled(app)
    const [time, consensus] = [(await app.read(TIME))!, (await app.read(CONSENSUS))!]
    const now = where === '参照のある章' ? 'thm-changed' : label
    expect(time).toContain(`#${now}`)
    expect(consensus).toContain(`@${now}`)
    expect(consensus).not.toContain(`@${now === label ? 'thm-changed' : label}`)
    expect(where === '参照のある章' ? consensus : time).toContain('ほかのアプリで足した文．')
  })
