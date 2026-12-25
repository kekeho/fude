import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { it } from 'vitest'
import { newBook } from '../src/newbook'
it('本を書き出す', () => {
  const files = newBook({ title: '試し', author: '著者', kind: 'story', lang: 'ja', vertical: true, paper: 'a5' })
  files['chapters/chapter-1.qmd'] = String.raw`# 第3章 時計のずれ

周波数の誤差が最大で$\rho$のとき、同時に合わせた2台の時計は、$\tau$秒後には最大で$2\rho\tau$秒ずれる。$\rho$を50 ppmとすれば、ずれは1日で最大8.6秒になる。

そこで、計算機はNTP（Network Time Protocol）を使う。x軸とTシャツ、Aさんと12月、えっ!?と2026年に12.5冊。

$N$個の$\mathbf{v}$と$x_1$について。
`
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(`tmpbook/${path}`), { recursive: true })
    writeFileSync(`tmpbook/${path}`, text)
  }
})
