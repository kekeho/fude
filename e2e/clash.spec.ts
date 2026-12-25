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

/** 2つの章の、いまのファイル。 */
const both = async (app: App) => [(await app.read(TIME))!, (await app.read(CONSENSUS))!] as const
const TITLE = '時計はずれる'

test('移してから分けた段落も、読み直して失わない', async ({ app, page }) => {
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await expect(page.getByRole('alert')).toContainText('別のアプリで変更されました')
  await app.show(CONSENSUS)
  await app.caretAfter(NTP)
  await page.keyboard.press('Enter')
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(consensus.split(NTP)).toHaveLength(2)
  // 分けた後ろの段落
  expect((time + consensus).split('見積もりは遅延の差の半分だけ狂う．')).toHaveLength(2)
})

test('保存の途中に移した節も、読み直して失わない', async ({ app, page }) => {
  await app.show(CONSENSUS)
  await app.caretAfter('選んだ値は後から変わらない．')
  await page.keyboard.type('書きかけ．')
  await page.evaluate(([time, consensus, title]) => {
    const d = window.__desk!
    const { backend } = d.project
    const write = backend.writeText.bind(backend)
    const bid = d.project.chapter(time).doc.children.find((n) => n.type.name === 'heading' && n.textContent.includes(title))!.attrs.bid
    let done = false
    backend.writeText = async (path, text, was) => {
      if (path === consensus && !done) ((done = true), d.moveSection(bid, time, consensus))
      return write(path, text, was)
    }
    return d.project.save(consensus)
  }, [TIME, CONSENSUS, TITLE] as const)
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect((time + consensus).split(NTP)).toHaveLength(2)
  expect(consensus).toContain('書きかけ．')
})

for (const [name, back] of [['取り消して、もう一度移しても', 'undo'], ['別の章を経て戻しても', 'round']] as const)
  test(`${name}、読み直して節は二重にならない`, async ({ app, page }) => {
    const clashing = back === 'undo' ? CONSENSUS : TIME
    await outside(page, clashing, 'ほかのアプリで足した文．')
    await move(page, TITLE, TIME, CONSENSUS)
    if (back === 'undo') {
      await page.evaluate(() => window.__desk!.undo())
      await move(page, TITLE, TIME, CONSENSUS)
    } else await move(page, TITLE, CONSENSUS, TIME)
    await page.keyboard.press('Meta+s')
    await discard(page)
    await settled(app)
    const [time, consensus] = await both(app)
    expect((time + consensus).split(NTP)).toHaveLength(2)
    expect(clashing === TIME ? time : consensus).toContain(NTP)
  })

test('節を直してから移し、元の章を読み直しても、二重にならない', async ({ app, page }) => {
  await outside(page, TIME, 'ほかのアプリで足した文．')
  await app.caretAfter(NTP)
  await page.keyboard.type('こちらの直し．')
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(time).not.toContain(NTP)
  expect(consensus).toContain(`${NTP}こちらの直し．`)
})

test('3つ目の章まで移した節は、書き終わるまで、元の章に残っている', async ({ app, page }) => {
  const third = await page.evaluate(([a, b]) => window.__desk!.project.order.find((p) => p !== a && p !== b)!, [TIME, CONSENSUS])
  await outside(page, third, 'ほかのアプリで足した文．')
  await move(page, TITLE, TIME, CONSENSUS)
  await move(page, TITLE, CONSENSUS, third)
  await page.keyboard.press('Meta+s')
  await expect(page.getByRole('alert')).toContainText('別のアプリで変更されました')
  expect(await app.read(TIME)).toContain(NTP)
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(time + consensus).not.toContain(NTP)
  expect((await app.read(third))!.split(NTP)).toHaveLength(2)
})

