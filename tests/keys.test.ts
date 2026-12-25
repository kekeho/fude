import { expect, it } from 'vitest'
import { keys } from '../src/i18n'

it('Windows と Linux では、キーを Ctrl や Alt で書く', () => {
  const pc = (s: string) => keys(s, false)
  expect(['⌘1', '⇧⌘M', '⌥⌘P', '⌃⌘↑', '⌥↓', '⌘↩', '⇧Tab', '設定 ⌘,', '戻る ⌘['].map(pc)).toEqual(['Ctrl+1', 'Ctrl+Shift+M', 'Ctrl+Alt+P', 'Ctrl+Alt+↑', 'Alt+↓', 'Ctrl+Enter', 'Shift+Tab', '設定 Ctrl+,', '戻る Ctrl+['])
  expect(keys('⇧⌘M', true)).toBe('⇧⌘M')
})
