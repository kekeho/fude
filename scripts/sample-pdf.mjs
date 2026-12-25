// 見本の本の資料（sample/sources/）を作る。文章は、この見本のために書いたもの。
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const out = fileURLToPath(new URL('../sample/sources/', import.meta.url))
const html = `<!doctype html><meta charset="utf-8"><style>
@page{size:A4;margin:24mm}body{font:12pt/1.8 "Hiragino Mincho ProN",serif}h1{font-size:18pt}section{break-after:page}
svg{display:block;margin:12mm auto}</style>
<section><h1>計算機の時計と時刻同期</h1>
<p>計算機の時計は、水晶発振器を基準に時刻を進める。発振周波数は、製造時のばらつきや周囲の温度によってわずかに変化する。安価な部品では誤差が数十 ppm に達し、補正しなければ1日に数秒ずれる。</p>
<p>ネットワーク越しに時計を合わせるときは、行きと帰りの遅延が等しいと仮定して、時計のずれを推定する。両者が異なる場合、推定値はその差の半分だけずれる。</p>
<p>As a consequence, physical timestamps alone cannot order events that occur within the synchronization error of each other.</p></section>
<section><h1>論理的な時刻</h1><p>イベントに番号を付けておくと、時計を使わずに前後関係を表せる。次の図では、送信と受信に番号を付けている。</p>
<svg width="420" height="200" viewBox="0 0 420 200"><g stroke="#222" stroke-width="2"><path d="M40 50H380M40 150H380"/><path d="M120 50L250 150"/></g><circle cx="120" cy="50" r="6"/><circle cx="250" cy="150" r="6"/><text x="110" y="35">1</text><text x="244" y="180">2</text></svg>
<p>受信の番号は、対応する送信の番号より必ず大きい。</p></section>`
const browser = await chromium.launch()
const page = await browser.newPage()
await page.setContent(html)
await page.pdf({ path: `${out}clocks.pdf`, preferCSSPageSize: true })
await page.setContent('<body style="margin:0"><svg width="640" height="360" viewBox="0 0 640 360" font-family="sans-serif" font-size="20"><rect width="640" height="360" fill="#fff"/><g fill="none" stroke="#345" stroke-width="3"><rect x="40" y="130" width="150" height="90" rx="10"/><rect x="450" y="130" width="150" height="90" rx="10"/><path d="M190 175H446"/></g><text x="80" y="182">送信側</text><text x="490" y="182">受信側</text><text x="270" y="160">遅延 d</text></svg>')
await page.setViewportSize({ width: 640, height: 360 })
await page.screenshot({ path: `${out}delay.png` })
await browser.close()
