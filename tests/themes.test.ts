import { readFileSync } from 'node:fs'
import { describe, expect, it, test } from 'vitest'
import { DEFAULTS, sane, THEMES, themeOf } from '../src/settings'

const css = readFileSync(new URL('../src/ui/themes.css', import.meta.url), 'utf8')
const themes = Object.fromEntries(
  [...css.matchAll(/\[data-theme='(\w+)'\] \{([^}]*)\}/g)].map((m) => [m[1], Object.fromEntries([...m[2].matchAll(/([\w-]+): ([^;]+);/g)].map((x) => [x[1], x[2]]))]),
)
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('配色', () => {
  it('どの配色も、同じ役割をすべて決めている', () => {
    expect(Object.keys(themes)).toEqual(THEMES.map((t) => t.id))
    for (const t of THEMES) {
      expect(Object.keys(themes[t.id])).toEqual(Object.keys(themes.hakushi))
      expect(themes[t.id]['color-scheme']).toBe(t.scheme)
    }
  })
  // [文字, 地, 下限]
  const pairs: [string, string[], number][] = [
    ['--ink', ['--paper', '--bg', '--raised', '--fill-2', '--select', '--note-bg', '--evidence-bg', '--finding-bg', '--flash'], 7],
    ['--ink-2', ['--paper'], 7],
    ['--ink-2', ['--bg', '--raised', '--fill'], 4.5],
    ['--ink-3', ['--paper', '--bg', '--raised'], 4.5],
    ['--accent', ['--paper', '--bg'], 4.5],
    ['--on-accent', ['--accent'], 4.5],
    ['--ref', ['--paper', '--raised'], 4.5],
    ['--note', ['--paper', '--bg', '--raised'], 4.5],
    ['--todo', ['--paper', '--bg', '--raised'], 4.5],
    ['--evidence', ['--paper', '--raised'], 4.5],
    ['--finding', ['--paper', '--raised'], 4.5],
    ['--error', ['--paper', '--bg'], 4.5],
  ]
  test.each(THEMES.map((t) => t.id))('%s は読める濃さ', (id) => {
    for (const [ink, grounds, least] of pairs) for (const g of grounds) expect(contrast(themes[id][ink], themes[id][g]), `${ink} / ${g}`).toBeGreaterThanOrEqual(least)
  })
})

describe('設定', () => {
  it('明暗に合わせるか、固定にするか', () => {
    expect(themeOf(DEFAULTS, false)).toBe('hakushi')
    expect(themeOf(DEFAULTS, true)).toBe('sumi')
    expect(themeOf({ ...DEFAULTS, follow: false, fixed: 'ai' }, false)).toBe('ai')
  })
  it('壊れた値は既定に戻す', () => {
    expect(sane({ light: 'sumi', dark: 'なし' as never, size: 99, chars: 40, follow: 'x' as never })).toEqual({ ...DEFAULTS, chars: 40 })
  })
})
