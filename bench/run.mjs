// 速さを測る。  node bench/run.mjs [--profile 名前]   先に `npm run build` をしておく（配布版と同じ組み方で測る）。
// Mac のアプリと同じ WebKit で測るとき: BROWSER=webkit（CPU の内訳は出ない）。
// CPU の時間は、1文字あたりにブラウザの主な処理が使った時間（描画の準備まで）。
import { readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { chromium, webkit } from '@playwright/test'
import { makeBook } from './book.mjs'
// 一部だけを測るとき: --only 対訳,縦書き
const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname, args = process.argv.slice(2), prof = args.includes('--profile') ? args[args.indexOf('--profile') + 1] : null
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null, want = (n) => !only || only.includes(n)
const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', woff2: 'font/woff2' }
const server = http.createServer((q, r) => { const f = DIST + (q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0]).slice(1)); try { const b = readFileSync(f); r.writeHead(200, { 'content-type': T[f.split('.').pop()] ?? 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404); r.end() } }).listen(0)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch(), url = `http://localhost:${server.address().port}/`, rows = {}
async function open(book) {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' })).newPage()
  page.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 300)))
  await page.addInitScript((b) => { localStorage.setItem('fude.drafts-kept:（サンプル）', 'true'); window.__fudeBook = b }, book)
  const cdp = process.env.BROWSER === 'webkit' ? null : await page.context().newCDPSession(page); await cdp?.send('Performance.enable')
  const cpu = async () => cdp && Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value * 1000]))
  await page.goto(url); await page.waitForFunction(() => window.__desk && document.querySelector('.manuscript'), null, { timeout: 120_000, polling: 20 })
  return { page, cdp, cpu, ready: await page.evaluate(() => performance.now()) }
}
const profile = async (cdp, name, f) => { if (prof !== name) return f(); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); const x = await f(); const { profile } = await cdp.send('Profiler.stop'); report(profile); return x }
function report(p) {
  const by = new Map(p.nodes.map((n) => [n.id, n])), self = new Map(), total = new Map(), parent = new Map(); p.nodes.forEach((n) => n.children?.forEach((c) => parent.set(c, n.id)))
  const name = (n) => `${n.callFrame.functionName || '(無名)'} ${n.callFrame.url.split('/').pop().replace(/-[\w-]{8}\.js.*/, '')}:${n.callFrame.lineNumber + 1}`
  p.samples.forEach((id, i) => { const dt = p.timeDeltas[i] / 1000; self.set(name(by.get(id)), (self.get(name(by.get(id))) ?? 0) + dt); const seen = new Set(); for (let x = id; x; x = parent.get(x)) { const k = name(by.get(x)); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) ?? 0) + dt) } } })
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${v.toFixed(0).padStart(7)}ms  ${k}`).join('\n')
  console.log('── 自分の時間 ──\n' + top(self, 28) + '\n── 合計の時間 ──\n' + top(total, 60))
}
const type = async (page, cpu, cdp, name) => {
  await page.evaluate(() => { const d = window.__desk; let at = 0; const size = d.state.doc.content.size; d.state.doc.forEach((n, pos) => { if (!at && pos > size / 2 && n.type.name === 'paragraph') at = pos + 20 }); d.view.focus(); d.view.dispatch(d.state.tr.setSelection(d.state.selection.constructor.near(d.state.doc.resolve(at))).scrollIntoView()) })
  await page.waitForTimeout(2500)
  // 1文字ごとに、その場の処理と、あとに続く処理が終わるまでの時間。どのブラウザでも測れる。
  const wall = await page.evaluate(async () => {
    const soon = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) }), a = []
    for (let i = 0; i < 30; i++) { const t = performance.now(); document.execCommand('insertText', false, 'あ'); await null; document.body.getBoundingClientRect(); for (let k = 0; k < 4; k++) await soon(); document.body.getBoundingClientRect(); a.push(performance.now() - t); await new Promise((r) => setTimeout(r, 60)) }
    a.sort((x, y) => x - y); return `${a[15].toFixed(1)}  (遅いほう ${a[27].toFixed(1)})`
  })
  rows[`打鍵の待ち ${name}`] = wall
  if (!cdp) return
  const a = await cpu(), n = 40
  await profile(cdp, name, async () => { for (let i = 0; i < n; i++) { await page.keyboard.insertText('あ'); await page.waitForTimeout(40) } })
  const b = await cpu(), per = (key) => ((b[key] - a[key]) / n).toFixed(1)
  rows[`打鍵 ${name}`] = `${per('TaskDuration')}  (JS ${per('ScriptDuration')}, スタイル ${per('RecalcStyleDuration')}, 配置 ${per('LayoutDuration')})`
  // 打ち終えたあとの、自動保存など。
  const c = await cpu(); await page.waitForTimeout(3000); rows[`  そのあと3秒 ${name}`] = ((await cpu()).TaskDuration - c.TaskDuration).toFixed(0)
}
if (want('起動')) {
const small = await open({ name: '小さな本', files: { '_quarto.yml': 'project:\n  type: book\nbook:\n  title: 小\n  chapters: [index.qmd]\n', 'index.qmd': '# 小\n\n本文。\n' } }); rows['起動（小さな本）'] = Math.round(small.ready); await small.page.context().close()
const book = makeBook()
{ const a = []; for (let i = 0; i < 3; i++) { const k = await open(book); a.push(k.ready); await k.page.context().close() } rows['起動（60万字）'] = Math.round(a.sort((x, y) => x - y)[1]) }
}
const book = makeBook()
if (prof === 'open') { const page = await (await browser.newContext({ locale: 'ja-JP' })).newPage(); await page.addInitScript((b) => { window.__fudeBook = b }, book); const cdp = await page.context().newCDPSession(page); await profile(cdp, 'open', async () => { await page.goto(url); await page.waitForFunction(() => window.__desk) }) }
// すべての操作。言語版のある本で測る。
if (want('操作')) { const k = await open(makeBook({ edition: true })); await k.page.waitForTimeout(800); const x = await profile(k.cdp, '操作', () => k.page.evaluate(readFileSync(new URL('./ops.js', import.meta.url), 'utf8'))); for (const [n, ms] of Object.entries(x)) rows[`${ms > 100 ? '✗' : ms > 50 ? '△' : '○'} ${n}`] = ms; await k.page.context().close() }
const PANES = [['資料', 'Meta+1'], ['論理関係', 'Meta+2'], ['校正', 'Meta+3'], ['履歴', 'Meta+4'], ['別の章', 'Meta+5'], ['縦書き', 'Meta+Alt+5'], ['設計表', 'Meta+Alt+p']]
if (!only || only.some((n) => !['起動', '対訳', '操作'].includes(n))) {
const k = await open(book); await k.page.waitForTimeout(800)
if (want('page')) Object.assign(rows, await profile(k.cdp, 'page', () => k.page.evaluate(readFileSync(new URL('./page.js', import.meta.url), 'utf8'))))
else await k.page.evaluate(() => window.__desk.show('chapters/c5.qmd'))
// 本物のキー入力。パネルごとに、1文字あたりの CPU の時間を測る。
if (want('原稿だけ')) await type(k.page, k.cpu, k.cdp, '原稿だけ')
for (const [name, key] of PANES) if (want(name)) { await k.page.keyboard.press(key); await k.page.waitForTimeout(700); await type(k.page, k.cpu, k.cdp, name); await k.page.keyboard.press(key); await k.page.waitForTimeout(200) }
if (want('検索')) { await k.page.keyboard.press('Meta+Shift+f'); await k.page.waitForTimeout(400); const a = await k.cpu(); await k.page.keyboard.type('時刻'); await k.page.waitForTimeout(1500); if (a) rows['本全体を検索（CPU）'] = ((await k.cpu()).TaskDuration - a.TaskDuration).toFixed(0); await k.page.keyboard.press('Escape') }
if (want('休み')) { const a = await k.cpu(); await k.page.waitForTimeout(12_000); if (a) rows['何もしない12秒（CPU）'] = ((await k.cpu()).TaskDuration - a.TaskDuration).toFixed(0) }
rows['メモリ（JS、MB）'] = await k.page.evaluate(() => Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576)); await k.page.context().close()
}
if (want('対訳')) { const k = await open(makeBook({ edition: true })); await k.page.evaluate(() => window.__desk.show('chapters/c5.qmd')); const t = Date.now(); await profile(k.cdp, '対訳を開く', async () => { await k.page.keyboard.press('Meta+Alt+t'); await k.page.waitForSelector('.twin-pane .manuscript') }); rows['対訳を開く'] = Date.now() - t; await k.page.waitForTimeout(1500); await type(k.page, k.cpu, k.cdp, '対訳') }
console.log(Object.entries(rows).map(([a, b]) => `${a}\t${b}`).join('\n')); if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1))
await browser.close(); server.close()
