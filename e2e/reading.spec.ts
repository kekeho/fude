import { expect, test, TIME, CONSENSUS } from './app'

test('カーソルの段落から文ごとに読み、読んでいる文が光る', async ({ app, page }) => {
  await app.caretAfter('NTPは時計を')
  await app.bar('読み上げ').click()
  const player = page.getByRole('group', { name: '読み上げ' })
  await expect(player.locator('.now')).toHaveText('NTPは時計を合わせるための手順である．')
  const lit = () => page.evaluate(() => [...(CSS.highlights.get('reading') ?? [])].map((r) => (r as Range).toString()).join(''))
  expect(await lit()).toBe('NTPは時計を合わせるための手順である．')
  await page.evaluate(() => window.__next())
  await expect.poll(lit).toBe('往復の遅延が対称だと仮定して，ずれを見積もる．')
  await player.getByRole('button', { name: '前の文' }).click()
  await player.getByRole('button', { name: '一時停止' }).click()
  await player.getByRole('button', { name: '再開' }).click()
  await player.getByRole('combobox', { name: '速度' }).selectOption('1.5')
  await player.getByRole('button', { name: '停止', exact: true }).click()
  await expect(player).toBeHidden()
  expect(await lit()).toBe('')
})

test('選んだ文だけを読む', async ({ app, page }) => {
  await app.select('往復の遅延が対称だと仮定')
  await app.more('選択範囲を読み上げ')
  await expect.poll(() => page.evaluate(() => window.__said)).toEqual(['往復の遅延が対称だと仮定'])
  await page.evaluate(() => window.__next())
  await expect(page.getByRole('group', { name: '読み上げ' })).toBeHidden()
})

test('AI の指摘は、反映を押したものだけが原稿に入る', async ({ app, page }) => {
  const before = (await app.read(TIME))!
  await page.evaluate(() => {
    window.__prompts = []
    window.__desk!.project.backend.askAi = async ({ prompt }) => {
      window.__prompts.push(prompt)
      const n = (text: string) => Number(new RegExp(`^\\[(\\d+)\\][^\\n]*${text}`, 'm').exec(prompt)![1])
      return {
        findings: [
          { block: n('NTPは'), quote: 'ずれを見積もる', category: '文章', message: '何のずれかが曖昧', suggestion: '2台の時計の差$d$を見積もる' },
          { block: n('水晶発振器'), quote: '少しずつ', category: '内容', message: '量を書くとよい', suggestion: null },
          { block: n('うるう秒'), quote: 'うるう秒', category: '用語', message: '初出で説明がない', suggestion: '閏秒' },
        ],
      }
    }
  })
  await app.bar('校正').click()
  const pane = app.pane('校正')
  await pane.getByRole('checkbox', { name: '表記' }).uncheck()
  await pane.getByRole('button', { name: 'AI で校正' }).click()
  await expect(pane.locator('.finding')).toHaveCount(3)
  await app.within('校正')
  const [prompt] = await page.evaluate(() => window.__prompts)
  expect(prompt).not.toContain('誤字、脱字')
  expect(prompt).not.toContain('合意とは，複数の')
  await expect(app.manuscript.locator('.pin-finding')).toHaveCount(3)
  await app.save()
  expect(await app.read(TIME)).toBe(before)

  await pane.locator('.finding', { hasText: '何のずれ' }).getByRole('button', { name: '反映' }).click()
  await pane.locator('.finding', { hasText: '初出' }).getByRole('button', { name: '無視' }).click()
  await expect(pane.locator('.finding')).toHaveCount(1)
  await app.save()
  expect(await app.read(TIME)).toBe(before.replace('ずれを見積もる', '2台の時計の差$d$を見積もる'))

  // 1回の取り消しで、本文と指摘の両方が戻る。やり直すと、両方とも元の通りになる。
  await app.manuscript.focus()
  await page.keyboard.press('Meta+z')
  await expect(pane.locator('.finding')).toHaveCount(2)
  await app.save()
  expect(await app.read(TIME)).toBe(before)
  await page.keyboard.press('Meta+Shift+z')
  await expect(pane.locator('.finding')).toHaveCount(1)
  await page.keyboard.press('Meta+z')
  // 原稿の波線を押すと、その指摘が選ばれる
  await app.manuscript.locator('.pin-finding', { hasText: 'ずれを見積もる' }).click()
  await expect(pane.locator('.finding.is-on')).toContainText('何のずれかが曖昧')
})

test('範囲を選べる。全体、章、節、選んだ所', async ({ app, page }) => {
  await page.evaluate(() => {
    window.__prompts = []
    window.__desk!.project.backend.askAi = async ({ prompt }) => (window.__prompts.push(prompt), { findings: [] })
  })
  await app.caretAfter('NTPは時計を')
  await app.bar('校正').click()
  const pane = app.pane('校正')
  const ask = async (range: string) => {
    await pane.getByRole('radio', { name: range }).check()
    if (range === '章を選択') await pane.getByRole('checkbox', { name: '合意' }).check()
    await pane.getByRole('button', { name: 'AI で校正' }).click()
    await expect(pane.getByRole('alert')).toHaveText('指摘はありませんでした。')
    return page.evaluate(() => window.__prompts.at(-1)!)
  }
  const all = await ask('本全体')
  for (const t of ['この本は，', '水晶発振器', '合意とは']) expect(all).toContain(t)
  const some = await ask('章を選択')
  expect(some).toContain('合意とは')
  expect(some).not.toContain('この本は，')
  const section = await ask('この節')
  expect(section).toContain('水晶発振器')
  expect(section).not.toContain('時刻を使わずに')
  await app.select('往復の遅延')
  await app.more('選択範囲を校正')
  const only = await ask('選択範囲')
  expect(only).toContain('NTPは')
  expect(only).not.toContain('水晶発振器')
})

