import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

/** 文字を打たない所。変換は起きない。 */
const NO_WORDS = [/Past\.tsx/, /ページ番号/]

it('Return や Escape で動く欄は、どれも、変換中のキーを見分けている', () => {
  const missing: string[] = []
  for (const file of readdirSync('src/ui', { recursive: true }).map(String).filter((f) => f.endsWith('.tsx'))) {
    const text = readFileSync(`src/ui/${file}`, 'utf8')
    for (const m of text.matchAll(/onKeyDown=\{/g)) {
      const body = text.slice(m.index, m.index + 420)
      const before = text.slice(Math.max(0, m.index - 260), m.index)
      if (!/'(Enter|Escape)'/.test(body) || /composing\(|=\{onKeyDown\}|enter\(/.test(body)) continue
      if (NO_WORDS.some((x) => x.test(file) || x.test(before))) continue
      missing.push(`${file}:${text.slice(0, m.index).split('\n').length}`)
    }
  }
  expect(missing).toEqual([])
  // 変換の確定を Safari の流儀で見分けるのは、1か所だけにする
  const loose = readdirSync('src/ui', { recursive: true }).map(String).filter((f) => /\.tsx$/.test(f) && /isComposing|=== 229/.test(readFileSync(`src/ui/${f}`, 'utf8')))
  expect(loose).toEqual([])
})