test('続けてラベルを替えても、参照は最後のラベルに合う。前に替えた名前を使い直しても、巻き込まない', async ({ app, page }) => {
  const label = await page.evaluate((path) => [...window.__desk!.project.labels.values()].find((l) => l.path === path && l.label.startsWith('thm-'))!.label, TIME)
  await app.show(CONSENSUS)
  await app.caretAfter('選んだ値は後から変わらない．')
  await page.evaluate((label) => window.__desk!.cite(label), label)
  await app.save()
  const rename = (from: string, to: string) =>
    page.evaluate(([path, from, to]) => {
      const d = window.__desk!
      d.rename(from, to, d.project.order, (state, p) => {
        const { tr } = state
        if (p === path) state.doc.descendants((n, pos) => void (typeof n.attrs.attrs === 'string' && n.attrs.attrs.includes(`#${from}`) && tr.setNodeAttribute(pos, 'attrs', n.attrs.attrs.replace(`#${from}`, `#${to}`))))
        return tr
      })
    }, [TIME, from, to] as const)
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await rename(label, 'thm-second')
  await rename('thm-second', 'thm-third')
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  expect(await app.read(CONSENSUS)).toContain('@thm-third')
  // 書き終えた変更は、あとの読み直しに影響しない。
  await rename('thm-third', 'thm-fourth')
  await settled(app)
  await outside(page, CONSENSUS, '[@thm-third]')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => page.evaluate((p) => window.__desk!.project.chapter(p).disk.includes('[@thm-third]'), CONSENSUS)).toBe(true)
  await settled(app)
  expect(await app.read(CONSENSUS)).toContain('[@thm-third]')
})