test('校正が失敗したら理由が出て、表記の指摘も反映できる', async ({ app, page }) => {
  await app.bar('校正').click()
  const pane = app.pane('校正')
  await pane.getByRole('button', { name: 'AI で校正' }).click()
  await expect(pane.getByRole('alert')).toHaveText('この機能はアプリ版で利用できます')
  await pane.getByRole('button', { name: 'textlint を実行' }).click()
  await expect(pane.getByRole('alert')).toContainText('textlint の設定')
  await page.evaluate(() => {
    window.__desk!.project.backend.textlint = async (_path, text) => {
      const at = text.indexOf('一緒') >= 0 ? text.indexOf('一緒') : text.indexOf('最大で')
      return JSON.stringify([{ messages: [{ ruleId: 'prh', message: '最大で => 高々', line: text.slice(0, at).split('\n').length, column: at - text.lastIndexOf('\n', at), fix: { range: [at, at + 3], text: '高々' } }] }])
    }
  })
  await pane.getByRole('button', { name: 'textlint を実行' }).click()
  await pane.locator('.finding').getByRole('button', { name: '反映' }).click()
  await app.save()
  expect(await app.read(TIME)).toContain('$\\tau$秒後の差は高々$2\\rho\\tau$になる．')
})

test('ほかの章への指摘も、開いて反映できる', async ({ app, page }) => {
  await page.evaluate(() => {
    window.__desk!.project.backend.askAi = async ({ prompt }) => ({
      findings: [{ block: Number(/^\[(\d+)\] 合意とは/m.exec(prompt)![1]), quote: '1つの値', category: '表記', message: '数字の書き方', suggestion: '一つの値' }],
    })
  })
  await app.bar('校正').click()
  const pane = app.pane('校正')
  await pane.getByRole('radio', { name: '本全体' }).check()
  await pane.getByRole('button', { name: 'AI で校正' }).click()
  await pane.getByRole('button', { name: '反映' }).click()
  await expect(app.manuscript).toContainText('合意とは，複数のプロセスが一つの値を')
  await app.save()
  expect(await app.read(CONSENSUS)).toContain('一つの値を選ぶ')
})

test('指摘を片付けると、次の指摘のボタンへ移り、Return だけで進められる', async ({ app, page }) => {
  await page.evaluate(() => {
    const d = window.__desk!
    const found = d.state.doc.children.filter((n) => n.type.name === 'paragraph' && n.textContent.length > 20).slice(0, 4)
    d.addFindings(found.map((n, i) => ({ path: d.path, finding: { id: `f${i}`, by: 'word' as const, block: n.attrs.bid, quote: { exact: n.textContent.slice(2, 4), prefix: n.textContent.slice(0, 2), suffix: n.textContent.slice(4, 9) }, category: '編集者', message: '', suggestion: i === 2 ? null : `直${i}` } })), () => false)
  })
  await page.keyboard.press('Meta+3')
  const cards = app.pane('校正').locator('[data-finding]')
  await expect(cards).toHaveCount(4)
  const focused = () => page.evaluate(() => `${document.activeElement?.closest('[data-finding]')?.getAttribute('data-finding')}:${document.activeElement?.getAttribute('data-act')}`)
  await cards.first().getByRole('button', { name: '反映' }).click()
  await expect.poll(focused).toBe('f1:apply')
  await page.keyboard.press('Enter')
  // 直し方のない指摘では、残りのボタンに移る
  await expect.poll(focused).toBe('f2:dismiss')
  await page.keyboard.press('Enter')
  await expect.poll(focused).toBe('f3:dismiss')
  await expect(cards).toHaveCount(1)
  await expect(app.manuscript.locator('.pin-finding.is-active, .pin-finding')).toBeInViewport()
  await app.save()
  const saved = (await app.read(TIME))!
  expect(saved).toContain('直0')
  expect(saved).toContain('直1')
  expect(saved).not.toContain('直3')
})

test('本に出ないコメントは、薄く添えるだけにし、アウトラインには出さない', async ({ app, page }) => {
  await app.rewrite(TIME, 'NTPは時計を合わせるための手順である．', '<!-- src:cb338aed75c1 -->\nNTPは時計を合わせるための手順である．')
  await page.evaluate((p) => window.__desk!.reload(p), TIME)
  const comment = app.manuscript.locator('.raw-block .comment')
  await expect(comment).toHaveText('src:cb338aed75c1')
  await expect(app.manuscript.locator('pre.raw', { hasText: 'src:' })).toHaveCount(0)
  await expect(app.tree).not.toContainText('src:cb338aed75c1')
  await expect(app.tree).toContainText('NTPは時計を合わせる')
  // 触らなければ、そのまま残る。押せば、ソースを直せる
  await app.caretAfter('この章では，時刻のかわりに因果で順序を考える．')
  await page.keyboard.type('追記．')
  await app.save()
  expect(await app.read(TIME)).toContain('\n<!-- src:cb338aed75c1 -->\nNTPは')
  await comment.click()
  await expect(page.locator('.field textarea')).toHaveValue('<!-- src:cb338aed75c1 -->')
})
