// 開発ビルドの窓の中で動く、通しの確認。scripts/selftest.sh から使う。
if (!window.__selftest) {
  window.__selftest = true
  ;(async () => {
    const log = []
    const send = (done) => window.__TAURI_INTERNALS__.invoke('selftest_report', { report: log.join('\n'), done })
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const until = async (f, ms = 8000) => {
      for (const end = performance.now() + ms; performance.now() < end; await wait(60)) {
        const v = await f()
        if (v) return v
      }
      return null
    }
    /** 確かめていないものを、OK と出さない。 */
    const SKIP = 'skip'
    const check = async (name, run) => {
      const t = performance.now()
      let why = ''
      try {
        const got = await run()
        if (got === SKIP) return void log.push(`-- ${name}（この組み方では試せないので、飛ばした）`)
        if (got !== true) why = `得た値: ${JSON.stringify(got)}`
      } catch (e) {
        why = String(e)
      }
      log.push(`${why ? 'NG' : 'OK'} ${name} (${Math.round(performance.now() - t)}ms)${why ? ` ${why}` : ''}`)
      await send(false)
    }
    /** 名前で探して押す。 */
    const press = (sel, text) => {
      const x = [...document.querySelectorAll(sel)].find((el) => `${el.getAttribute('aria-label') ?? ''}${el.textContent}`.includes(text))
      x?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      x?.click()
      return !!x
    }
    const d = await until(() => window.__desk, 15_000)
    if (!d) return (log.push('NG 本が開かない'), send(true))
    const p = d.project
    const b = p.backend
    const type = async (text) => {
      const took = []
      for (const ch of text) {
        const t = performance.now()
        document.execCommand('insertText', false, ch)
        took.push(performance.now() - t)
        await wait(20)
      }
      // 窓が隠れていると、待つほうの時計が粗くなる。打鍵そのものにかかった時間だけを見る。
      took.sort((a, b) => a - b)
      log.push(`打鍵 中央 ${took[took.length >> 1].toFixed(1)}ms 最大 ${took.at(-1).toFixed(1)}ms`)
      await wait(150)
    }

    log.push(`場所 ${location.origin} 安全な文脈 ${isSecureContext} クリップボード ${typeof navigator.clipboard?.writeText}`)
    await check('付属のマニュアルを、変えずに読める', () => p.order.every((x) => p.faithful(x)))
    await check('メモと根拠の結び付きが残っている', () => p.order.reduce((n, x) => n + p.chapter(x).sidecar.notes.length + p.chapter(x).sidecar.evidence.length, 0) === 5)
    d.show('chapters/polish.qmd')
    await wait(400)
    d.startWriting()
    await wait(200)
    await check('打った書き方がルビと圏点になる', async () => {
      await type('｜栞《しおり》は司書を《《絶対》》見た。')
      return document.querySelector('.manuscript ruby rt')?.textContent === 'しおり' && document.querySelector('.manuscript .raw-kenten')?.textContent === '絶対'
    })
    await check('ルビの読みが、Mac の辞書から入る', async () => {
      let at = 0
      d.state.doc.descendants((n, pos) => void (n.isText && n.text.includes('司書を') && (at = pos + n.text.indexOf('司書'))))
      d.view.dispatch(d.state.tr.setSelection(d.state.selection.constructor.create(d.state.doc, at, at + 2)))
      await until(() => press('.bubble button', 'その他の操作'))
      await until(() => press('.bubble [role=menuitem]', 'ルビを追加'))
      const got = await until(() => [...document.querySelectorAll('.gloss input')][1]?.value)
      press('.gloss button', '完了')
      return got === 'ししょ' || got
    })
    await check('保存すると、原稿に書かれる', async () => {
      await d.save()
      const text = await b.readText('chapters/polish.qmd')
      return text.includes('[栞]{ruby="しおり"}は[司書]{ruby="ししょ"}を[絶対]{.kenten}見た。') || text.slice(0, 300)
    })
    await check('図を描いて、原稿に入れる', async () => {
      await d.drawFigure()
      await until(() => press('.figure-starts button', 'フローチャート'))
      await wait(300)
      await d.finishFigure('selftest')
      const img = await until(() => [...document.querySelectorAll('.manuscript figure img')].find((x) => x.naturalWidth))
      return !!img && (await b.readText('figures/selftest.svg')).includes('data-fude')
    })
    await check('Word から写した表とふりがなが、表とルビになる', async () => {
      d.show('chapters/finish.qmd')
      await wait(300)
      d.startWriting()
      await wait(150)
      const data = new DataTransfer()
      data.setData('text/html', '<p><ruby>校正<rt>こうせい</rt></ruby>の表</p><table><tr><th>月</th><th>量</th></tr><tr><td>1月</td><td>10</td></tr></table>')
      d.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      await d.save()
      const text = await b.readText('chapters/finish.qmd')
      return (text.includes('[校正]{ruby="こうせい"}の表') && /\| 1月 +\| +10 \|/.test(text)) || text.slice(0, 300)
    })
    await check('数式を含む段落を写して貼ると、数式のまま入る', async () => {
      d.show('chapters/write.qmd')
      await wait(200)
      let at = null
      d.state.doc.descendants((n, pos) => void (at === null && n.type.name === 'paragraph' && n.content.content.some((x) => x.type.name === 'mathInline') && (at = [pos, pos + n.nodeSize])))
      if (!at) return '数式のある段落がない'
      d.editor.commands.setTextSelection({ from: at[0] + 1, to: at[1] - 1 })
      const data = new DataTransfer()
      d.view.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
      const [html, before] = [data.getData('text/html'), d.state.doc]
      if (!html.includes('data-fude=')) return html.slice(0, 200)
      const count = () => { let n = 0; d.state.doc.descendants((x) => void (x.type.name === 'mathInline' && n++)); return n }
      const [was, inside] = [count(), d.state.doc.nodeAt(at[0]).content.content.filter((x) => x.type.name === 'mathInline').length]
      d.editor.commands.setTextSelection(at[1] - 1)
      d.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      const got = count() - was
      d.undo()
      return (got === inside && d.state.doc.eq(before)) || { got, inside }
    })
    await check('節を別の章へ移して、元に戻せる', async () => {
      const [from, to] = ['chapters/why.qmd', 'chapters/keys.qmd']
      const before = [await b.readText(from), await b.readText(to), await b.readText('.fude/logic.json')]
      const bid = p.chapter(from).doc.children.filter((n) => n.type.name === 'heading').at(-1).attrs.bid
      const back = d.moveSection(bid, from, to)
      await d.save()
      const moved = (await b.readText(to)).includes('{#sec-forget}') && !(await b.readText(from)).includes('{#sec-forget}') && (await b.readText(`.fude/${to}.json`)).includes('義務だと感じると')
      const left = back()
      await d.save()
      const after = [await b.readText(from), await b.readText(to), await b.readText('.fude/logic.json')]
      return (moved && left === 0 && after.every((x, k) => x === before[k])) || { moved, left, same: after.map((x, k) => x === before[k]) }
    })
    await check('赤入れの提案を反映できる', async () => {
      // 配布版と同じ組み方では、ソースを直接は読めないので飛ばす。
      if (location.port !== '5178') return SKIP
      const { redline } = await import('/src/review/redline.ts')
      const path = 'chapters/finish.qmd'
      const A = 'author="編集者" date=""'
      const text = `書き出している間も、原稿の[続き]{.deletion ${A}}[次の章]{.insertion ${A}}を書けます。`
      const got = redline(`Option＋⌘Eを押し、[表 7.1](#tbl-formats)から形式を選びます。未決事項や書いていない節が残っているときは、その数が表示されます。${text}`, p.book.map((x) => ({ path: x, doc: p.chapter(x).doc })))
      d.takeRedline(got)
      const before = await b.readText(path)
      const f = p.chapter(path).sidecar.findings.find((x) => x.by === 'word')
      const ok = !!f && d.accept(path, f)
      await d.save()
      const after = await b.readText(path)
      return (ok && !before.includes('原稿の次の章を') && after === before.replace('原稿の続きを', '原稿の次の章を')) || { ok, f }
    })
    await check('でたらめな操作を重ねても、原稿とメモが壊れない', async () => {
      if (location.port !== '5178') return SKIP
      const { chaos } = await import('/e2e/chaos-run.ts')
      const kept = await Promise.all(p.order.map(async (path) => [path, await b.readText(path)]))
      for (const seed of [1, 2, 3, 4]) {
        const wrong = await chaos(seed, 250)
        if (wrong) return `種 ${seed}: ${wrong.slice(0, 900)}`
      }
      // 「^」だけの見出しのように、TeX が組めない本になることがある。書き出しの試験のために、元の本へ戻す。
      for (const [path, text] of kept) {
        await b.writeText(path, text, await b.readText(path))
        await d.reload(path)
      }
      return true
    })
    await check('書き出しに失敗したら、原因の段落が分かる', async () => {
      if (location.port !== '5178') return SKIP
      const path = 'chapters/why.qmd'
      const before = await b.readText(path)
      await b.writeText(path, before.replace('\n## ', '\n値は$\\foobar{x}$である。\n\n## '), before)
      await d.reload(path)
      const why = await b.exporter.run('', 'pdf', null, () => {}).then(() => '書き出せてしまった', (e) => String(e?.message ?? e))
      const { explain } = await import('/src/exportError.ts')
      const { said, place } = explain(p, why)
      const found = place && p.block({ file: place.path, block: place.block })?.textContent
      await b.writeText(path, before, await b.readText(path))
      await d.reload(path)
      return (said?.includes('\\foobar') && place?.path === path && found === '値はである。') || { said, found, why: why.slice(0, 500) }
    })
    await check('履歴を始めて、コミットできる', async () => {
      await b.git.init()
      await b.git.identify('selftest', 'selftest@example.com')
      await d.save()
      await b.git.commit('最初', ['chapters/polish.qmd', '_quarto.yml'])
      return (await b.git.log(5, 0)).some((c) => c.message.startsWith('最初'))
    })
    for (const [format, ending] of [['pdf', '.pdf'], ['epub', '.epub'], ['docx', '.docx'], ['html', 'index.html']])
      await check(`${format} に書き出せる`, async () => {
        const made = await b.exporter.run('', format, null, () => {})
        return made.endsWith(ending) || made
      })
    send(true)
  })()
}
