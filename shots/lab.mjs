import { chromium, webkit } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
mkdirSync('out', { recursive: true })
const faces = `
@font-face { font-family: L1; src: local('STIX Two Text'); unicode-range: U+21-7E, U+A1-24F, U+370-4FF; font-weight: 400 700; }
@font-face { font-family: L2; src: local('STIXTwoText'), local('STIX Two Text Regular'), local('STIX Two Text'); unicode-range: U+21-7E, U+A1-24F, U+370-4FF; font-weight: 400; }
@font-face { font-family: L2; src: local('STIXTwoText_Bold'), local('STIXTwoText-Bold'), local('STIX Two Text Bold'); unicode-range: U+21-7E, U+A1-24F, U+370-4FF; font-weight: 700; }
@font-face { font-family: L2; src: local('STIXTwoText-Italic'), local('STIX Two Text Italic'); unicode-range: U+21-7E, U+A1-24F, U+370-4FF; font-style: italic; }
`
const stacks = {
  now: `'STIX Two Text', 'Hiragino Mincho ProN', serif`,
  L2b: `L2, 'Hiragino Mincho ProN', serif`,
  yuL: `L2, 'YuMincho', 'Yu Mincho', 'Hiragino Mincho ProN', serif`,
}
const K = (c, s = '') => `<span class="katex"><span class="katex-html"><span class="mord mathnormal t ${c}" ${s}>ρ</span></span></span>`
const items = [['k', '国'], ['m0', K('')], ['k', '国'], ['m1', K('i1')], ['k', '国'], ['m2', '<span class="i2 t">ρ</span>'], ['k', '国'], ['m3', K('i3')], ['k', '国'], ['m4', K('i4')], ['k', '国'], ['m5', '<span class="i5 t">ρ</span>'], ['k', '国'], ['w85', '<span class="t" style="font-size:.85em">8.6</span>'], ['k', '国'], ['w88', '<span class="t" style="font-size:.88em">8.6</span>'], ['k', '国'], ['w90', '<span class="t" style="font-size:.9em">8.6</span>'], ['k', '国'], ['w95', '<span class="t" style="font-size:.95em">8.6</span>'], ['k', '国'], ['w100', '<span class="t">8.6</span>'], ['k', '国'], ['t', '50'], ['k', '国']]
const line = items.map(([c, s]) => `<span class="i ${c}">${s}</span>`).join('')
const html = `<!doctype html><meta charset=utf-8><link rel=stylesheet href="${pathToFileURL('node_modules/katex/dist/katex.min.css').href}"><style>${faces}
body { margin: 0; background: #fff; color: #000; display: flex; }
div { writing-mode: vertical-rl; font-size: 30px; line-height: 2; height: 1050px; }
.t { -webkit-text-combine: horizontal; text-combine-upright: all; }
.s1 { letter-spacing: -0.06em; } .s2 { font-size: .85em; } .s3 { letter-spacing: -0.06em; font-size: .92em; }

.katex { font-size: 1.05em !important; }
.i1.i1.i1 { font-family: L2, 'Hiragino Mincho ProN'; font-style: italic; }
.i2 { font-family: KaTeX_Math; font-style: italic; font-size: 1.05em; }
@font-face { font-family: KM; font-style: italic; src: url('${pathToFileURL('node_modules/katex/dist/fonts/KaTeX_Math-Italic.woff2').href}'); unicode-range: U+21-7E, U+A1-24F, U+370-4FF; }
.i3.i3.i3 { font-family: KM, 'Hiragino Mincho ProN'; font-style: italic; }
.i4.i4.i4 { line-height: 1; vertical-align: middle; }
.i5 { font-family: KM, 'Hiragino Mincho ProN'; font-style: italic; font-size: 1.05em; }
</style>${Object.entries(stacks).flatMap(([n, f]) => [400, 700].map((w) => `<div id="${n}-${w}" style="font-family: ${f}; font-weight: ${w}">${line}</div>`)).join('')}`
writeFileSync('out/lab.html', html)
for (const [name, type] of [['webkit', webkit], ['chromium', chromium]]) {
  const b = await type.launch()
  const p = await b.newPage({ viewport: { width: 1200, height: 1100 }, deviceScaleFactor: 4 })
  await p.goto(pathToFileURL('out/lab.html').href)
  await p.evaluate(() => document.fonts.ready)
  await p.waitForTimeout(1000)
  await p.screenshot({ path: `out/lab-${name}.png` })
  writeFileSync(`out/lab-${name}.json`, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('.i')].map((e) => { const r = e.getBoundingClientRect(), d = e.closest('div').getBoundingClientRect(); return [e.closest('div').id, e.className, e.textContent, r.y, r.height, d.x, d.width] }))))
  await b.close()
}