test('新しい章に分けた直後にぶつかっても、題は2つにならない', async ({ app, page }) => {
  const made = 'chapters/apart.qmd'
  await page.evaluate(async ([from, after, title]) => {
    const d = window.__desk!
    const bid = d.project.chapter(from).doc.children.find((n) => n.type.name === 'heading' && n.textContent.includes(title))!.attrs.bid
    await d.project.addChapter('chapters/apart.qmd', after, '# …\n')
    d.moveSection(bid, from, 'chapters/apart.qmd', { rest: true, top: true })
  }, [TIME, TIME, TITLE] as const)
  await outside(page, made, 'ほかのアプリで足した文．')
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const text = (await app.read(made))!
  expect(text.match(/^# .*$/gm)).toEqual([expect.stringContaining(TITLE)])
  expect(text).toContain('ほかのアプリで足した文．')
  expect(text.split(NTP)).toHaveLength(2)
  expect(await app.read(TIME)).not.toContain(NTP)
})

test('移したあとで消したメモは、元の章を読み直しても戻らない', async ({ app, page }) => {
  await page.evaluate(([path, words]) => {
    const { project } = window.__desk!
    project.addNote(path, { block: project.chapter(path).doc.children.find((n) => n.textContent.includes(words))!.attrs.bid, quote: null }, '消すメモ')
  }, [TIME, NTP] as const)
  await app.save()
  await outside(page, TIME, 'ほかのアプリで足した文．')
  await page.evaluate(async (path) => {
    // 別の端末が、メモのファイルも書き換えた。
    const { backend } = window.__desk!.project
    const file = `.fude/${path}.json`
    const text = (await backend.readText(file))!
    await backend.writeText(file, `${text}\n`, text)
  }, TIME)
  await move(page, TITLE, TIME, CONSENSUS)
  await page.evaluate((path) => {
    const d = window.__desk!
    const { sidecar } = d.project.chapter(path)
    sidecar.notes = sidecar.notes.filter((n) => n.body !== '消すメモ')
  }, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  expect(await page.evaluate(() => [...window.__desk!.project.chapters.values()].flatMap((c) => c.sidecar.notes.map((n) => n.body)))).not.toContain('消すメモ')
})

/** 節に付けるメモ。 */
const noteOn = (page: Page, path: string, words: string, body: string) =>
  page.evaluate(([path, words, body]) => {
    const { project } = window.__desk!
    project.addNote(path, { block: project.chapter(path).doc.children.find((n) => n.textContent.includes(words))!.attrs.bid, quote: null }, body)
  }, [path, words, body] as const)

test('ほかの端末が、移した節に書き足したメモは、移った先に渡る', async ({ app, page }) => {
  await noteOn(page, TIME, NTP, '前からのメモ')
  await app.save()
  await outside(page, TIME, 'ほかのアプリで足した文．')
  await page.evaluate(async (path) => {
    const { backend } = window.__desk!.project
    const file = `.fude/${path}.json`
    const text = (await backend.readText(file))!
    const data = JSON.parse(text)
    data.notes.push({ ...data.notes[0], id: 'from-other-device', body: '別の端末のメモ' })
    await backend.writeText(file, JSON.stringify(data, null, 2), text)
  }, TIME)
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const notes = (path: string) => page.evaluate(async (path) => JSON.parse((await window.__desk!.project.backend.readText(`.fude/${path}.json`)) ?? '{}').notes?.map((n: { body: string }) => n.body) ?? [], path)
  expect((await notes(CONSENSUS)).sort()).toEqual(expect.arrayContaining(['別の端末のメモ', '前からのメモ'].sort()))
  expect(await notes(TIME)).not.toContain('別の端末のメモ')
})

test('空の段落が残っていても、元の章に節が残らない', async ({ app, page }) => {
  await app.caretAfter(NTP)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await app.save()
  await outside(page, TIME, 'ほかのアプリで足した文．')
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(time).not.toContain(NTP)
  expect(consensus.split(NTP)).toHaveLength(2)
})

test('ぶつかっていなければ、3つの章にまたがる移動も1度の保存で書き終わる', async ({ app, page }) => {
  const third = await page.evaluate(([a, b]) => window.__desk!.project.order.find((p) => p !== a && p !== b)!, [TIME, CONSENSUS])
  await move(page, TITLE, TIME, CONSENSUS)
  await move(page, TITLE, CONSENSUS, third)
  expect(await page.evaluate(async () => [await window.__desk!.save(), window.__desk!.project.dirty])).toEqual([true, false])
  expect(await app.read(TIME)).not.toContain(NTP)
  expect((await app.read(third))!.split(NTP)).toHaveLength(2)
})

test('移した先のファイルに、もう同じ節があれば、足さない', async ({ app, page }) => {
  const section = await page.evaluate(([path, title]) => {
    const text = window.__desk!.project.chapter(path).disk
    const from = text.search(new RegExp(`^## .*${title}`, 'm'))
    const to = text.indexOf('\n## ', from + 3)
    return text.slice(from, to < 0 ? undefined : to).trim()
  }, [TIME, TITLE] as const)
  await move(page, TITLE, TIME, CONSENSUS)
  await outside(page, CONSENSUS, section)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(consensus.split(NTP)).toHaveLength(2)
  expect(time).not.toContain(NTP)
})

test('移した節の頭を前の段落につなげても、読み直して文を失わない', async ({ app, page }) => {
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await expect(page.getByRole('alert')).toContainText('別のアプリで変更されました')
  await app.show(CONSENSUS)
  // 見出しを消し、最初の段落を、前からある段落につなげる。
  await page.evaluate((title) => {
    const d = window.__desk!
    const { doc } = d.state
    const i = doc.children.findIndex((n) => n.type.name === 'heading' && n.textContent.includes(title))
    let pos = 0
    for (let k = 0; k < i; k++) pos += doc.child(k).nodeSize
    d.view.dispatch(d.state.tr.delete(pos - 1, pos + doc.child(i).nodeSize + 1))
  }, TITLE)
  await discard(page)
  await settled(app)
  const [time, consensus] = await both(app)
  expect(time).not.toContain('水晶発振器の周波数は')
  expect(consensus.split('水晶発振器の周波数は')).toHaveLength(2)
  expect(consensus.split(NTP)).toHaveLength(2)
})

test('段落を消してから移し、残りをほかのアプリが直していたら、節をまるごと残して知らせる', async ({ app, page }) => {
  await app.rewrite(TIME, NTP, `${NTP}よその直し．`)
  await page.evaluate(() => {
    const d = window.__desk!
    let at = 0
    d.state.doc.forEach((n, pos) => void (n.type.name === 'paragraph' && n.textContent.includes('水晶発振器の周波数は') && (at = pos)))
    d.view.dispatch(d.state.tr.delete(at, at + d.state.doc.nodeAt(at)!.nodeSize))
  })
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await expect(page.locator('.toast').filter({ hasText: '元の章にも残っていないか' })).toBeVisible()
  await settled(app)
  const [time] = await both(app)
  for (const said of [TITLE, '水晶発振器の周波数は', 'よその直し．']) expect(time).toContain(said)
})

test('2つのラベルを入れ替えても、参照は元の段落を指す', async ({ app, page }) => {
  // 定理を2つ、合意の章から参照する。
  await page.evaluate((path) => {
    const d = window.__desk!
    const box = (label: string, said: string) => d.state.schema.nodeFromJSON({ type: 'div', attrs: { attrs: `{#${label}}` }, content: [{ type: 'paragraph', content: [{ type: 'text', text: said }] }] })
    d.show(path)
    d.view.dispatch(d.state.tr.insert(d.state.doc.content.size, [box('thm-one', '一つ目の定理．'), box('thm-two', '二つ目の定理．')]))
  }, TIME)
  await app.show(CONSENSUS)
  await app.caretAfter('選んだ値は後から変わらない．')
  await page.evaluate(() => (window.__desk!.cite('thm-one'), window.__desk!.view.dispatch(window.__desk!.state.tr.insertText('と')), window.__desk!.cite('thm-two')))
  await app.save()
  expect(await app.read(CONSENSUS)).toContain('[@thm-one]と[@thm-two]')
  await outside(page, CONSENSUS, 'ほかのアプリで足した文．')
  await page.evaluate((path) => {
    const d = window.__desk!
    for (const [from, to] of [['thm-one', 'thm-tmp'], ['thm-two', 'thm-one'], ['thm-tmp', 'thm-two']])
      d.rename(from, to, d.project.order, (state, p) => {
        const { tr } = state
        if (p === path) state.doc.descendants((n, pos) => void (n.attrs.attrs === `{#${from}}` && tr.setNodeAttribute(pos, 'attrs', `{#${to}}`)))
        return tr
      })
  }, TIME)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await settled(app)
  // 一つ目の定理は、いまは thm-two。
  expect(await app.read(TIME)).toMatch(/\{#thm-two\}\s+一つ目の定理．/)
  expect(await app.read(CONSENSUS)).toContain('[@thm-two]と[@thm-one]')
})

test('読み直して節をやり取りしても、触っていない段落は1バイトも変わらない', async ({ app, page }) => {
  // fude の書き方とは違う、記号、空行、改行、字下げ。
  const ODD = '\n\n\n*   項目の一\n*   項目の二\n\n__強い__ と *弱い* と [@a;  @b]\n次の行  \n\n\n\n| a|b |\n|:-|--|\n|1|2|\n\n***\n'
  for (const path of [TIME, CONSENSUS]) {
    await outside(page, path, `変わった書き方の章．${ODD}`)
    await page.evaluate((path) => window.__desk!.reload(path), path)
  }
  await settled(app)
  const [time, consensus] = await both(app)
  const section = time.slice(time.indexOf(`\n## ${TITLE}`) + 1)
  const own = section.slice(0, section.indexOf('\n## ', 3) + 1)
  expect(own).toContain(NTP)
  // 比べるために、ぶつからずに移して、戻しておく。
  const back = await page.evaluateHandle(([title, from, to]) => {
    const d = window.__desk!
    return d.moveSection(d.project.chapter(from).doc.children.find((n) => n.type.name === 'heading' && n.textContent.includes(title))!.attrs.bid, from, to)!
  }, [TITLE, TIME, CONSENSUS] as const)
  await settled(app)
  const plain = (await app.read(CONSENSUS))!.replace(/^[\s\S]*(?=## 時計はずれる)/, '')
  await back.evaluate((undo) => void undo())
  await settled(app)
  expect(await both(app)).toEqual([time, consensus])
  await outside(page, CONSENSUS, '合意への文．')
  await outside(page, TIME, '時間への文．')
  await move(page, TITLE, TIME, CONSENSUS)
  await page.keyboard.press('Meta+s')
  await discard(page)
  await page.keyboard.press('Meta+s')
  if (await page.getByRole('button', { name: '編集を破棄して再読み込み' }).isVisible()) await discard(page)
  await settled(app)
  const [after, other] = await both(app)
  expect(after).toBe(`${time.replace(own, '').trimEnd()}\n\n時間への文．\n`)
  expect(other.startsWith(`${consensus.trimEnd()}\n\n合意への文．\n`)).toBe(true)
  // 移した節は、ぶつからずに移したときと同じになる。
  expect(other.slice(other.indexOf(`## ${TITLE}`))).toBe(plain)
})
