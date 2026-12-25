import { describe, expect, it } from 'vitest'
import { hasExif } from '../src/platform/files'
import { relativePath, resolvePath } from '../src/qmd/paths'
import { between, mergeLines, toRect } from '../src/evidence/geometry'

describe('資料の上の場所', () => {
  const page = { left: 100, top: 50, width: 400, height: 800 }
  it('ページに対する割合にし、はみ出しは切る', () => {
    expect(toRect({ left: 200, top: 250, width: 100, height: 80 }, page)).toEqual([0.25, 0.25, 0.25, 0.1])
    expect(toRect({ left: 0, top: 0, width: 200, height: 90 }, page)).toEqual([0, 0, 0.25, 0.05])
  })
  it('どの向きに引いても同じ四角', () => {
    expect(between({ x: 9, y: 8 }, { x: 1, y: 2 })).toEqual({ left: 1, top: 2, width: 8, height: 6 })
  })
  it('同じ行はまとめ、離れた段と別の行は分ける', () => {
    expect(mergeLines([[0.1, 0.1, 0.1, 0.02], [0.2, 0.1, 0.1, 0.02], [0.1, 0.13, 0.3, 0.02], [0.6, 0.1, 0.1, 0.02], [0.1, 0.1, 0, 0.02]])).toEqual([
      [0.1, 0.1, 0.2, 0.02],
      [0.6, 0.1, 0.1, 0.02],
      [0.1, 0.13, 0.3, 0.02],
    ])
  })
})

describe('画像のパス', () => {
  it.each([
    ['chapters/time.qmd', '../figures/a.svg', 'figures/a.svg'],
    ['chapters/time.qmd', 'a.svg', 'chapters/a.svg'],
    ['chapters/time.qmd', '/figures/a.svg', 'figures/a.svg'],
    ['index.qmd', '../../secret.svg', null],
    ['index.qmd', 'https://example.com/a.svg', null],
  ])('%s から %s', (chapter, href, path) => expect(resolvePath(chapter, href)).toBe(path))
})

it('原稿から見た相対パスは、もとの場所に戻せる', () => {
  for (const [chapter, file, want] of [
    ['index.qmd', 'figures/a.svg', 'figures/a.svg'],
    ['chapters/a.qmd', 'figures/a.svg', '../figures/a.svg'],
    ['chapters/one/a.qmd', 'chapters/two/b.png', '../two/b.png'],
    ['chapters/one/a.qmd', 'chapters/one/b.png', 'b.png'],
  ]) {
    expect(relativePath(chapter, file)).toBe(want)
    expect(resolvePath(chapter, want)).toBe(file)
  }
})

it('写真の付加情報を見分ける', () => {
  const part = (mark: number, text: string) => [0xff, mark, 0, text.length + 2, ...[...text].map((c) => c.charCodeAt(0))]
  const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat(), 0xff, 0xda, ...Array(20).fill(0)])
  expect(hasExif(jpeg(part(0xe0, 'JFIF\0\0\0\0'), part(0xe1, 'Exif\0\0MM')))).toBe(true)
  expect(hasExif(jpeg(part(0xe0, 'JFIF\0\0\0\0'), part(0xe1, 'http://ns.adobe.com')))).toBe(false)
  expect([hasExif(jpeg()), hasExif(new Uint8Array())]).toEqual([false, false])
})
